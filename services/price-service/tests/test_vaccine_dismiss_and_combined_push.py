"""Dispensar o lembrete de vacina funciona; vacinas no mesmo minuto saem num aviso só, com todos os nomes."""
import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from src import notifications as n
from src.db import Base, SessionLocal, engine
from src.notifications import vaccine_sync as vs
from src.pets.models import Pet
from src.pets.router import update_vaccine
from src.pets.vaccine_models import VaccineRecord
from src.pets.vaccine_schemas import VaccineRecordOut, VaccineRecordUpdate


@pytest.fixture()
def db():
    Base.metadata.create_all(bind=engine)
    s = SessionLocal()
    for model in (n.Reminder, VaccineRecord, n.PushSubscription):
        s.query(model).delete()
    s.commit()
    yield s
    s.close()


def _pet(db):
    pet = Pet(id=str(uuid.uuid4()), user_id=str(uuid.uuid4()), name="Teco", species="dog")
    db.add(pet)
    db.commit()
    return pet


def _rem(db, pet, name, at, user_id=None, minutes_old=0):
    r = n.Reminder(user_id=user_id or pet.user_id, pet_id=pet.id, type="vaccine", title=f"💉 Reforço: {name}",
                   remind_at=at, created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_old))
    db.add(r)
    db.commit()
    return r


def _send(db, pet, monkeypatch):
    sent = []
    db.add(n.PushSubscription(user_id=pet.user_id, endpoint=f"https://x/{uuid.uuid4()}", p256dh="a", auth="b"))
    db.commit()
    monkeypatch.setattr(n, "_send_push", lambda sub, payload: (sent.append(json.loads(json.dumps(payload))) or True, False))
    n.send_due_reminders()
    db.expire_all()
    return sent


def test_dois_avisos_no_mesmo_minuto_viram_um_com_os_dois_nomes(db, monkeypatch):
    pet = _pet(db)
    at = datetime.now(timezone.utc) - timedelta(minutes=1)
    _rem(db, pet, "Polivalente V8/V10", at, minutes_old=60)
    _rem(db, pet, "Antirrábica", at, user_id="cuidador")
    (payload,) = _send(db, pet, monkeypatch)
    assert payload["title"] == "💉 Reforço: Antirrábica e Polivalente V8/V10"
    assert all(r.sent for r in db.query(n.Reminder))


def test_um_aviso_sozinho_mantem_o_titulo_e_o_mesmo_nome_nao_repete(db, monkeypatch):
    pet = _pet(db)
    at = datetime.now(timezone.utc) - timedelta(minutes=1)
    _rem(db, pet, "Antirrábica", at, minutes_old=5)
    _rem(db, pet, "Antirrábica", at)
    (payload,) = _send(db, pet, monkeypatch)
    assert payload["title"] == "💉 Reforço: Antirrábica"


def test_dispensar_grava_tira_o_aviso_e_a_rotina_nao_recria(db):
    pet = _pet(db)
    now = datetime.now(timezone.utc)
    old = VaccineRecord(id=str(uuid.uuid4()), pet_id=pet.id, vaccine_name="V10",
                        applied_date=now - timedelta(days=400), next_dose_date=now - timedelta(days=35))
    v = VaccineRecord(id=str(uuid.uuid4()), pet_id=pet.id, vaccine_name="V10",
                      applied_date=now - timedelta(days=10), next_dose_date=now + timedelta(days=355))
    db.add_all([old, v])
    db.commit()
    _rem(db, pet, "V10", now + timedelta(days=352))
    _rem(db, pet, "Antirrábica", now + timedelta(days=50))
    user = type("U", (), {"id": pet.user_id})()
    out = update_vaccine(v.id, VaccineRecordUpdate(next_dose_date=None, reminder_enabled=False), db=db, user=user)
    assert VaccineRecordOut.model_validate(out).next_dose_date is None
    assert [r.title for r in db.query(n.Reminder)] == ["💉 Reforço: Antirrábica"]
    assert vs.plan(db)["create"] == []  # a dose antiga da mesma vacina não ressuscita o aviso
