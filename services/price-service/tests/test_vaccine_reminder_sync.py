"""Aviso de vacina criado pelo servidor: cria só o que falta, só no futuro, sem mexer no que é do app."""
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from src.db import Base, SessionLocal, engine
from src.notifications import Reminder
from src.notifications import vaccine_sync as vs
from src.pets.models import Pet
from src.pets.vaccine_models import VaccineRecord


@pytest.fixture()
def db():
    Base.metadata.create_all(bind=engine)
    s = SessionLocal()
    s.query(Reminder).delete()
    s.query(VaccineRecord).delete()
    s.commit()
    yield s
    s.close()


def _pet(db):
    pet = Pet(id=str(uuid.uuid4()), user_id=str(uuid.uuid4()), name="Teco", species="dog")
    db.add(pet)
    db.commit()
    return pet


def _vac(db, pet, name="Antirrábica", applied=-30, nxt=200, **kw):
    today = date.today()
    v = VaccineRecord(
        id=str(uuid.uuid4()), pet_id=pet.id, vaccine_name=name,
        applied_date=today + timedelta(days=applied),
        next_dose_date=today + timedelta(days=nxt) if nxt is not None else None, **kw,
    )
    db.add(v)
    db.commit()
    return v


def _rems(db, pet):
    db.expire_all()
    return db.query(Reminder).filter(Reminder.pet_id == pet.id).all()


def _run(db):
    return vs.apply(db, vs.plan(db))


def test_cria_um_aviso_3_dias_antes_e_nao_repete(db):
    pet = _pet(db)
    v = _vac(db, pet)
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert r.user_id == pet.user_id and r.title == "💉 Reforço: Antirrábica"
    assert vs.AUTO_MARK in r.url and "modal=vaccines" in r.url
    local = vs._utc(r.remind_at).astimezone(vs.TZ)
    assert local.date() == date.today() + timedelta(days=197) and local.hour == 9
    assert _run(db) == 0 and len(_rems(db, pet)) == 1
    r.sent = True
    db.commit()
    assert _run(db) == 0  # enviado não volta


def test_nao_dispara_atrasado(db):
    pet = _pet(db)
    _vac(db, pet, "A", nxt=-10)
    _vac(db, pet, "B", nxt=2)      # o D-3 já passou
    assert _run(db) == 0


def test_so_a_dose_mais_recente_vale(db):
    pet = _pet(db)
    _vac(db, pet, "V10", applied=-400, nxt=40)
    _vac(db, pet, "V10", applied=-10, nxt=350)
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert vs._utc(r.remind_at).astimezone(vs.TZ).date() == date.today() + timedelta(days=347)


def test_respeita_aviso_criado_pelo_app(db):
    pet = _pet(db)
    _vac(db, pet)
    db.add(Reminder(id="do-app", user_id=pet.user_id, pet_id=pet.id, type="vaccine",
                    title="💉 Reforço: Antirrábica", remind_at=datetime.now(timezone.utc) + timedelta(days=100)))
    db.commit()
    assert _run(db) == 0
    assert [r.id for r in _rems(db, pet)] == ["do-app"]


def test_vacina_apagada_ou_data_mudada_limpa_o_aviso_criado_aqui(db):
    pet = _pet(db)
    v = _vac(db, pet)
    _run(db)
    v.next_dose_date = date.today() + timedelta(days=300)
    db.commit()
    _run(db)
    (r,) = _rems(db, pet)
    assert vs._utc(r.remind_at).astimezone(vs.TZ).date() == date.today() + timedelta(days=297)
    v.deleted = True
    db.commit()
    _run(db)
    assert _rems(db, pet) == []


def test_desligado_por_padrao(db):
    pet = _pet(db)
    _vac(db, pet)
    assert vs.reconcile_vaccine_reminders() == 0 and _rems(db, pet) == []


def test_mesma_vacina_com_outro_nome_vale_a_dose_mais_recente(db):
    pet = _pet(db)
    _vac(db, pet, "Canigen® R", applied=-360, nxt=20)
    _vac(db, pet, "Antirrábica Canina", applied=-10, nxt=355)
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert r.title == "💉 Reforço: Antirrábica Canina"


def test_vacinas_do_mesmo_dia_viram_um_aviso_com_os_dois_nomes(db):
    pet = _pet(db)
    _vac(db, pet, "Polivalente V8/V10")
    _vac(db, pet, "Antirrábica")
    assert _run(db) == 1
    (r,) = _rems(db, pet)
    assert r.title == "💉 Reforço: Antirrábica e Polivalente V8/V10"
    assert _run(db) == 0 and len(_rems(db, pet)) == 1


def test_ignora_data_impossivel_e_nome_que_nao_e_vacina(db):
    pet = _pet(db)
    _vac(db, pet, "Antirrábica", applied=20, nxt=385)
    _vac(db, pet, "Outro")
    _vac(db, pet, "ProHeart SR-12")
    assert _run(db) == 0


def test_familias():
    f = vs._family
    assert f("Canigen R") == f("Nobivac® Raiva") == f("Defensor®") == "raiva"
    assert f("Polivalente V8/V10") == f("ELEVENCELL VAC") == f("Poly 10") == "polivalente"
    assert f("Polivalente (V5/V4/V3)") == "felina" and f("Leishmaniose") == "leish"
