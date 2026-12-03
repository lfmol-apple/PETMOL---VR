"""Aviso da dose de vacina descartada (#886): público exato, prévia sem e-mail,
envio único por push+e-mail, e o toque leva à tela de vacinas do pet certo."""
import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

import src.admin.vaccine_swallowed_notice as vsn
from src.admin.deps import get_current_admin, get_current_admin_or_readonly_key
from src.db import SessionLocal
from src.main import app


@pytest.fixture(autouse=True)
def _admin(monkeypatch):
    app.dependency_overrides[get_current_admin] = lambda: ("fake-user", "fake-admin")
    app.dependency_overrides[get_current_admin_or_readonly_key] = lambda: ("fake-user", "fake-admin")
    # "correção entrou no ar" daqui a 1h: eventos de agora contam como ANTES da correção
    monkeypatch.setattr(vsn, "FIX_AT", datetime.now(timezone.utc) + timedelta(hours=1))
    # meio-dia em Brasília (fora do silêncio); o relógio dos eventos continua o real via datetime.now nos helpers do teste
    monkeypatch.setattr(vsn, "quiet_hours_now", lambda: False)
    yield
    app.dependency_overrides.pop(get_current_admin, None)
    app.dependency_overrides.pop(get_current_admin_or_readonly_key, None)


def _h(cid, token=None):
    h = {"X-PETMOL-CLIENT-ID": cid}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def _tutor(client, n, pet_name="Rex"):
    cid, email = f"cid-sw{n}", f"sw{n}@example.com"
    client.post("/auth/signup", json={"name": "Maria Silva", "email": email, "password": "senha123",
                                      "terms_accepted": True}, headers=_h(cid))
    token = client.post("/auth/login", json={"email": email, "password": "senha123"}, headers=_h(cid)).json()["access_token"]
    me = client.get("/auth/me", headers=_h(cid, token)).json()
    pet_id = client.post("/pets", json={"name": pet_name, "species": "dog"}, headers=_h(cid, token)).json()["id"]
    return me["id"], pet_id


def _record(pet_id, name="V10", created_at=None, next_in_days=-19, applied_days_ago=40):
    from src.pets.vaccine_models import VaccineRecord

    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        rec = VaccineRecord(pet_id=pet_id, vaccine_name=name, applied_date=now - timedelta(days=applied_days_ago),
                            next_dose_date=now + timedelta(days=next_in_days), source="quick_add")
        db.add(rec)
        db.commit()
        if created_at:
            rec.created_at = created_at
            db.commit()
        return rec.id


def _events(user_id, vaccine_id, n, source="quick_add"):
    from src.analytics.models import AnalyticsProductEvent

    with SessionLocal() as db:
        for _ in range(n):
            db.add(AnalyticsProductEvent(
                event_id=uuid4().hex, event_name="vaccine_record_created", user_id=user_id,
                occurred_at=datetime.now(timezone.utc) - timedelta(minutes=5),
                properties_json=json.dumps({"vaccine_id": vaccine_id, "source": source}),
            ))
        db.commit()


def test_only_repeated_attempts_on_same_record_are_targeted(client):
    u1, p1 = _tutor(client, 1)            # 3 tentativas no mesmo registro → avisar
    _events(u1, _record(p1), 3)
    u2, p2 = _tutor(client, 2)            # 1 tentativa só → NÃO
    _events(u2, _record(p2), 1)
    u3, p3 = _tutor(client, 3)            # repetiu, mas de outra origem (ocr) → NÃO
    _events(u3, _record(p3), 3, source="ocr_card")
    u4, p4 = _tutor(client, 4)            # repetiu, mas já refez depois da correção → NÃO
    _events(u4, _record(p4), 2)
    _record(p4, name="V8", created_at=vsn.FIX_AT + timedelta(minutes=5))

    r = client.get("/v1/admin/notices/vaccine-swallowed/preview")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body == {"users_affected": 1, "pets_affected": 1, "already_notified": 0, "to_notify_now": 1}
    assert "@" not in r.text


def test_attempts_after_the_fix_are_not_counted(client, monkeypatch):
    u, p = _tutor(client, 5)
    # registro antigo: o que isola a regra do corte (e não a de "já refez")
    _events(u, _record(p, created_at=datetime.now(timezone.utc) - timedelta(days=30)), 3)
    monkeypatch.setattr(vsn, "FIX_AT", datetime.now(timezone.utc) - timedelta(hours=1))
    assert client.get("/v1/admin/notices/vaccine-swallowed/preview").json()["users_affected"] == 0


def _inline(monkeypatch):
    """Em produção o envio roda em segundo plano; nos testes, na hora."""
    monkeypatch.setattr(vsn, "_spawn", lambda fn: fn())


def test_send_once_push_deeplink_and_email(client, monkeypatch):
    _inline(monkeypatch)
    u, p = _tutor(client, 6, pet_name="Chico")
    _events(u, _record(p), 4)
    pushes, mails = [], []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: pushes.append((uid, payload)) or 1)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: mails.append(kw) or True)

    r1 = client.post("/v1/admin/notices/vaccine-swallowed/send")
    assert r1.status_code == 200, r1.text
    assert r1.json() == {"ok": True, "started": True, "total": 1}

    payload = pushes[0][1]
    assert payload["data"]["url"] == f"/home?modal=vaccines&petId={p}"
    assert "Chico" in payload["title"]
    mail = mails[0]
    assert mail["to"] == "sw6@example.com"
    assert "Chico" in mail["subject"] and "Maria" in mail["subject"]
    assert f"petId={p}" in mail["body_html"] and f"petId={p}" in mail["body_text"]
    assert "erro nosso" in mail["body_text"]

    st = client.get("/v1/admin/notices/vaccine-swallowed/status").json()
    assert st["finished"] == 1 and st["push_sent"] == 1 and st["email_sent"] == 1 and st["retryable"] == 0

    r2 = client.post("/v1/admin/notices/vaccine-swallowed/send")
    assert r2.json() == {"ok": True, "started": False, "total": 0}   # segunda chamada não reenvia
    assert len(pushes) == 1 and len(mails) == 1
    assert client.get("/v1/admin/notices/vaccine-swallowed/preview").json()["already_notified"] == 1


def test_failures_are_recorded_per_person_and_resend_redoes_only_the_failed_channel(client, monkeypatch):
    _inline(monkeypatch)
    u, p = _tutor(client, 7)
    _events(u, _record(p), 2)
    pushes, mails = [], []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: pushes.append(uid) or 1)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: False)          # e-mail recusado
    client.post("/v1/admin/notices/vaccine-swallowed/send")
    st = client.get("/v1/admin/notices/vaccine-swallowed/status").json()
    assert st["push_sent"] == 1 and st["email_failed"] == 1 and st["retryable"] == 1

    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: mails.append(kw) or True)   # provedor voltou
    r = client.post("/v1/admin/notices/vaccine-swallowed/resend-failed")
    assert r.json() == {"ok": True, "started": True, "total": 1}
    assert len(mails) == 1 and len(pushes) == 1       # só o e-mail foi refeito; o push que já saiu NÃO repete
    st = client.get("/v1/admin/notices/vaccine-swallowed/status").json()
    assert st["email_sent"] == 1 and st["retryable"] == 0
    assert client.post("/v1/admin/notices/vaccine-swallowed/resend-failed").json()["total"] == 0


def test_push_exception_does_not_block_email(client, monkeypatch):
    _inline(monkeypatch)
    u, p = _tutor(client, 12)
    _events(u, _record(p), 2)

    def boom(uid, payload):
        raise RuntimeError("push fora do ar")

    monkeypatch.setattr("src.notifications.push_to_user", boom)
    mails = []
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: mails.append(kw) or True)
    client.post("/v1/admin/notices/vaccine-swallowed/send")
    st = client.get("/v1/admin/notices/vaccine-swallowed/status").json()
    assert st["push_failed"] == 1 and st["email_sent"] == 1 and len(mails) == 1


def test_running_send_blocks_a_second_one_but_old_unknown_marks_do_not(client, monkeypatch):
    from src.admin.vaccine_date_notice import AdminNoticeLog

    u, p = _tutor(client, 13)
    _events(u, _record(p), 2)
    u2, p2 = _tutor(client, 14)
    _events(u2, _record(p2), 2)
    with SessionLocal() as db:
        db.add(AdminNoticeLog(notice_key=vsn.NOTICE_KEY, user_id=u))          # marcado agora, sem resultado = rodando
        db.commit()
    r = client.post("/v1/admin/notices/vaccine-swallowed/send")
    assert r.status_code == 409 and "andamento" in r.json()["detail"]
    with SessionLocal() as db:
        m = db.query(AdminNoticeLog).filter_by(user_id=u).first()
        m.sent_at = datetime.now(timezone.utc) - timedelta(hours=2)            # envio antigo, sem resultado = desconhecido
        db.commit()
    assert client.get("/v1/admin/notices/vaccine-swallowed/status").json()["unknown"] == 1
    _inline(monkeypatch)
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: 1)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: True)
    assert client.post("/v1/admin/notices/vaccine-swallowed/send").json()["total"] == 1   # só o u2; o u antigo não repete


def test_two_pets_listed_in_one_email():
    pets = [("pid-1", "Rex", "V10"), ("pid-2", "Mel", "V8")]
    subject, text, html = vsn.build_email("Ana Souza", pets)
    assert "dos seus pets Rex e Mel" in subject and subject.startswith("Ana,")
    assert "petId=pid-1" in html and "petId=pid-2" in html
    assert "petId=pid-1" in text and "petId=pid-2" in text


def test_not_overdue_or_newer_dose_are_left_out(client):
    u1, p1 = _tutor(client, 8)            # tocou 2x mas a próxima dose é no futuro → NÃO
    _events(u1, _record(p1, next_in_days=20), 2)
    u2, p2 = _tutor(client, 9)            # atrasada, mas já existe dose mais nova da mesma vacina → NÃO
    _events(u2, _record(p2), 2)
    _record(p2, applied_days_ago=5, next_in_days=16, created_at=datetime.now(timezone.utc) - timedelta(days=5))
    u3, p3 = _tutor(client, 10)           # atrasada e sem dose nova → SIM
    _events(u3, _record(p3), 2)
    assert client.get("/v1/admin/notices/vaccine-swallowed/preview").json()["users_affected"] == 1


def test_send_is_blocked_during_quiet_hours(client, monkeypatch):
    u, p = _tutor(client, 11)
    _events(u, _record(p), 2)
    monkeypatch.undo()  # volta ao relógio real da função, e fixa 02:00 de Brasília (05:00 UTC)
    monkeypatch.setattr(vsn, "FIX_AT", datetime.now(timezone.utc) + timedelta(hours=1))
    monkeypatch.setattr(vsn, "_now", lambda: datetime(2026, 12, 4, 5, 0, tzinfo=timezone.utc))
    sent = []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: sent.append(uid) or 1)
    _inline(monkeypatch)
    r = client.post("/v1/admin/notices/vaccine-swallowed/send")
    assert r.status_code == 409 and "silêncio" in r.json()["detail"]
    assert client.post("/v1/admin/notices/vaccine-swallowed/resend-failed").status_code == 409
    assert sent == []
    monkeypatch.setattr(vsn, "_now", lambda: datetime(2026, 12, 4, 15, 0, tzinfo=timezone.utc))   # 12:00 em Brasília
    assert vsn.quiet_hours_now() is False


def test_two_runs_at_once_never_notify_the_same_person_twice(client, monkeypatch):
    """Duas execuções simultâneas (ou um reinício no meio): quem já está marcado é pulado, sem erro e sem repetir."""
    from src.admin.vaccine_date_notice import AdminNoticeLog

    u, p = _tutor(client, 15)
    _events(u, _record(p), 2)
    sent = []
    monkeypatch.setattr("src.notifications.push_to_user", lambda uid, payload: sent.append(uid) or 1)
    monkeypatch.setattr("src.mailer.send_mail", lambda **kw: sent.append("mail") or True)
    with SessionLocal() as db:
        db.add(AdminNoticeLog(notice_key=vsn.NOTICE_KEY, user_id=u))     # a outra execução já marcou
        db.commit()
    vsn._run_send([u])
    assert sent == []
