"""Simulação do ciclo de vida da vacina pelo servidor: série do filhote, anual do adulto, retroativo, edição e exclusão."""
from datetime import date, timedelta

from tests.test_vaccine_series_not_swallowed import _add, _client, _count, _h, _setup


def _list(client, cid, token, pet_id):
    return sorted(client.get(f"/pets/{pet_id}/vaccines", headers=_h(cid, token)).json(), key=lambda v: v["applied_date"])


def test_puppy_series_three_doses_all_saved_in_order():
    client, cid = _client(), "cid-sim-1"
    d1 = date.today() - timedelta(days=50)
    token, pet = _setup(client, cid, "sim1@example.com", (d1 - timedelta(days=45)).isoformat())
    ids = []
    for k in range(3):
        r = _add(client, cid, token, pet, (d1 + timedelta(days=21 * k)).isoformat())
        assert r.status_code == 200, r.text
        ids.append(r.json()["vaccines"][0]["id"])
    assert len(set(ids)) == 3
    vs = _list(client, cid, token, pet)
    assert len(vs) == 3
    last = vs[-1]
    print("ULTIMA:", {k: last.get(k) for k in ("applied_date", "next_dose_date", "vaccine_name")})
    assert last["applied_date"][:10] == (d1 + timedelta(days=42)).isoformat()
    # a próxima dose da última não pode estar no passado (senão seguiria "atrasada")
    assert last["next_dose_date"][:10] > date.today().isoformat()


def test_adult_annual_booster_is_a_new_record():
    client, cid = _client(), "cid-sim-2"
    old = date.today() - timedelta(days=380)
    token, pet = _setup(client, cid, "sim2@example.com", (old - timedelta(days=900)).isoformat())
    _add(client, cid, token, pet, old.isoformat())
    r = _add(client, cid, token, pet, (date.today() - timedelta(days=2)).isoformat())
    assert r.status_code == 200
    assert _count(client, cid, token, pet) == 2
    last = _list(client, cid, token, pet)[-1]
    assert last["next_dose_date"][:10] > date.today().isoformat()


def test_backfilling_older_dose_after_newer_keeps_both():
    client, cid = _client(), "cid-sim-3"
    d2 = date.today() - timedelta(days=10)
    token, pet = _setup(client, cid, "sim3@example.com", (d2 - timedelta(days=80)).isoformat())
    _add(client, cid, token, pet, d2.isoformat())
    _add(client, cid, token, pet, (d2 - timedelta(days=21)).isoformat())
    vs = _list(client, cid, token, pet)
    assert len(vs) == 2
    assert vs[-1]["applied_date"][:10] == d2.isoformat()


def test_edit_and_delete_dose():
    client, cid = _client(), "cid-sim-4"
    d = date.today() - timedelta(days=30)
    token, pet = _setup(client, cid, "sim4@example.com", (d - timedelta(days=70)).isoformat())
    vid = _add(client, cid, token, pet, d.isoformat()).json()["vaccines"][0]["id"]
    new = (d + timedelta(days=5)).isoformat()
    r = client.patch(f"/vaccines/{vid}", json={"applied_date": new + "T12:00:00Z", "next_dose_date": (date.fromisoformat(new) + timedelta(days=21)).isoformat() + "T12:00:00Z"}, headers=_h(cid, token))
    print("PATCH:", r.status_code, r.text[:200])
    assert r.status_code == 200
    assert _list(client, cid, token, pet)[0]["applied_date"][:10] == new
    rd = client.delete(f"/vaccines/{vid}", headers=_h(cid, token))
    print("DELETE:", rd.status_code)
    assert rd.status_code in (200, 204)
    assert _count(client, cid, token, pet) == 0
