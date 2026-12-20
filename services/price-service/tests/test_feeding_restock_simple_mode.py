"""Modo simples: "Comprei" marca a próxima compra com o mesmo intervalo; "Ainda tenho" empurra a data."""
from datetime import date, timedelta

from tests.test_feeding_flow import _headers, _signup_login_and_pet


def _setup(client, cid, email):
    token, pet_id = _signup_login_and_pet(client, cid, email)
    h = _headers(cid, token)
    r = client.post(
        f"/health/pets/{pet_id}/feeding/plan",
        json={"food_brand": "Ração Teste", "no_consumption_control": True,
              "last_refill_date": (date.today() - timedelta(days=30)).isoformat(),
              "next_purchase_date": date.today().isoformat()},
        headers=h,
    )
    assert r.status_code in (200, 201), r.text
    return pet_id, h


def _plan(client, pet_id, h):
    return client.get(f"/health/pets/{pet_id}/feeding/plan", headers=h).json()["plan"]


def test_comprei_marca_a_proxima_compra(client):
    pet_id, h = _setup(client, "cid-simple-1", "simple1@example.com")
    r = client.post(f"/health/pets/{pet_id}/feeding/plan/restock",
                    json={"refill_date": date.today().isoformat()}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["estimated_days_left"] == 30
    assert _plan(client, pet_id, h)["next_purchase_date"] == (date.today() + timedelta(days=30)).isoformat()


def test_ainda_tenho_empurra_a_data(client):
    pet_id, h = _setup(client, "cid-simple-2", "simple2@example.com")
    target = (date.today() + timedelta(days=7)).isoformat()
    r = client.patch(f"/health/pets/{pet_id}/feeding/plan/adjust",
                     json={"action": "set_end_date", "days": 0, "target_date": target}, headers=h)
    assert r.status_code == 200, r.text
    assert _plan(client, pet_id, h)["next_purchase_date"] == target
