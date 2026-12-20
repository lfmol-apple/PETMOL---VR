"""Aviso de ração criado/remarcado pelo servidor: só o que falta, só no futuro, sem repetir."""
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from src.db import Base, SessionLocal, engine
from src.health.models import FeedingPlan
from src.notifications import Reminder
from src.notifications import food_sync as fs
from src.pets.models import Pet


@pytest.fixture()
def db():
    Base.metadata.create_all(bind=engine)
    s = SessionLocal()
    s.query(Reminder).delete()
    s.query(FeedingPlan).delete()
    s.commit()
    yield s
    s.close()


def _plan(db, ends_in=30, **kw):
    pet = Pet(id=str(uuid.uuid4()), user_id=str(uuid.uuid4()), name="Teco", species="dog")
    db.add(pet)
    p = FeedingPlan(pet_id=pet.id, species="dog", country_code="BR", food_brand="Golden",
                    estimated_end_date=date.today() + timedelta(days=ends_in), **kw)
    db.add(p)
    db.commit()
    return pet, p


def _rems(db, pet):
    db.expire_all()
    return db.query(Reminder).filter(Reminder.pet_id == pet.id).all()


def _run(db):
    return fs.apply(db, fs.plan(db))


def _day(r):
    return fs._utc(r.remind_at).astimezone(fs.TZ).date()


def test_cria_3_dias_antes_e_nao_repete(db):
    pet, _ = _plan(db)
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert r.user_id == pet.user_id and "Golden" in r.body and fs.AUTO_MARK in r.url
    assert _day(r) == date.today() + timedelta(days=27)
    assert _run(db) == 0 and len(_rems(db, pet)) == 1
    r.sent = True
    db.commit()
    assert _run(db) == 0


def test_nao_dispara_atrasado_nem_para_controle_desligado(db):
    _plan(db, ends_in=2)
    _plan(db, ends_in=-5)
    _plan(db, enabled=False)
    _plan(db, no_consumption_control=True)  # modo simples sem data de compra
    assert _run(db) == 0


def test_remarca_quando_a_data_muda(db):
    pet, p = _plan(db)
    _run(db)
    p.estimated_end_date += timedelta(days=20)
    db.commit()
    assert _run(db) == 0
    (r,) = _rems(db, pet)
    assert _day(r) == date.today() + timedelta(days=47)


def test_novo_ciclo_depois_de_aviso_enviado(db):
    pet, _ = _plan(db)
    db.add(Reminder(user_id=pet.user_id, pet_id=pet.id, type="food", title="x",
                    remind_at=datetime.now(timezone.utc) - timedelta(days=2), sent=True))
    db.commit()
    assert _run(db) == 1 and len(_rems(db, pet)) == 2


def test_modo_simples_usa_a_data_da_proxima_compra(db):
    pet, _ = _plan(db, ends_in=-5, no_consumption_control=True,
                   next_purchase_date=date.today() + timedelta(days=10))
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert _day(r) == date.today() + timedelta(days=7)


def test_desligado_por_padrao(db):
    pet, _ = _plan(db)
    assert fs.reconcile_food_reminders() == 0 and _rems(db, pet) == []
