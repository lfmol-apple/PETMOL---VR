"""Aviso GERAL das vacinas: público = quem tem vacina atrasada hoje (menos os já avisados no prioritário);
push para quem tem aparelho, e-mail só para quem não tem; nunca os dois; uma vez só; texto verdadeiro para todos."""
from datetime import datetime, timedelta, timezone

import pytest

import src.admin.vaccine_fixed_notice as vfn
import src.admin.vaccine_swallowed_notice as vsn
from src.admin.deps import get_current_admin, get_current_admin_or_readonly_key
from src.admin.vaccine_date_notice import AdminNoticeLog
from src.db import SessionLocal
from src.main import app

BASE = "/v1/admin/notices/vaccine-fixed"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    app.dependency_overrides[get_current_admin] = lambda: ("fake-user", "fake-admin")
    app.dependency_overrides[get_current_admin_or_readonly_key] = lambda: ("fake-user", "fake-admin")
    monkeypatch.setattr(vsn, "quiet_hours_now", lambda: False)
    monkeypatch.setattr(vsn, "_spawn", lambda fn: fn())          # em produção roda em segundo plano
    yield
    app.dependency_overrides.pop(get_current_admin, None)
    app.dependency_overrides.pop(get_current_admin_or_readonly_key, None)


def _h(cid, token=None):
    h = {"X-PETMOL-CLIENT-ID": cid}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def _tutor(client, n, pet_name="Rex"):
    cid, email = f"cid-vf{n}", f"vf{n}@example.com"
    client.post("/auth/signup", json={"name": "Maria Silva", "email": email, "password": "senha123", "terms_accepted": True}, headers=_h(cid))
    token = client.post("/auth/login", json={"email": email, "password": "senha123"}, headers=_h(cid)).json()["access_token"]
    uid = client.get("/auth/me", headers=_h(cid, token)).json()["id"]
    pet_id = client.post("/pets", json={"name": pet_name, "species": "dog"}, headers=_h(cid, token)).json()["id"]
    return uid, pet_id


def _vac(pet_id, name="V10", applied_ago=40, next_in=-19):
    from src.pets.vaccine_models import VaccineRecord

    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        db.add(VaccineRecord(pet_id=pet_id, vaccine_name=name, applied_date=now - timedelta(days=applied_ago),
                             next_dose_date=now + timedelta(days=next_in), source="quick_add"))
        db.commit()


def _preview(client):
    return client.get(f"{BASE}/preview").json()


def test_audience_is_only_overdue_and_skips_already_notified(client):
    a, pa = _tutor(client, 1); _vac(pa)                                          # atrasada → SIM
    b, pb = _tutor(client, 2); _vac(pb, next_in=20)                              # em dia → NÃO
    c, pc = _tutor(client, 3); _vac(pc); _vac(pc, applied_ago=5, next_in=16)     # atrasou mas há dose mais nova da mesma vacina → NÃO
    d, pd = _tutor(client, 4); _vac(pd)                                          # atrasada, mas já recebeu o prioritário → NÃO
    with SessionLocal() as db:
        db.add(AdminNoticeLog(notice_key=vsn.NOTICE_KEY, user_id=d))
        db.commit()
    e, pe = _tutor(client, 5)                                                    # sem nenhuma vacina → NÃO
    r = client.get(f"{BASE}/preview")
    assert r.status_code == 200 and "@" not in r.text
    assert r.json() == {"users_affected": 1, "pets_affected": 1, "already_notified": 0, "to_notify_now": 1}


def test_push_only_for_those_with_device_email_only_for_the_rest(client, monkeypatch):
    a, pa = _tutor(client, 6, "Chico"); _vac(pa)        # tem aparelho
    b, pb = _tutor(client, 7, "Mel"); _vac(pb)          # não tem
    pushes, mails = [], []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: pushes.append((uid, payload)) or (1 if uid == a else 0))
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: mails.append(kw) or True)

    assert client.post(f"{BASE}/send").json() == {"ok": True, "started": True, "total": 2}
    assert len(pushes) == 2 and len(mails) == 1
    assert mails[0]["to"] == "vf7@example.com"                                   # só quem NÃO tem push recebe e-mail
    p_a = next(p for u, p in pushes if u == a)
    assert p_a["data"]["url"] == f"/home?modal=vaccines&petId={pa}"
    st = client.get(f"{BASE}/status").json()
    assert st["finished"] == 2 and st["push_sent"] == 1 and st["push_none"] == 1 and st["email_sent"] == 1 and st["retryable"] == 0
    assert client.post(f"{BASE}/send").json() == {"ok": True, "started": False, "total": 0}   # uma vez só
    assert len(pushes) == 2 and len(mails) == 1


def test_push_exception_falls_back_to_email_and_failed_email_is_retried_alone(client, monkeypatch):
    a, pa = _tutor(client, 8); _vac(pa)
    mails = []

    def boom(uid, payload):
        raise RuntimeError("push fora do ar")

    monkeypatch.setattr("src.notifications.push_to_user", boom)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: False)
    client.post(f"{BASE}/send")
    st = client.get(f"{BASE}/status").json()
    assert st["push_failed"] == 1 and st["email_failed"] == 1 and st["retryable"] == 1

    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: 0)      # push volta, mas sem aparelho
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: mails.append(kw) or True)
    assert client.post(f"{BASE}/resend-failed").json()["total"] == 1
    st = client.get(f"{BASE}/status").json()
    assert len(mails) == 1 and st["email_sent"] == 1 and st["retryable"] == 0


def test_blocked_in_quiet_hours_and_while_running(client, monkeypatch):
    a, pa = _tutor(client, 9); _vac(pa)
    monkeypatch.setattr(vsn, "quiet_hours_now", lambda: True)
    assert client.post(f"{BASE}/send").status_code == 409
    assert client.post(f"{BASE}/resend-failed").status_code == 409
    monkeypatch.setattr(vsn, "quiet_hours_now", lambda: False)
    with SessionLocal() as db:
        db.add(AdminNoticeLog(notice_key=vfn.NOTICE_KEY, user_id=a))             # marcado agora, sem resultado = rodando
        db.commit()
    r = client.post(f"{BASE}/send")
    assert r.status_code == 409 and "andamento" in r.json()["detail"]


def test_two_runs_at_once_never_notify_the_same_person_twice(client, monkeypatch):
    a, pa = _tutor(client, 10); _vac(pa)
    sent = []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: sent.append(uid) or 1)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: sent.append("mail") or True)
    with SessionLocal() as db:
        db.add(AdminNoticeLog(notice_key=vfn.NOTICE_KEY, user_id=a))
        db.commit()
    vfn._run_send([a])
    assert sent == []


def test_text_is_true_for_everyone_never_claims_a_lost_dose():
    subject, text, html = vfn.build_email("Ana Souza", [("pid-1", "Chico")])
    low = (text + html + subject).lower()
    assert "erro nosso" not in low and "não foi salva" not in low and "sua dose" not in low   # só o prioritário afirma isso
    assert "petId=pid-1" in text and "petId=pid-1" in html and "utm_campaign=vacina_erro_corrigido" in html
    push = vfn.build_push([("pid-1", "Chico")])
    assert push["data"]["url"] == "/home?modal=vaccines&petId=pid-1" and "Corrigimos" in push["title"]
