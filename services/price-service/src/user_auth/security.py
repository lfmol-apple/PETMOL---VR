"""Security helpers for local auth (password hashing + JWT)."""
from datetime import datetime, timedelta, timezone
from typing import Optional
import hashlib
import bcrypt
from jose import JWTError, jwt

from ..config import get_settings
from .schemas import TokenData

settings = get_settings()

ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    """Hash password using bcrypt"""
    password_bytes = password.encode('utf-8')
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password_bytes, salt).decode('utf-8')


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify password supporting bcrypt and legacy SHA256"""
    try:
        # Try bcrypt first
        if hashed_password.startswith('$2b$') or hashed_password.startswith('$2a$') or hashed_password.startswith('$2y$'):
            return bcrypt.checkpw(plain_password.encode('utf-8'), hashed_password.encode('utf-8'))
    except Exception:
        pass
    
    # Fallback to legacy SHA256 format
    try:
        legacy_hash = hashlib.sha256(plain_password.encode()).hexdigest()
        return legacy_hash == hashed_password
    except Exception:
        return False


def create_access_token(user_id: str, expires_delta: Optional[timedelta] = None) -> str:
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(minutes=settings.session_expire_minutes))
    to_encode = {"sub": user_id, "exp": expire, "iat": now}
    return jwt.encode(to_encode, settings.jwt_secret, algorithm=ALGORITHM)


def renewed_token(token: str) -> Optional[str]:
    """Sessão válida com mais de 1 dia (ou dos formatos antigos, sem data de emissão) ganha outra.
    Vencida ou inválida não é renovada."""
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except JWTError:
        return None
    user_id = payload.get("sub")
    issued = payload.get("iat")
    if not user_id or (issued and datetime.now(timezone.utc).timestamp() - issued < 86400):
        return None
    return create_access_token(user_id=user_id)


def decode_token(token: str) -> Optional[TokenData]:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
        user_id: Optional[str] = payload.get("sub")
        if not user_id:
            return None
        return TokenData(user_id=user_id)
    except JWTError:
        return None
