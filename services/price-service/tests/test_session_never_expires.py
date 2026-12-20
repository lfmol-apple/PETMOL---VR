"""A sessão não vence sozinha: dura anos, renova na abertura do app e só termina em "Sair"."""
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from jose import jwt

from src.db import Base, SessionLocal, engine
from src.main import app
from src.user_auth import security
from src.user_auth.models import User

client = TestClient(app)


def _user():
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        u = User(id=str(uuid.uuid4()), name="T", email=f"{uuid.uuid4().hex}@ex.com",
                 password_hash=security.hash_password("x12345678"), terms_accepted=True)
        db.add(u)
        db.commit()
        return u.id


def _old_format(uid, days):
    """Token como o de antes: sem data de emissão, vence em poucos dias."""
    exp = datetime.now(timezone.utc) + timedelta(days=days)
    return jwt.encode({"sub": uid, "exp": exp}, security.settings.jwt_secret, algorithm=security.ALGORITHM)


def _me(token):
    client.cookies.clear()
    return client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})


def test_sessao_nova_dura_anos():
    claims = jwt.get_unverified_claims(security.create_access_token("a"))
    assert claims["exp"] - claims["iat"] > 3600 * 24 * 365 * 9


def test_quem_ja_esta_logado_ganha_a_sessao_longa_ao_abrir_o_app():
    r = _me(_old_format(_user(), 2))
    assert r.status_code == 200
    fresh = r.headers["X-Session-Token"]
    assert jwt.get_unverified_claims(fresh)["exp"] > (datetime.now(timezone.utc) + timedelta(days=3000)).timestamp()
    assert "petmol_session=" in r.headers["set-cookie"]
    assert "X-Session-Token" not in _me(fresh).headers  # recém emitida: não troca de novo


def test_vencida_ou_falsa_nao_e_renovada():
    uid = _user()
    for token in (_old_format(uid, -1), "lixo"):
        r = _me(token)
        assert r.status_code == 401 and "X-Session-Token" not in r.headers
