"""Garante o aviso de reforço de vacina a partir do que está REGISTRADO.

Por quê: o aviso de vacina só era criado pelo formulário completo do app. O registro
rápido e a leitura da carteirinha gravam a próxima dose e não criam aviso nenhum.

Regras (cautelosas de propósito):
- só a dose mais recente de cada vacina de cada pet, com próxima data;
- só aviso no FUTURO: nada atrasado é disparado;
- se já existe qualquer aviso de vacina com esse nome neste ciclo (criado pelo app,
  enviado ou não), não cria outro;
- os avisos criados aqui levam a etiqueta `auto=vacina` no endereço; a rotina só
  altera ou apaga os SEUS avisos ainda não enviados, nunca os do tutor/app.
"""
from __future__ import annotations

import logging
import re
import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

logger = logging.getLogger("petmol.push")

TZ = ZoneInfo("America/Sao_Paulo")
AUTO_MARK = "auto=vacina"
DEFAULT_DAYS_BEFORE = 3


def _title(name: str) -> str:
    # Mesmo formato do app: se o tutor salvar depois pelo formulário, o app substitui este aviso.
    return f"💉 Reforço: {name}"


# A mesma vacina aparece com vários nomes (marca, carteirinha lida por foto). Sem agrupar, uma dose
# antiga com outro nome geraria aviso de reforço que já foi dado. A ordem importa (felina antes).
_FAMILIES = (
    ("raiva", r"raiva|antirr|canigen\W*r\b|defensor|imunovet\W*r\b"),
    ("felina", r"v3\b|v4\b|v5\b|triplice|quadrupla|quintupla|feline"),
    ("tosse", r"tosse|bordetel|bronchi|gripe"),
    ("giardia", r"giardia"),
    ("leish", r"leish|leuc?h"),
    ("leucemia", r"leucemia|felv"),
    ("polivalente", r"polivalente|v6\b|v8\b|v10\b|v11\b|v12\b|poly|dappv|vanguard|vencomax|vencovax|eli?e?vencell|viratec"),
)
# Não dá para montar um aviso honesto com estes (nome genérico ou não é vacina).
_SKIP = r"^\s*outr[ao]s?\s*$|proheart"


def _plain(name: str) -> str:
    text = unicodedata.normalize("NFD", (name or "").lower().replace("®", " "))
    return "".join(c for c in text if unicodedata.category(c) != "Mn")


def _family(name: str) -> str:
    plain = _plain(name)
    for family, pattern in _FAMILIES:
        if re.search(pattern, plain):
            return family
    return plain.strip()


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _remind_at(next_dose: date, days_before: Optional[int], hhmm: Optional[str]) -> datetime:
    days = DEFAULT_DAYS_BEFORE if days_before is None or days_before < 0 else days_before
    try:
        hour, minute = (int(x) for x in (hhmm or "09:00").split(":")[:2])
        at = time(hour, minute)
    except ValueError:
        at = time(9, 0)
    return datetime.combine(next_dose - timedelta(days=days), at, tzinfo=TZ).astimezone(timezone.utc)


def plan(db, now: Optional[datetime] = None) -> dict:
    """Só LÊ. Devolve {'create': [...], 'delete': [ids]} do que a rotina faria."""
    from ..pets.models import Pet
    from ..pets.vaccine_models import VaccineRecord
    from . import Reminder, _build_deep_link

    now = now or datetime.now(timezone.utc)
    today = now.astimezone(TZ).date()
    as_date = lambda x: x.date() if isinstance(x, datetime) else x

    latest: dict = {}
    for v in db.query(VaccineRecord).filter(VaccineRecord.deleted.isnot(True)).yield_per(500):
        name = (v.vaccine_name or "").strip()
        applied = as_date(v.applied_date)
        # Aplicada no futuro = leitura/digitação errada: não serve de base.
        if not name or (applied and applied > today) or re.search(_SKIP, _plain(name)):
            continue
        key = (str(v.pet_id), _family(name))
        cur = latest.get(key)
        if cur is None or (applied or date.min) > (as_date(cur.applied_date) or date.min):
            latest[key] = v

    owners = {str(pid): str(uid) for pid, uid in db.query(Pet.id, Pet.user_id)}
    by_pet: dict = {}
    for r in db.query(Reminder).filter(Reminder.type == "vaccine"):
        by_pet.setdefault(str(r.pet_id), []).append(r)

    wanted: dict = {}  # (pet, quando) -> nomes: um aviso só, com todas as vacinas do dia
    for (pet_id, family), v in latest.items():
        next_dose = as_date(v.next_dose_date)
        if pet_id not in owners or not next_dose:
            continue
        applied = as_date(v.applied_date)
        others = [
            r for r in by_pet.get(pet_id, [])
            if AUTO_MARK not in (r.url or "")
            and _family((r.title or "").split(":", 1)[-1]) == family
            and (applied is None or _utc(r.remind_at).astimezone(TZ).date() >= applied)
        ]
        if others:
            continue  # o app (ou o tutor) já cuida deste ciclo
        remind_at = _remind_at(next_dose, v.alert_days_before, v.reminder_time)
        wanted.setdefault((pet_id, remind_at), []).append(v.vaccine_name.strip())

    create, keep = [], set()
    for (pet_id, remind_at), names in wanted.items():
        title = _title(" e ".join(sorted(names)))[:250]
        current = [
            r for r in by_pet.get(pet_id, [])
            if AUTO_MARK in (r.url or "") and _utc(r.remind_at) == remind_at and r.title == title
        ]
        if current:
            keep.update(r.id for r in current)
            continue
        if remind_at <= now:
            continue
        create.append({
            "user_id": owners[pet_id],
            "pet_id": pet_id,
            "type": "vaccine",
            "title": title,
            "body": "Hora de agendar o reforço com o veterinário. Confira a data na carteirinha.",
            "url": f"{_build_deep_link('vaccine', pet_id)}&{AUTO_MARK}",
            "remind_at": remind_at,
        })

    # Aviso NOSSO que ficou velho (vacina apagada, data mudada ou já coberta pelo app).
    delete = [
        r.id for rows in by_pet.values() for r in rows
        if AUTO_MARK in (r.url or "") and not r.sent and r.id not in keep
    ]
    return {"create": create, "delete": delete}


def apply(db, actions: dict) -> int:
    from . import Reminder

    if actions["delete"]:
        db.query(Reminder).filter(
            Reminder.id.in_(actions["delete"]), Reminder.sent == False  # noqa: E712
        ).delete(synchronize_session=False)
    for item in actions["create"]:
        db.add(Reminder(**item))
    db.commit()
    return len(actions["create"])


def reconcile_vaccine_reminders(now: Optional[datetime] = None) -> int:
    from ..config import get_settings
    from ..db import SessionLocal

    if not get_settings().vaccine_reminder_sync_enabled:
        return 0
    db = SessionLocal()
    try:
        actions = plan(db, now)
        created = apply(db, actions)
        if created or actions["delete"]:
            logger.info("[PETMOL] vaccine-sync: %d criados, %d removidos", created, len(actions["delete"]))
        return created
    except Exception:
        db.rollback()
        logger.exception("[PETMOL] vaccine-sync falhou")
        return 0
    finally:
        db.close()
