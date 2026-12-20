"""Aviso GERAL "corrigimos um erro nas vacinas" para tutores que hoje veem alguma vacina atrasada (e ainda não receberam o aviso prioritário).

Diferente do prioritário (#887/#888), aqui NÃO se afirma que a dose do tutor foi perdida: o texto vale para qualquer um com vacina atrasada.
Canal: push para quem tem aparelho; e-mail SÓ para quem não tem push (ninguém recebe os dois).
Mesma segurança: prévia só com contagens, envio com JWT de admin, em segundo plano, 8h–22h, cada tutor uma vez (marca gravada ANTES,
com restrição única), resultado por pessoa em admin_notice_delivery, reenvio só do canal que falhou."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from html import escape
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..admin.deps import get_current_admin, get_current_admin_or_readonly_key
from ..db import SessionLocal, get_db
from . import vaccine_swallowed_notice as vsn
from .vaccine_date_notice import AdminNoticeLog
from .vaccine_swallowed_notice import AdminNoticeDelivery, BRAND, COMPANY_LINE, INK, LINE, MUTED, PUBLIC_BASE

router = APIRouter(prefix="/v1/admin/notices/vaccine-fixed", tags=["Admin Notices"])

NOTICE_KEY = "vaccine-fixed-general-2026-12"


def overdue_tutors(db: Session, now: Optional[datetime] = None) -> dict[str, list[tuple[str, str]]]:
    """{user_id: [(pet_id, pet_name), ...]} de quem tem vacina atrasada hoje (a mais recente de cada vacina do pet venceu).
    Fica de fora quem já recebeu o aviso prioritário."""
    from ..pets.models import Pet
    from ..pets.vaccine_models import VaccineRecord

    now = now or vsn._now()
    rows = (
        db.query(VaccineRecord, Pet)
        .join(Pet, Pet.id == VaccineRecord.pet_id)
        .filter(VaccineRecord.deleted.is_(False))
        .all()
    )
    latest: dict[tuple[str, str], tuple] = {}
    for rec, pet in rows:
        k = (str(pet.id), rec.vaccine_name)
        ap = rec.applied_date if rec.applied_date.tzinfo else rec.applied_date.replace(tzinfo=timezone.utc)
        if k not in latest or ap > latest[k][0]:
            latest[k] = (ap, rec, pet)
    already = {r[0] for r in db.query(AdminNoticeLog.user_id).filter(AdminNoticeLog.notice_key == vsn.NOTICE_KEY).all()}
    out: dict[str, list[tuple[str, str]]] = {}
    for _ap, rec, pet in latest.values():
        if not rec.next_dose_date:
            continue
        nd = rec.next_dose_date if rec.next_dose_date.tzinfo else rec.next_dose_date.replace(tzinfo=timezone.utc)
        uid = str(pet.user_id)
        if nd >= now or uid in already:
            continue
        item = (str(pet.id), pet.name or "seu pet")
        if item[0] not in {p[0] for p in out.get(uid, [])}:
            out.setdefault(uid, []).append(item)
    for v in out.values():
        v.sort(key=lambda x: x[1].lower())
    return out


def _pending(db: Session, audience: dict) -> dict:
    done = {r[0] for r in db.query(AdminNoticeLog.user_id).filter(AdminNoticeLog.notice_key == NOTICE_KEY).all()}
    return {uid: v for uid, v in audience.items() if uid not in done}


def build_push(pets: list[tuple[str, str]]) -> dict:
    return {
        "title": "Corrigimos um erro nas vacinas 💉",
        "body": "Algumas doses de vacina não estavam sendo salvas. Já resolvemos. Se a vacina do seu pet aparece como atrasada, abra e confira.",
        "tag": "petmol-vaccine-fixed",
        "data": {"url": f"/home?modal=vaccines&petId={pets[0][0]}"},
    }


def build_email(name: Optional[str], pets: list[tuple[str, str]]) -> tuple[str, str, str]:
    from ..admin_alerts import first_name

    first = first_name(name or "")
    link = (f"{PUBLIC_BASE}/home?modal=vaccines&petId={pets[0][0]}"
            "&utm_source=email&utm_medium=email&utm_campaign=vacina_erro_corrigido")
    subject = "Corrigimos um erro nas vacinas do PETMOL"
    ola = f"Oi, {first}!" if first else "Oi!"
    body1 = "Corrigimos um erro no PETMOL: algumas doses de vacina não estavam sendo salvas, e a vacina continuava aparecendo como atrasada."
    body2 = "Se a vacina do seu pet aparece como atrasada, abra a tela de vacinas e confira. Se a dose já foi aplicada, é só registrar de novo, com a data real, e o aviso de atraso some."
    text = f"{ola}\n\n{body1}\n\n{body2}\n\nAbrir as vacinas: {link}\n\nObrigado por cuidar do seu pet com a gente.\n\nEquipe PETMOL"
    html = (
        '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
        f'<body style="margin:0;background:#F1F5F9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:{INK}">'
        '<div style="max-width:560px;margin:0 auto;padding:20px 14px">'
        f'<div style="background:#FFFFFF;border:1px solid {LINE};border-radius:16px;padding:24px 20px">'
        f'<div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:{BRAND}">AVISO SOBRE AS VACINAS</div>'
        f'<div style="margin:8px 0 14px;font-size:22px;font-weight:800;line-height:1.3">{escape(ola)}</div>'
        f'<p style="margin:0 0 14px;font-size:15.5px;line-height:1.6;color:#334155">{escape(body1)}</p>'
        f'<p style="margin:0 0 20px;font-size:15.5px;line-height:1.6;color:#334155">{escape(body2)}</p>'
        f'<a href="{escape(link)}" style="display:block;background:{BRAND};color:#FFFFFF;border-radius:12px;padding:16px 14px;font-size:16px;'
        'font-weight:800;text-align:center;text-decoration:none">Abrir as vacinas do meu pet</a>'
        '<p style="margin:16px 0 0;font-size:14.5px;line-height:1.6;color:#334155">Obrigado por cuidar do seu pet com a gente.<br><br>Equipe PETMOL</p>'
        '</div>'
        f'<div style="padding:14px 6px;text-align:center;font-size:11.5px;line-height:1.5;color:{MUTED}">{escape(COMPANY_LINE)}</div>'
        '</div></body></html>'
    )
    return subject, text, html


def _send_push(uid: str, pets) -> tuple[str, int, Optional[str]]:
    from ..notifications import push_to_user

    try:
        n = int(push_to_user(uid, build_push(pets)) or 0)
        return ("sent" if n > 0 else "none"), n, None
    except Exception as e:  # noqa: BLE001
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


def _record(db: Session, uid: str, **values) -> None:
    row = db.query(AdminNoticeDelivery).filter_by(notice_key=NOTICE_KEY, user_id=uid).first()
    if row is None:
        row = AdminNoticeDelivery(notice_key=NOTICE_KEY, user_id=uid)
        db.add(row)
    for k, v in values.items():
        setattr(row, k, v)
    db.commit()


def _run_send(user_ids: list[str]) -> None:
    from ..user_auth.models import User

    with SessionLocal() as db:
        audience = overdue_tutors(db)
        for uid in user_ids:
            pets, user = audience.get(uid), db.query(User).filter(User.id == uid).first()
            if not pets or not user:
                continue
            try:   # marca ANTES de enviar; a restrição única também barra duas execuções ao mesmo tempo
                db.add(AdminNoticeLog(notice_key=NOTICE_KEY, user_id=uid))
                db.commit()
            except IntegrityError:
                db.rollback()
                continue
            push_status, devices, push_err = _send_push(uid, pets)
            if push_status == "sent":
                email_status, mail_err = "skipped", None          # já recebeu por push: e-mail não vai
            else:
                email_status, mail_err = _send_email(user, pets)   # sem aparelho (ou push falhou): e-mail
            _record(db, uid, push_status=push_status, push_devices=devices, email_status=email_status,
                    error="; ".join(e for e in (push_err, mail_err) if e) or None)


def _run_resend(user_ids: list[str]) -> None:
    """Refaz só o que falhou. Push falho → tenta push (se não houver aparelho, cai no e-mail); e-mail falho → refaz o e-mail."""
    from ..user_auth.models import User

    with SessionLocal() as db:
        audience = overdue_tutors(db)
        for uid in user_ids:
            row = db.query(AdminNoticeDelivery).filter_by(notice_key=NOTICE_KEY, user_id=uid).first()
            user = db.query(User).filter(User.id == uid).first()
            pets = audience.get(uid)   # quem já não está mais atrasado não precisa do aviso
            if not row or not user or not pets:
                continue
            vals: dict = {}
            if row.push_status == "failed":
                st, n, _ = _send_push(uid, pets)
                vals.update(push_status=st, push_devices=n)
                if st != "sent" and row.email_status in ("failed", "skipped", "none"):
                    est, _ = _send_email(user, pets)
                    vals.update(email_status=est)
                elif st == "sent":
                    vals.update(email_status="skipped")
            elif row.email_status == "failed":
                est, _ = _send_email(user, pets)
                vals.update(email_status=est)
            vals["error"] = None
            _record(db, uid, **vals)


def _progress(db: Session) -> dict:
    marks = db.query(AdminNoticeLog).filter(AdminNoticeLog.notice_key == NOTICE_KEY).all()
    rows = db.query(AdminNoticeDelivery).filter(AdminNoticeDelivery.notice_key == NOTICE_KEY).all()
    done = {r.user_id for r in rows}
    cutoff = vsn._now() - timedelta(minutes=15)
    in_progress = sum(1 for m in marks if m.user_id not in done and (m.sent_at if m.sent_at.tzinfo else m.sent_at.replace(tzinfo=timezone.utc)) > cutoff)
    c = lambda f: sum(1 for r in rows if f(r))  # noqa: E731
    return {
        "marked": len(marks), "finished": len(rows), "in_progress": in_progress,
        "unknown": max(0, len(marks) - len(rows) - in_progress),
        "push_sent": c(lambda r: r.push_status == "sent"), "push_none": c(lambda r: r.push_status == "none"),
        "push_failed": c(lambda r: r.push_status == "failed"),
        "email_sent": c(lambda r: r.email_status == "sent"), "email_failed": c(lambda r: r.email_status == "failed"),
        "email_none": c(lambda r: r.email_status == "no_email"),
        "retryable": c(lambda r: r.push_status == "failed" or r.email_status == "failed"),
    }


def _guard(db: Session) -> None:
    if vsn.quiet_hours_now():
        raise HTTPException(status_code=409, detail="Horário de silêncio (22h–8h): envie entre 8h e 22h, horário de Brasília.")
    if _progress(db)["in_progress"] > 0:
        raise HTTPException(status_code=409, detail="Já existe um envio em andamento. Aguarde terminar.")


@router.get("/preview")
def preview(db: Session = Depends(get_db), _=Depends(get_current_admin_or_readonly_key)):
    audience = overdue_tutors(db)
    pending = _pending(db, audience)
    return {
        "users_affected": len(audience),
        "pets_affected": sum(len(v) for v in audience.values()),
        "already_notified": len(audience) - len(pending),
        "to_notify_now": len(pending),
    }


@router.get("/status")
def status(db: Session = Depends(get_db), _=Depends(get_current_admin_or_readonly_key)):
    return _progress(db)


@router.post("/send")
def send(db: Session = Depends(get_db), admin=Depends(get_current_admin)):
    _guard(db)
    ids = list(_pending(db, overdue_tutors(db)))
    if ids:
        vsn._spawn(lambda: _run_send(ids))
    return {"ok": True, "started": bool(ids), "total": len(ids)}


@router.post("/resend-failed")
def resend_failed(db: Session = Depends(get_db), admin=Depends(get_current_admin)):
    _guard(db)
    ids = [r.user_id for r in db.query(AdminNoticeDelivery).filter(
        AdminNoticeDelivery.notice_key == NOTICE_KEY,
        (AdminNoticeDelivery.push_status == "failed") | (AdminNoticeDelivery.email_status == "failed")).all()]
    if ids:
        vsn._spawn(lambda: _run_resend(ids))
    return {"ok": True, "started": bool(ids), "total": len(ids)}
