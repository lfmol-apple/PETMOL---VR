"""Série do filhote: a 2ª dose (21 dias depois da 1ª) NÃO pode ser descartada como "duplicata" no registro rápido.
Caso real (02/12/2026): tutor registrou a dose de 19/10 e, ao registrar a seguinte, o servidor devolvia o registro antigo
(janela de ±45 dias) — o app dizia "registrada" e seguia mostrando a vacina como atrasada."""
from datetime import date, timedelta


def _h(cid, token=None):
    h = {"X-PETMOL-CLIENT-ID": cid}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def _setup(client, cid, email, birth):
    client.post("/auth/signup", json={"name": "Tutor", "email": email, "password": "senha123", "terms_accepted": True}, headers=_h(cid))
    token = client.post("/auth/login", json={"email": email, "password": "senha123"}, headers=_h(cid)).json()["access_token"]
    pet = client.post("/pets", json={"name": "Chico", "species": "dog", "birth_date": birth}, headers=_h(cid, token))
    assert pet.status_code in (200, 201), pet.text
    return token, pet.json()["id"]


def _add(client, cid, token, pet_id, applied_on, source="quick_add", needs_review=False):
    return client.post(
        f"/health/pets/{pet_id}/vaccines/bulk-confirm",
        json={"country_code": "BR", "species": "dog", "needs_review": needs_review, "vaccines": [{
            "display_name": "Polivalente (V10/V8)", "applied_on": applied_on, "source": source,
            "confirmed_by_user": True, "record_type": "confirmed_application"}]},
        headers=_h(cid, token))


def _count(client, cid, token, pet_id):
    return len(client.get(f"/pets/{pet_id}/vaccines", headers=_h(cid, token)).json())


def test_second_puppy_dose_21_days_later_is_saved_and_replaces_overdue():
    cid = "cid-serie-1"
    first = date.today() - timedelta(days=44)          # 1ª dose
    second = first + timedelta(days=21)                 # 2ª dose, dentro dos antigos ±45 dias
    token, pet_id = _setup(client := _client(), cid, "serie1@example.com", (first - timedelta(days=45)).isoformat())
    a = _add(client, cid, token, pet_id, first.isoformat())
    b = _add(client, cid, token, pet_id, second.isoformat())
    assert a.status_code == b.status_code == 200
    ida, idb = a.json()["vaccines"][0]["id"], b.json()["vaccines"][0]["id"]
    assert ida != idb, "a 2ª dose foi engolida como duplicata da 1ª"
    assert b.json()["vaccines"][0]["applied_on"] == second.isoformat()
    assert _count(client, cid, token, pet_id) == 2


def test_same_day_twice_is_still_one_record():
    cid = "cid-serie-2"
    day = date.today() - timedelta(days=3)
    token, pet_id = _setup(client := _client(), cid, "serie2@example.com", (day - timedelta(days=60)).isoformat())
    a = _add(client, cid, token, pet_id, day.isoformat())
    b = _add(client, cid, token, pet_id, day.isoformat())
    assert a.json()["vaccines"][0]["id"] == b.json()["vaccines"][0]["id"]
    assert _count(client, cid, token, pet_id) == 1


def test_photo_reading_keeps_the_45_day_tolerance():
    """Leitura por foto (OCR) continua como era: datas lidas com poucas semanas de diferença valem como a mesma aplicação."""
    cid = "cid-serie-3"
    day = date.today() - timedelta(days=100)
    token, pet_id = _setup(client := _client(), cid, "serie3@example.com", (day - timedelta(days=400)).isoformat())
    a = _add(client, cid, token, pet_id, day.isoformat(), source="ocr_card", needs_review=True)
    b = _add(client, cid, token, pet_id, (day + timedelta(days=20)).isoformat(), source="ocr_card", needs_review=True)
    assert a.json()["vaccines"][0]["id"] == b.json()["vaccines"][0]["id"]
    assert _count(client, cid, token, pet_id) == 1


def _client():
    from fastapi.testclient import TestClient
    from src.main import app
    return TestClient(app)
