"""Garante o aviso de ração a partir do CONTROLE DE RAÇÃO registrado.

Por quê: o aviso só era agendado quando o tutor salvava o formulário de ração no app. Outras ações
(ajustar a data, "ainda tem", reiniciar o pacote) mudam o fim previsto sem remarcar o aviso.

Regras (cautelosas de propósito):
- só controle ativo, com data no futuro: fim previsto (ou, na falta dele, a próxima compra do modo simples);
- nada atrasado é disparado;
- se o ciclo já tem aviso na data certa ou depois dela (enviado ou não), não cria outro;
- aviso pendente com data fora de 3 dias da esperada é remarcado, nunca apagado.
"""
from __future__ import annotations

import logging
from datetime import datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

logger = logging.getLogger("petmol.push")

TZ = ZoneInfo("America/Sao_Paulo")
AUTO_MARK = "auto=racao"
DEFAULT_DAYS_BEFORE = 3  # mesmo padrão do app
TOLERANCE = timedelta(days=3)


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _at(day, hhmm: Optional[str]) -> datetime:
    try:
        hour, minute = (int(x) for x in (hhmm or "09:00").split(":")[:2])
        at = time(hour, minute)
    except ValueError:
        at = time(9, 0)
    return datetime.combine(day, at, tzinfo=TZ).astimezone(timezone.utc)


def plan(db, now: Optional[datetime] = None) -> dict:
    """Só LÊ. Devolve {'create': [...], 'move': [(id, nova_data)]} do que a rotina faria."""
    from ..health.models import FeedingPlan
    from ..pets.models import Pet
    from . import Reminder, _build_deep_link

    now = now or datetime.now(timezone.utc)
    today = now.astimezone(TZ).date()
    owners = {str(pid): str(uid) for pid, uid in db.query(Pet.id, Pet.user_id)}
    by_pet: dict = {}
    for r in db.query(Reminder).filter(Reminder.type == "food"):
        by_pet.setdefault(str(r.pet_id), []).append(r)

    create, move = [], []
    plans = db.query(FeedingPlan).filter(
        FeedingPlan.enabled.is_(True),
        FeedingPlan.deleted_at.is_(None),
    )
    for p in plans:
        pet_id = str(p.pet_id)
        # Fim previsto manda; no modo manual a data de compra é o reserva (planos antigos, ajustados antes do
        # ajuste de duração passar a atualizá-la, podem ter next_purchase_date vazio ou velho). Só vale data futura.
        candidates = [p.estimated_end_date, p.next_purchase_date] if p.no_consumption_control else [p.estimated_end_date]
        end = next((d for d in candidates if d and d >= today), None)
        if pet_id not in owners or not end:
            continue
        days = p.manual_reminder_days_before
        days = DEFAULT_DAYS_BEFORE if days is None or days < 0 else days
        remind_at = _at(end - timedelta(days=days), p.reminder_time)
        rows = by_pet.get(pet_id, [])
        pending = [r for r in rows if not r.sent]
        if pending:
            if remind_at > now:
                move += [(r.id, remind_at) for r in pending if abs(_utc(r.remind_at) - remind_at) > TOLERANCE]
            continue
        if remind_at <= now or any(_utc(r.remind_at) >= remind_at - TOLERANCE for r in rows):
            continue
        brand = (p.food_brand or "").strip() or "ração"
        create.append({
            "user_id": owners[pet_id],
            "pet_id": pet_id,
            "type": "food",
            "title": "🥣 Hora de comprar ração",
            "body": f"Estoque de {brand} previsto para acabar",
            "url": f"{_build_deep_link('food', pet_id)}&{AUTO_MARK}",
            "remind_at": remind_at,
        })
    return {"create": create, "move": move}


def apply(db, actions: dict) -> int:
    from . import Reminder

    for reminder_id, remind_at in actions["move"]:
        db.query(Reminder).filter(
            Reminder.id == reminder_id, Reminder.sent == False  # noqa: E712
        ).update({"remind_at": remind_at}, synchronize_session=False)
    for item in actions["create"]:
        db.add(Reminder(**item))
    db.commit()
    return len(actions["create"])


def reconcile_food_reminders(now: Optional[datetime] = None) -> int:
    from ..config import get_settings
    from ..db import SessionLocal

    if not get_settings().food_reminder_sync_enabled:
        return 0
    db = SessionLocal()
    try:
        actions = plan(db, now)
        created = apply(db, actions)
        if created or actions["move"]:
            logger.info("[PETMOL] food-sync: %d criados, %d remarcados", created, len(actions["move"]))
        return created
    except Exception:
        db.rollback()
        logger.exception("[PETMOL] food-sync falhou")
        return 0
    finally:
        db.close()
