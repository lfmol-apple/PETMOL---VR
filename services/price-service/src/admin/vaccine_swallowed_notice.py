"""Aviso único aos tutores cuja dose de vacina foi descartada pelo servidor (PR #886).

Quem é avisado: quem, pelo "registro rápido", tentou registrar a mesma vacina mais de uma vez
e o servidor devolveu sempre o MESMO registro antigo (evento `vaccine_record_created` repetido
com o mesmo `vaccine_id`) — a dose nova foi tratada como duplicata e nunca foi salva.
Fica de fora quem já registrou alguma vacina nova no mesmo pet depois da correção, quem já tem dose mais nova da mesma vacina
e quem não vê a vacina atrasada (próxima dose no futuro).

Segurança: a prévia devolve só contagens (sem e-mails); o envio exige JWT de admin; cada tutor
recebe uma única vez (log por chave do aviso, gravado ANTES do envio)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from html import escape
from typing import Optional

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..admin.deps import get_current_admin, get_current_admin_or_readonly_key
from ..db import get_db
from .vaccine_date_notice import AdminNoticeLog

router = APIRouter(prefix="/v1/admin/notices/vaccine-swallowed", tags=["Admin Notices"])

NOTICE_KEY = "vaccine-swallowed-dose-2026-12"
# momento em que a correção (#886) entrou no ar
FIX_AT = datetime(2026, 12, 3, 12, 49, tzinfo=timezone.utc)
LOOKBACK_DAYS = 90
PUBLIC_BASE = "https://www.petmol.com.br"
COMPANY_LINE = "PETMOL NEGOCIOS DIGITAIS LTDA · CNPJ 65.625.299/0001-15 · Belo Horizonte/MG · gerenciamento@petmol.com.br"
BRAND, INK, MUTED, LINE = "#0056D2", "#0F172A", "#64748B", "#E2E8F0"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def quiet_hours_now() -> bool:
    """22h–8h em Brasília: o push acordaria o tutor. O envio só roda de dia."""
    from zoneinfo import ZoneInfo

    h = _now().astimezone(ZoneInfo("America/Sao_Paulo")).hour
    return h >= 22 or h < 8


def affected_pets(db: Session, now: Optional[datetime] = None) -> dict[str, list[tuple[str, str, str]]]:
    """{user_id: [(pet_id, pet_name, vaccine_name), ...]} de quem teve dose descartada e ainda não refez."""
    from ..analytics.models import AnalyticsProductEvent as E
    from ..pets.models import Pet
    from ..pets.vaccine_models import VaccineRecord

    now = now or _now()
    events = (
        db.query(E.user_id, E.properties_json)
        .filter(
            E.event_name == "vaccine_record_created",
            E.user_id.isnot(None),
            E.occurred_at > now - timedelta(days=LOOKBACK_DAYS),
            E.occurred_at < FIX_AT,
        )
        .all()
    )
    counts: dict[tuple[str, str], int] = {}
    for uid, raw in events:
        try:
            props = json.loads(raw) if isinstance(raw, str) else (raw or {})
        except ValueError:
            continue
        vid = props.get("vaccine_id")
        if props.get("source") != "quick_add" or not vid:
            continue
        counts[(str(uid), str(vid))] = counts.get((str(uid), str(vid)), 0) + 1

    out: dict[str, list[tuple[str, str, str]]] = {}
    for (uid, vid), n in counts.items():
        if n < 2:
            continue
        row = (
            db.query(VaccineRecord, Pet)
            .join(Pet, Pet.id == VaccineRecord.pet_id)
            .filter(VaccineRecord.id == vid, Pet.user_id == uid)
            .first()
        )
        if not row:
            continue
        rec, pet = row
        # só avisa quem AINDA vê a vacina atrasada (quem tocou 2x no mesmo dia, sem erro, tem a próxima dose no futuro)
        nd = rec.next_dose_date if rec.next_dose_date.tzinfo else rec.next_dose_date.replace(tzinfo=timezone.utc)
        if nd >= now:
            continue
        mais_nova = (
            db.query(VaccineRecord.id)
            .filter(VaccineRecord.pet_id == pet.id, VaccineRecord.deleted.is_(False),
                    VaccineRecord.vaccine_name == rec.vaccine_name, VaccineRecord.applied_date > rec.applied_date)
            .first()
        )
        if mais_nova:
            continue
        refeito = (
            db.query(VaccineRecord.id)
            .filter(
                VaccineRecord.pet_id == pet.id,
                VaccineRecord.deleted.is_(False),
                VaccineRecord.created_at >= FIX_AT,
            )
            .first()
        )
        if refeito:
            continue
        item = (str(pet.id), pet.name or "seu pet", rec.vaccine_name)
        if item[0] not in {p[0] for p in out.get(uid, [])}:
            out.setdefault(uid, []).append(item)
    return out


def _pending(db: Session, affected: dict) -> dict:
    done = {r[0] for r in db.query(AdminNoticeLog.user_id).filter(AdminNoticeLog.notice_key == NOTICE_KEY).all()}
    return {uid: items for uid, items in affected.items() if uid not in done}


def vaccines_url(pet_id: str, *, medium: str) -> str:
    return (f"{PUBLIC_BASE}/home?modal=vaccines&petId={pet_id}"
            f"&utm_source={medium}&utm_medium={medium}&utm_campaign=vacina_dose_corrigida")


def _pets_phrase(pets: list[str]) -> str:
    """"do seu pet Chico" / "dos seus pets Rex e Mel" — funciona sem saber se é macho ou fêmea."""
    if len(pets) == 1:
        return f"do seu pet {pets[0]}"
    return "dos seus pets " + ", ".join(pets[:-1]) + " e " + pets[-1]


def build_push(pets: list[tuple[str, str, str]]) -> dict:
    pet_id, pet_name, _ = pets[0]
    return {
        "title": f"💉 A vacina do seu pet {pet_name} aparece como atrasada?" if len(pets) == 1 else "💉 A vacina dos seus pets aparece como atrasada?",
        "body": "Foi erro nosso, e já corrigimos. Toque aqui e registre a dose de novo: leva 10 segundos.",
        "tag": "petmol-vaccine-swallowed",
        "data": {"url": f"/home?modal=vaccines&petId={pet_id}"},
    }


def build_email(name: Optional[str], pets: list[tuple[str, str, str]]) -> tuple[str, str, str]:
    from ..admin_alerts import first_name

    first = first_name(name or "")
    names = [p[1] for p in pets]
    phrase = _pets_phrase(names)
    subject = (f"{first}, a vacina {phrase} pode estar marcada como atrasada por erro nosso" if first
               else f"A vacina {phrase} pode estar marcada como atrasada por erro nosso")
    ola_txt = f"Oi, {first}!" if first else "Oi!"
    intro = (f"Você tentou registrar a vacina {phrase} no PETMOL, e o app disse que deu certo. Mas, por um erro nosso, "
             "a dose não foi salva, e o app continuou mostrando a vacina como atrasada.")
    steps = ["Abra a tela de vacinas.", "Registre a dose com a data em que ela foi aplicada.", 'Pronto: o "atrasado" some na hora.']

    text_links = "\n".join(f"  • {p[1]}: {vaccines_url(p[0], medium='email')}" for p in pets)
    text = (
        f"{ola_txt}\n\n{intro}\n\nJá corrigimos, e a culpa não foi sua. Agora é só registrar de novo:\n"
        + "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
        + f"\n\nAbra direto:\n{text_links}\n\nPedimos desculpas pelo transtorno. Cuidar {phrase} em dia é o motivo de o PETMOL existir.\n\nEquipe PETMOL"
    )
    buttons = "".join(
        f'<a href="{escape(vaccines_url(pid, medium="email"))}" style="display:block;margin:0 0 10px;background:{BRAND};color:#FFFFFF;'
        f'border-radius:12px;padding:16px 14px;font-size:16px;font-weight:800;text-align:center;text-decoration:none">'
        f'Registrar a dose de {escape(pname)} agora</a>'
        for pid, pname, _ in pets
    )
    li = "".join(f'<li style="margin:0 0 6px">{escape(s)}</li>' for s in steps)
    html = (
        '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
        f'<body style="margin:0;background:#F1F5F9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:{INK}">'
        '<div style="max-width:560px;margin:0 auto;padding:20px 14px">'
        f'<div style="background:#FFFFFF;border:1px solid {LINE};border-radius:16px;padding:24px 20px">'
        f'<div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:{BRAND}">AVISO IMPORTANTE SOBRE A VACINA</div>'
        f'<div style="margin:8px 0 14px;font-size:22px;font-weight:800;line-height:1.3">{escape(ola_txt)}</div>'
        f'<p style="margin:0 0 14px;font-size:15.5px;line-height:1.6;color:#334155">{escape(intro)}</p>'
        f'<p style="margin:0 0 14px;font-size:15.5px;line-height:1.6;color:#334155"><strong>Já corrigimos, e a culpa não foi sua.</strong> '
        'Agora é só registrar de novo:</p>'
        f'<ol style="margin:0 0 20px;padding-left:20px;font-size:15px;line-height:1.6;color:#334155">{li}</ol>'
        f'{buttons}'
        f'<p style="margin:16px 0 0;font-size:14.5px;line-height:1.6;color:#334155">Pedimos desculpas pelo transtorno. '
        f'Cuidar {escape(phrase)} em dia é o motivo de o PETMOL existir.<br><br>Equipe PETMOL</p>'
        '</div>'
        f'<div style="padding:14px 6px;text-align:center;font-size:11.5px;line-height:1.5;color:{MUTED}">{escape(COMPANY_LINE)}</div>'
        '</div></body></html>'
    )
    return subject, text, html


@router.get("/preview")
def preview(db: Session = Depends(get_db), _=Depends(get_current_admin_or_readonly_key)):
    affected = affected_pets(db)
    pending = _pending(db, affected)
    return {
        "users_affected": len(affected),
        "pets_affected": sum(len(v) for v in affected.values()),
        "already_notified": len(affected) - len(pending),
        "to_notify_now": len(pending),
    }


@router.post("/send")
def send(db: Session = Depends(get_db), admin=Depends(get_current_admin)):
    from ..mailer import send_mail
    from ..notifications import push_to_user
    from ..user_auth.models import User

    from fastapi import HTTPException

    if quiet_hours_now():
        raise HTTPException(status_code=409, detail="Horário de silêncio (22h–8h): envie entre 8h e 22h, horário de Brasília.")
    pending = _pending(db, affected_pets(db))
    stats = {"users": 0, "push_devices": 0, "emails": 0, "email_failed": 0}
    for uid, pets in pending.items():
        user = db.query(User).filter(User.id == uid).first()
        if not user:
            continue
        # marca ANTES de enviar: se algo travar no meio, ninguém recebe duas vezes
        db.add(AdminNoticeLog(notice_key=NOTICE_KEY, user_id=uid))
        db.commit()
        stats["users"] += 1
        try:
            stats["push_devices"] += int(push_to_user(uid, build_push(pets)) or 0)
        except Exception:
            pass
        subject, text, html = build_email(user.name, pets)
        try:
            if user.email and send_mail(to=user.email, subject=subject, body_text=text, body_html=html):
                stats["emails"] += 1
            else:
                stats["email_failed"] += 1
        except Exception:
            stats["email_failed"] += 1
    return {"ok": True, **stats}
