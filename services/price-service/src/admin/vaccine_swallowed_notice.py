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

import threading
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import DateTime, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from ..admin.deps import get_current_admin, get_current_admin_or_readonly_key
from ..db import Base, SessionLocal, get_db
from .vaccine_date_notice import AdminNoticeLog

class AdminNoticeDelivery(Base):
    """Resultado POR PESSOA do aviso: o que de fato saiu (a marca em AdminNoticeLog só diz "já foi tentado")."""
    __tablename__ = "admin_notice_delivery"
    __table_args__ = (UniqueConstraint("notice_key", "user_id", name="uq_admin_notice_delivery_key_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    notice_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    push_status: Mapped[str] = mapped_column(String(16), nullable=False, default="none")   # sent | none (sem aparelho) | failed
    push_devices: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    email_status: Mapped[str] = mapped_column(String(16), nullable=False, default="none")  # sent | failed | no_email
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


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
        if not rec.next_dose_date:
            continue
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


def _spawn(fn) -> None:
    """Roda em segundo plano (o envio leva ~3 s por pessoa: numa chamada só, a página dá 504). Os testes trocam isto por execução direta."""
    threading.Thread(target=fn, daemon=True, name="aviso-vacina").start()


def _record(db: Session, uid: str, **values) -> None:
    row = db.query(AdminNoticeDelivery).filter_by(notice_key=NOTICE_KEY, user_id=uid).first()
    if row is None:
        row = AdminNoticeDelivery(notice_key=NOTICE_KEY, user_id=uid)
        db.add(row)
    for k, v in values.items():
        setattr(row, k, v)
    db.commit()


def _send_push(uid: str, pets) -> tuple[str, int, Optional[str]]:
    from ..notifications import push_to_user

    try:
        n = int(push_to_user(uid, build_push(pets)) or 0)
        return ("sent" if n > 0 else "none"), n, None
    except Exception as e:  # noqa: BLE001 — um push com defeito não pode travar os demais
        return "failed", 0, f"push: {type(e).__name__}: {e}"[:300]


def _send_email(user, pets) -> tuple[str, Optional[str]]:
    from ..mailer import send_mail

    if not user.email:
        return "no_email", None
    subject, text, html = build_email(user.name, pets)
    try:
        ok = send_mail(to=user.email, subject=subject, body_text=text, body_html=html)
        return ("sent" if ok else "failed"), (None if ok else "e-mail: o provedor recusou o envio")
    except Exception as e:  # noqa: BLE001
        return "failed", f"e-mail: {type(e).__name__}: {e}"[:300]


def _run_send(user_ids: list[str]) -> None:
    from ..user_auth.models import User

    with SessionLocal() as db:
        affected = affected_pets(db)
        for uid in user_ids:
            pets, user = affected.get(uid), db.query(User).filter(User.id == uid).first()
            if not pets or not user:
                continue
            # marca ANTES de enviar: se algo travar no meio, ninguém recebe duas vezes. A restrição única também barra duas execuções ao mesmo tempo.
            try:
                db.add(AdminNoticeLog(notice_key=NOTICE_KEY, user_id=uid))
                db.commit()
            except IntegrityError:
                db.rollback()
                continue
            push_status, devices, push_err = _send_push(uid, pets)
            email_status, mail_err = _send_email(user, pets)
            _record(db, uid, push_status=push_status, push_devices=devices, email_status=email_status,
                    error="; ".join(e for e in (push_err, mail_err) if e) or None)


def _run_resend(user_ids: list[str]) -> None:
    """Refaz SÓ o canal que falhou, de quem falhou (quem já recebeu não recebe de novo)."""
    from ..user_auth.models import User

    with SessionLocal() as db:
        affected = affected_pets(db)
        for uid in user_ids:
            row = db.query(AdminNoticeDelivery).filter_by(notice_key=NOTICE_KEY, user_id=uid).first()
            user = db.query(User).filter(User.id == uid).first()
            # affected_pets só traz quem AINDA vê atrasada; quem já refez a dose não precisa mais de aviso
            pets = affected.get(uid)
            if not row or not user or not pets:
                continue
            vals: dict = {}
            if row.push_status == "failed":
                st, n, err = _send_push(uid, pets)
                vals.update(push_status=st, push_devices=n)
            if row.email_status == "failed":
                st, err2 = _send_email(user, pets)
                vals.update(email_status=st)
            vals["error"] = None
            _record(db, uid, **vals)


def _progress(db: Session) -> dict:
    marks = db.query(AdminNoticeLog).filter(AdminNoticeLog.notice_key == NOTICE_KEY).all()
    marked = len(marks)
    rows = db.query(AdminNoticeDelivery).filter(AdminNoticeDelivery.notice_key == NOTICE_KEY).all()
    done = {r.user_id for r in rows}
    cutoff = _now() - timedelta(minutes=15)
    in_progress = sum(1 for m in marks if m.user_id not in done and (m.sent_at if m.sent_at.tzinfo else m.sent_at.replace(tzinfo=timezone.utc)) > cutoff)
    c = lambda f: sum(1 for r in rows if f(r))  # noqa: E731
    return {
        "marked": marked,
        "finished": len(rows),
        "in_progress": in_progress,   # marcados há menos de 15 min e ainda sem resultado: o envio está rodando
        "unknown": max(0, marked - len(rows) - in_progress),   # marcados sem resultado e antigos: envio anterior a este registro, ou interrompido
        "push_sent": c(lambda r: r.push_status == "sent"),
        "push_none": c(lambda r: r.push_status == "none"),
        "push_failed": c(lambda r: r.push_status == "failed"),
        "email_sent": c(lambda r: r.email_status == "sent"),
        "email_failed": c(lambda r: r.email_status == "failed"),
        "email_none": c(lambda r: r.email_status == "no_email"),
        "retryable": c(lambda r: r.push_status == "failed" or r.email_status == "failed"),
    }


@router.get("/status")
def status(db: Session = Depends(get_db), _=Depends(get_current_admin_or_readonly_key)):
    return _progress(db)


@router.post("/send")
def send(db: Session = Depends(get_db), admin=Depends(get_current_admin)):
    if quiet_hours_now():
        raise HTTPException(status_code=409, detail="Horário de silêncio (22h–8h): envie entre 8h e 22h, horário de Brasília.")
    if _progress(db)["in_progress"] > 0:
        raise HTTPException(status_code=409, detail="Já existe um envio em andamento. Aguarde terminar.")
    ids = list(_pending(db, affected_pets(db)))
    if ids:
        _spawn(lambda: _run_send(ids))
    return {"ok": True, "started": bool(ids), "total": len(ids)}


@router.post("/resend-failed")
def resend_failed(db: Session = Depends(get_db), admin=Depends(get_current_admin)):
    if quiet_hours_now():
        raise HTTPException(status_code=409, detail="Horário de silêncio (22h–8h): envie entre 8h e 22h, horário de Brasília.")
    if _progress(db)["in_progress"] > 0:
        raise HTTPException(status_code=409, detail="Já existe um envio em andamento. Aguarde terminar.")
    ids = [r.user_id for r in db.query(AdminNoticeDelivery).filter(
        AdminNoticeDelivery.notice_key == NOTICE_KEY,
        (AdminNoticeDelivery.push_status == "failed") | (AdminNoticeDelivery.email_status == "failed")).all()]
    if ids:
        _spawn(lambda: _run_resend(ids))
    return {"ok": True, "started": bool(ids), "total": len(ids)}
