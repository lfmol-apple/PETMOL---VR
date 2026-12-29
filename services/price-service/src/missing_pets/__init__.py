"""
Missing Pets — funcionalidade Pet Sumido do PETMOL.

Endpoints:
  POST   /missing-pets                   — registrar pet desaparecido (auth)
  GET    /missing-pets                   — listar ativos (público)
  PATCH  /missing-pets/{id}/found       — marcar como encontrado (dono)
  POST   /missing-pets/{id}/report-found — achador reporta (sem auth)
"""
import json
import math
import mimetypes
import os
import uuid
import logging
import threading
import asyncio
import base64 as _base64
import io
import re
import secrets
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import Column, Integer, String, DateTime, Text, Float, UniqueConstraint, func
from sqlalchemy.orm import Session

from ..db import Base, get_db, SessionLocal
from ..user_auth.deps import get_current_user, get_current_user_optional
from ..user_auth.models import User
from ..rate_limit import rate_limiter
from ..notifications import (
    PushSubscription,
    _load_subscriptions_by_user,
    _load_active_native_user_ids,
    push_to_user,
)
from ..family.models import FamilyGroup, FamilyMember
from ..pets.access import accessible_pets_query, get_accessible_pet_or_404

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/missing-pets", tags=["Missing Pets"])
sighting_router = APIRouter(prefix="/pet-sightings", tags=["Pet Sightings"])


# ── Rate limit dos endpoints públicos do Pet Sumido ─────────────────────────
# Sliding window em memória por (bucket, IP/client-id). Reaproveita o
# _get_client_ip do rate_limiter global (CF-Connecting-IP > X-Forwarded-For >
# ...). Não é distribuído, mas o serviço roda como um processo — suficiente
# como barreira anti-abuso (spam de relatos, flood de match-photo, etc.).
_rl_events: dict[str, list[float]] = {}


def _enforce_rate_limit(request: Request, bucket: str, max_requests: int, window_seconds: int) -> None:
    import time as _time
    now = _time.time()
    key = f"{bucket}:{rate_limiter._get_client_ip(request)}"
    window_start = now - window_seconds
    events = [t for t in _rl_events.get(key, []) if t > window_start]
    if len(events) >= max_requests:
        raise HTTPException(
            status_code=429,
            detail="Muitas tentativas em pouco tempo. Aguarde um pouco antes de tentar de novo.",
            headers={"Retry-After": str(window_seconds)},
        )
    events.append(now)
    _rl_events[key] = events
    if len(_rl_events) > 5000:  # limpeza preguiçosa
        for k in list(_rl_events.keys()):
            _rl_events[k] = [t for t in _rl_events[k] if t > now - 3600]
            if not _rl_events[k]:
                del _rl_events[k]


def _finder_identity_payload(finder_user_id: str | None) -> dict:
    """§11: conta autenticada = identidade técnica mais rastreável — NUNCA
    'confiável'/'seguro'/'verificado'. Sem conta = 'Relato não verificado'."""
    if finder_user_id:
        return {"finder_identity": "petmol_user", "finder_identity_label": "Usuário PETMOL"}
    return {"finder_identity": "unverified", "finder_identity_label": "Relato não verificado"}

# ── Notified tracking (evita renotificar quem já recebeu) ────────────────────
# Era um arquivo JSON solto (mp_notified.json) fora de qualquer migração —
# não sobrevivia a deploy (cada release extrai um diretório novo do zero) e
# não dava pra consultar "quem recebeu o alerta X" depois do fato. Agora é
# a tabela MissingPetNotification (durável) + a coluna
# MissingPet.last_sighting_broadcast_at.


def _get_excluded_user_ids(db: Session, mp_id: str, owner_id: Optional[str]) -> set:
    rows = db.query(MissingPetNotification.user_id).filter(MissingPetNotification.missing_pet_id == mp_id).all()
    excluded = {r[0] for r in rows}
    if owner_id:
        excluded.add(str(owner_id))
    return excluded


def _mark_notified(db: Session, mp_id: str, user_ids: list, reason: str) -> None:
    if not user_ids:
        return
    already = {
        r[0] for r in db.query(MissingPetNotification.user_id).filter(
            MissingPetNotification.missing_pet_id == mp_id,
            MissingPetNotification.user_id.in_(list(set(user_ids))),
        ).all()
    }
    for uid in set(user_ids):
        if uid in already:
            continue
        db.add(MissingPetNotification(missing_pet_id=mp_id, user_id=uid, reason=reason))
    db.commit()


def _should_sighting_broadcast(mp: "MissingPet", min_gap_hours: int = 6) -> bool:
    """Evita re-alertar a região por avistamento mais de uma vez a cada
    ~6h — vários relatos seguidos não devem virar vários pushes."""
    last = mp.last_sighting_broadcast_at
    if not last:
        return True
    if last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - last).total_seconds() >= min_gap_hours * 3600


def _mark_sighting_broadcast(db: Session, mp: "MissingPet") -> None:
    mp.last_sighting_broadcast_at = datetime.now(timezone.utc)
    db.add(mp)
    db.commit()


# ── Raio de notificação ──────────────────────────────────────────────────────
# Decisão de produto (06/09/2026, revisada 16/09/2026 e 17/09/2026): o raio
# cresce SOZINHO com o tempo desde o desaparecimento, mas de forma
# decrescente (raiz do tempo, não linear — um pet perdido não anda em linha
# reta por dias a fio; o modelo se aproxima mais de uma busca não-direcionada
# por área) e com um TETO por espécie: cão não passa de 20 km, gato não passa
# de 15 km. O teto é atingido por volta de 72h (3 dias) — depois disso
# alargar mais o raio deixa de ajudar a achar o pet e só notifica gente cada
# vez mais longe à toa. Mínimo 2 km. Não depende de cron nem de o tutor
# editar o alerta — é calculado on-read a cada broadcast/consulta.

_SPECIES_RADIUS_CAP_KM = {"dog": 20.0, "cachorro": 20.0, "cat": 15.0, "gato": 15.0}
_DEFAULT_RADIUS_CAP_KM = 10.0
_RADIUS_CAP_REACHED_AT_HOURS = 72.0


def _species_radius_cap_km(species: str | None) -> float:
    return _SPECIES_RADIUS_CAP_KM.get((species or "").strip().lower(), _DEFAULT_RADIUS_CAP_KM)


def _species_radius_growth_rate(species: str | None) -> float:
    """km por sqrt(hora) — calibrado para atingir o teto da espécie em
    _RADIUS_CAP_REACHED_AT_HOURS horas."""
    cap = _species_radius_cap_km(species)
    return cap / math.sqrt(_RADIUS_CAP_REACHED_AT_HOURS)


# missing_date/missing_time vêm do formulário no horário LOCAL do tutor.
# Lançamento é Brasil (America/Sao_Paulo = UTC-3, sem horário de verão desde
# 2019), então interpretamos nesse fuso. Erro de 1 fuso ≈ 5 km de raio — não
# crítico, e o `max(0, ...)` cobre um horário levemente no futuro.
_BR_TZ = timezone(timedelta(hours=-3))


def _missing_date_br(missing_date: str | None) -> str | None:
    """`missing_date` é guardado como "YYYY-MM-DD" (ver strptime acima) —
    formata pra "DD/MM/YYYY" nos textos de push/notificação (usuário
    reportou a data "americana" na notificação de Pet Sumido). Formato
    inesperado cai de volta no valor cru em vez de quebrar o envio."""
    if not missing_date:
        return None
    try:
        return datetime.strptime(missing_date, "%Y-%m-%d").strftime("%d/%m/%Y")
    except ValueError:
        return missing_date


def _missing_since(mp: "MissingPet") -> datetime | None:
    if mp.missing_date:
        try:
            t = (mp.missing_time or "00:00")[:5]
            dt = datetime.strptime(f"{mp.missing_date} {t}", "%Y-%m-%d %H:%M")
            return dt.replace(tzinfo=_BR_TZ)
        except Exception:
            pass
    created = mp.created_at
    if created is not None and created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return created


def _grown_radius_km(species: str | None, base_radius: float | None, since: datetime | None) -> float:
    """Núcleo do cálculo de raio (usado tanto pelo ponto original quanto por
    qualquer ponto extra aberto por avistamento, ver MissingPetMonitorPoint
    abaixo): o maior entre o valor-base já guardado e o que o tempo desde
    `since` já justifica, respeitando o teto da espécie."""
    cap = _species_radius_cap_km(species)
    base = min(cap, float(base_radius or 2.0))
    if since is None:
        return max(2.0, base)
    if since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    hours = max(0.0, (datetime.now(timezone.utc) - since).total_seconds() / 3600.0)
    grown = math.ceil(_species_radius_growth_rate(species) * math.sqrt(hours))
    return float(min(cap, max(2.0, base, grown)))


def _effective_radius_km(mp: "MissingPet") -> float:
    """Raio efetivo AGORA do ponto ORIGINAL (onde o pet sumiu): o maior
    entre o valor guardado e o que o tempo desde o desaparecimento já
    justifica, respeitando o teto da espécie."""
    return _grown_radius_km(mp.species, mp.current_radius_km, _missing_since(mp))


def _point_effective_radius_km(point: "MissingPetMonitorPoint", species: str | None) -> float:
    """Mesma conta de _effective_radius_km, mas pro relógio de UM ponto
    monitorado específico — o original (criado no desaparecimento) ou um
    extra aberto por avistamento em região diferente (o relógio desse
    conta a partir do avistamento, não do desaparecimento original)."""
    return _grown_radius_km(species, point.current_radius_km, point.created_at)


# ── Geo helper ───────────────────────────────────────────────────────────────

def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlng / 2) ** 2
    return R * 2 * math.asin(math.sqrt(a))


# ── Models ───────────────────────────────────────────────────────────────────

class FoundReport(Base):
    __tablename__ = "found_reports"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    finder_contact = Column(String(200), nullable=False)
    finder_location = Column(String(500), nullable=True)
    notes = Column(Text, nullable=True)
    finder_photos = Column(Text, nullable=True)
    finder_video_url = Column(Text, nullable=True)
    proof_challenge = Column(String(160), nullable=True)
    proof_challenge_id = Column(String(36), nullable=True, index=True)
    proof_verified = Column(Integer, nullable=True, default=0)
    compatibility_score = Column(Integer, nullable=True)
    compatibility_analysis = Column(Text, nullable=True)
    risk_level = Column(String(20), nullable=True)
    risk_flags = Column(Text, nullable=True)
    dismissed = Column(Integer, nullable=True, default=0)
    finder_user_id = Column(String(36), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class MissingPet(Base):
    __tablename__ = "missing_pets"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String(36), nullable=True, index=True)
    pet_id = Column(String(36), nullable=True)
    pet_name = Column(String(200), nullable=False)
    species = Column(String(50), nullable=True)
    breed = Column(String(200), nullable=True)
    characteristics = Column(Text, nullable=True)
    contact = Column(String(100), nullable=False)
    reporter_type = Column(String(30), nullable=True, default="tutor_app")
    reporter_contact = Column(String(200), nullable=True)
    access_token = Column(String(96), nullable=True, unique=True, index=True)
    public_slug = Column(String(220), nullable=True, unique=True, index=True)
    last_seen_location = Column(String(500), nullable=True)
    lat = Column(Float, nullable=True)
    lng = Column(Float, nullable=True)
    missing_date = Column(String(20), nullable=True)
    missing_time = Column(String(10), nullable=True)
    photo_url = Column(Text, nullable=True)
    status = Column(String(20), default="active")
    current_radius_km = Column(Float, default=2.0)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    found_at = Column(DateTime, nullable=True)
    # Throttle de re-alerta por avistamento (_should_sighting_broadcast) —
    # era guardado num arquivo JSON solto (mp_notified.json), que some a
    # cada deploy; agora é coluna de verdade (achado real, 02/10/2026: o
    # dono perguntou "quem recebeu o alerta da Mel?" e a resposta, pra
    # qualquer alerta, era "não dá pra saber" — o registro não sobrevivia
    # a nenhum deploy).
    last_sighting_broadcast_at = Column(DateTime(timezone=True), nullable=True)


class MissingPetNotification(Base):
    """Quem recebeu push de um alerta específico, e por quê — registro
    DURÁVEL (tabela de banco, sobrevive a deploy), substitui o antigo
    mp_notified.json. `reason`: "nearby" (geo, dentro do raio efetivo),
    "caretaker_or_family" (sempre notificados, sem filtro geo), "catchup"
    (logou/entrou no raio depois do broadcast original — ver
    catch_up_missing_pet_alerts_for_user)."""
    __tablename__ = "missing_pet_notifications"
    __table_args__ = (UniqueConstraint("missing_pet_id", "user_id", name="uq_mp_notification_pet_user"),)

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    user_id = Column(String(36), nullable=False, index=True)
    reason = Column(String(30), nullable=False)
    sent_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


# ── Vencimento do alerta ─────────────────────────────────────────────────────
# Decisão de produto (17/09/2026): um alerta ativo pra sempre satura a região
# com notificações de um pet que já pode ter sido encontrado há semanas sem o
# tutor ter voltado pra confirmar. 10 dias é o teto — não precisa de coluna
# nova no banco, calculado a partir de created_at (mesmo padrão do raio, que
# também é on-read). `expire_stale_missing_pet_alerts` (varredura diária, ver
# main.py) é quem de fato muda o status pra "expired"; o helper aqui também é
# usado on-read no POST de criação, pra não bloquear um tutor tentando
# reportar de novo só porque a varredura da noite ainda não passou.
_MISSING_PET_EXPIRY_DAYS = 10


def _missing_pet_expires_at(created_at: datetime | None) -> datetime | None:
    if not created_at:
        return None
    return created_at + timedelta(days=_MISSING_PET_EXPIRY_DAYS)


def _is_missing_pet_stale(p: "MissingPet") -> bool:
    expires_at = _missing_pet_expires_at(p.created_at)
    if not expires_at:
        return False
    now = datetime.now(timezone.utc)
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return now >= expires_at


# ── Pontos monitorados (raio que cresce com o tempo) ────────────────────────
# Decisão de produto (18/09/2026): além do ponto original (onde o pet
# sumiu), um avistamento plausível em REGIÃO DIFERENTE (fora do raio atual
# de qualquer ponto já monitorado) abre um segundo ponto — com o MESMO
# tamanho de raio que o ponto original já tinha naquele momento (não
# recomeça pequeno) — e os dois passam a crescer e notificar de forma
# independente. `grow_missing_pet_radii` (cron horário, ver main.py) é quem
# de fato faz os raios crescerem e dispara os pushes de "entrou no raio
# agora"; o ponto "original" é criado de forma lazy por essa mesma função
# na primeira vez que processa um alerta que ainda não tem nenhum ponto
# (todo alerta ativo antes desta feature cai nesse caso).
class MissingPetMonitorPoint(Base):
    __tablename__ = "missing_pet_monitor_points"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    current_radius_km = Column(Float, default=2.0)
    source = Column(String(20), default="original")  # "original" | "sighting"
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class MissingPetPhotoFingerprint(Base):
    __tablename__ = "missing_pet_photo_fingerprints"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    photo_url = Column(Text, nullable=False)
    dhash = Column(String(16), nullable=False, index=True)
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class FoundReportPhotoFingerprint(Base):
    __tablename__ = "found_report_photo_fingerprints"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    found_report_id = Column(String(36), nullable=False, index=True)
    missing_pet_id = Column(String(36), nullable=False, index=True)
    finder_contact = Column(String(200), nullable=True, index=True)
    dhash = Column(String(16), nullable=False, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


class MissingPetProofChallenge(Base):
    __tablename__ = "missing_pet_proof_challenges"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    phrase = Column(String(160), nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


class PetSighting(Base):
    __tablename__ = "pet_sightings"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    photo_urls = Column(Text, nullable=False)
    lat = Column(Float, nullable=True)
    lng = Column(Float, nullable=True)
    location_text = Column(String(500), nullable=True)
    situation = Column(String(30), nullable=False, default="visto_no_local")
    contact = Column(String(200), nullable=True)
    notes = Column(Text, nullable=True)
    matched_missing_pet_id = Column(String(36), nullable=True, index=True)
    compatibility_score = Column(Integer, nullable=True)
    compatibility_analysis = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


class MissingPetFollower(Base):
    __tablename__ = "missing_pet_followers"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    finder_user_id = Column(String(36), nullable=True, index=True)
    finder_contact = Column(String(200), nullable=True, index=True)
    source = Column(String(50), nullable=False, default="dismissed_report")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class PublicMissingPetSubmission(Base):
    __tablename__ = "public_missing_pet_submissions"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=True, index=True)
    ip_address = Column(String(80), nullable=False, index=True)
    user_agent = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


class MissingPetAbuseReport(Base):
    """Denúncia de um alerta de pet perdido — conteúdo impróprio, golpe, spam.
    Exigência da App Store 1.2 (conteúdo gerado por usuário). 2+ denúncias de
    IPs distintos derrubam o alerta (status='removed'), que some da lista
    pública e dos broadcasts imediatamente, pendente de revisão do time."""
    __tablename__ = "missing_pet_abuse_reports"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    missing_pet_id = Column(String(36), nullable=False, index=True)
    reason = Column(String(40), nullable=False)
    note = Column(Text, nullable=True)
    reporter_ip = Column(String(80), nullable=True, index=True)
    reporter_user_id = Column(String(36), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


# ── Schemas ──────────────────────────────────────────────────────────────────

class MissingPetCreate(BaseModel):
    pet_id: Optional[str] = None
    pet_name: str
    species: Optional[str] = None
    breed: Optional[str] = None
    characteristics: Optional[str] = None
    contact: str
    last_seen_location: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    radius_km: Optional[float] = 2.0
    missing_date: Optional[str] = None
    missing_time: Optional[str] = None
    photo_url: Optional[str] = None


ABUSE_REASONS = {
    "foto_impropria", "golpe_info_falsa", "spam", "nao_e_pet_perdido", "outro",
}


class AbuseReportCreate(BaseModel):
    reason: str
    note: Optional[str] = None


class FoundReportCreate(BaseModel):
    finder_contact: str
    finder_location: Optional[str] = None
    notes: Optional[str] = None
    finder_photos: List[str] = []
    finder_video: Optional[str] = None
    proof_challenge: Optional[str] = None
    proof_challenge_id: Optional[str] = None
    finder_user_id: Optional[str] = None
    pre_score: Optional[int] = None
    pre_analysis: Optional[str] = None
    # Vídeo-prova só faz sentido pra quem alega ter o pet FISICAMENTE (achei
    # um pet e estou com ele) — quem só avistou de longe, ou reportou pelo
    # mini-formulário do PetCard (que nunca oferece gravar vídeo), não tem
    # como cumprir essa exigência. Sem este campo (clientes antigos), cai em
    # False — nunca bloqueia quem nunca teve a opção de gravar.
    has_possession: Optional[bool] = None


class PhotoAnalysisBody(BaseModel):
    finder_photos: List[str] = []


class PhotoMatchBody(BaseModel):
    finder_photos: List[str] = []
    lat: Optional[float] = None
    lng: Optional[float] = None
    radius_km: Optional[float] = 30.0
    limit: Optional[int] = 20


class PetSightingCreate(BaseModel):
    finder_photos: List[str] = []
    lat: Optional[float] = None
    lng: Optional[float] = None
    cep: Optional[str] = None
    location_text: Optional[str] = None
    situation: str = "visto_no_local"
    contact: Optional[str] = None
    notes: Optional[str] = None


class PublicMissingPetCreate(BaseModel):
    pet_name: str
    species: Optional[str] = None
    breed: Optional[str] = None
    characteristics: Optional[str] = None
    reporter_contact: str
    last_seen_location: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    missing_date: Optional[str] = None
    missing_time: Optional[str] = None
    photo_base64: Optional[str] = None


class MissingPetUpdate(BaseModel):
    characteristics: Optional[str] = None
    contact: Optional[str] = None
    last_seen_location: Optional[str] = None
    missing_date: Optional[str] = None
    missing_time: Optional[str] = None
    radius_km: Optional[float] = None


# ── Helpers ──────────────────────────────────────────────────────────────────

def _mp_to_dict(p: MissingPet) -> dict:
    return {
        "id": p.id,
        "user_id": p.user_id,
        "pet_name": p.pet_name,
        "species": p.species,
        "breed": p.breed,
        "characteristics": p.characteristics,
        "contact": p.contact,
        "reporter_type": p.reporter_type,
        "public_slug": p.public_slug,
        "last_seen_location": p.last_seen_location,
        "lat": p.lat,
        "lng": p.lng,
        "missing_date": p.missing_date,
        "missing_time": p.missing_time,
        "photo_url": p.photo_url,
        "status": p.status,
        "current_radius_km": p.current_radius_km,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "found_at": p.found_at.isoformat() if p.found_at else None,
        "expires_at": (
            _missing_pet_expires_at(p.created_at).isoformat()
            if _missing_pet_expires_at(p.created_at) else None
        ),
    }


# Campos que só o dono (e quem ele autorizou) pode ver. `characteristics` é o
# "Características únicas — só você sabe" do formulário do Pet Sumido: o tutor
# pode escrever ali um detalhe secreto pra conferir se quem diz ter achado o
# pet está falando a verdade. Se vazasse (cartaz, página pública, banner de
# quem está no raio), golpista leria e "confirmaria" o detalhe. Decisão do
# dono (26/09/2026): privado de verdade — continua indo pra IA que compara
# fotos, nunca pra quem não é dono do alerta.
OWNER_ONLY_FIELDS = ("characteristics",)


def _strip_owner_only(data: dict) -> dict:
    for field in OWNER_ONLY_FIELDS:
        data.pop(field, None)
    return data


def _mp_to_public_dict(p: MissingPet) -> dict:
    # lat/lng exatos nunca saem daqui — nenhum consumidor (lista de alertas,
    # resultado de match-photo) usa coordenada crua, só `last_seen_location`
    # (que o frontend já redige a nível de rua) e `current_radius_km`.
    # Achado de auditoria App Store (11/09/2026): coordenada exata do último
    # local visto do tutor ficava pública, sem login, junto com foto e nome
    # do pet — risco de privacidade (Guideline 5.1.1) sem ganho funcional.
    data = _mp_to_dict(p)
    data.pop("contact", None)
    data.pop("user_id", None)
    data.pop("lat", None)
    data.pop("lng", None)
    return _strip_owner_only(data)


def _compatibility_level(score: int | None) -> str:
    if score is None:
        return "unknown"
    if score >= 90:
        return "strong_candidate"
    if score >= 75:
        return "review_candidate"
    if score >= 50:
        return "weak_candidate"
    return "unlikely"


def _compatibility_label(score: int | None) -> str:
    level = _compatibility_level(score)
    if level == "strong_candidate":
        return "Muito parecido - confirme com cuidado"
    if level == "review_candidate":
        return "Parecido - precisa confirmação"
    if level == "weak_candidate":
        return "Baixa confiança - verifique manualmente"
    if level == "unlikely":
        return "Pouca semelhança"
    return "Não foi possível avaliar bem"


def _compatibility_payload(score: int | None, analysis: str | None = None) -> dict:
    return {
        "confidence_level": _compatibility_level(score),
        "confidence_label": _compatibility_label(score),
        "requires_human_confirmation": True,
        "analysis": analysis or None,
    }


def _slugify(value: str) -> str:
    import unicodedata

    normalized = unicodedata.normalize("NFKD", value or "")
    ascii_value = normalized.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", ascii_value).strip("-").lower()
    return slug[:80] or "pet-perdido"


def _unique_missing_pet_slug(db: Session, pet_name: str, location: str | None = None) -> str:
    base_parts = [pet_name or "pet"]
    public_region = _public_region(location)
    if public_region:
        base_parts.append(public_region.split(",", 1)[0])
    base = _slugify("-".join(base_parts))
    slug = base
    for _ in range(20):
        exists = db.query(MissingPet.id).filter(MissingPet.public_slug == slug).first()
        if not exists:
            return slug
        slug = f"{base}-{secrets.token_hex(3)}"
    return f"{base}-{secrets.token_hex(5)}"


def _public_region(location: str | None) -> str | None:
    if not location:
        return None
    parts = [p.strip() for p in location.split(",") if p.strip()]
    if len(parts) >= 3:
        return ", ".join(parts[-2:])
    if len(parts) == 2:
        return ", ".join(parts)
    value = parts[0] if parts else location.strip()
    if len(value) > 80:
        return value[:80].rsplit(" ", 1)[0]
    return value or None


def _public_missing_pet_dict(p: MissingPet) -> dict:
    return {
        "id": p.id,
        "slug": p.public_slug,
        "pet_name": p.pet_name,
        "species": p.species,
        "breed": p.breed,
        "region": _public_region(p.last_seen_location),
        "missing_date": p.missing_date,
        "missing_time": p.missing_time,
        "photo_url": p.photo_url,
        "status": p.status,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "found_at": p.found_at.isoformat() if p.found_at else None,
    }


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",", 1)[0].strip()[:80]
    return (request.client.host if request.client else "unknown")[:80]


def _enforce_public_report_rate_limit(db: Session, request: Request) -> str:
    ip = _client_ip(request)
    since = datetime.now(timezone.utc) - timedelta(hours=1)
    recent = (
        db.query(PublicMissingPetSubmission)
        .filter(PublicMissingPetSubmission.ip_address == ip, PublicMissingPetSubmission.created_at >= since)
        .count()
    )
    if recent >= 5:
        raise HTTPException(status_code=429, detail="Muitos envios deste endereço. Tente novamente mais tarde.")
    return ip


def _accessible_pet_ids(db: Session, user_id: str) -> list[str]:
    return [str(p.id) for p in accessible_pets_query(db, user_id).all()]


def _can_access_missing_pet(db: Session, user_id: str, mp: MissingPet) -> bool:
    if mp.user_id and str(mp.user_id) == str(user_id):
        return True
    if not mp.pet_id:
        return False
    try:
        get_accessible_pet_or_404(db, str(user_id), str(mp.pet_id))
        return True
    except HTTPException:
        return False


def _ensure_missing_pet_access(db: Session, user_id: str, mp: MissingPet | None) -> MissingPet:
    if not mp:
        raise HTTPException(status_code=404, detail="Alerta não encontrado")
    if not _can_access_missing_pet(db, str(user_id), mp):
        raise HTTPException(status_code=403, detail="Sem permissão")
    return mp


def _family_missing_pets_query(db: Session, user_id: str, status: str | None = None):
    pet_ids = _accessible_pet_ids(db, user_id)
    q = db.query(MissingPet)
    if status:
        q = q.filter(MissingPet.status == status)
    if pet_ids:
        q = q.filter((MissingPet.user_id == str(user_id)) | (MissingPet.pet_id.in_(pet_ids)))
    else:
        q = q.filter(MissingPet.user_id == str(user_id))
    return q


_PUSH_FANOUT_WORKERS = 8


def _parallel_push(user_ids, payload: dict, subs_by_user: dict | None = None) -> list:
    """push_to_user() pra vários usuários ao mesmo tempo. Devolve
    [(user_id, dispositivos_ok)]. Erro de um usuário nunca derruba o lote.
    O pool de conexões do SQLAlchemy (20+40) comporta os 8 workers."""
    user_ids = list(user_ids)
    if not user_ids:
        return []

    def _one(uid):
        try:
            return uid, push_to_user(uid, payload, subs_by_user)
        except Exception as exc:
            logger.warning(f"push to {str(uid)[:8]} failed: {exc}")
            return uid, 0

    if len(user_ids) == 1:
        return [_one(user_ids[0])]
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=min(_PUSH_FANOUT_WORKERS, len(user_ids))) as pool:
        return list(pool.map(_one, user_ids))


def _broadcast_missing_pet(
    mp: MissingPet,
    *,
    center: tuple[float, float] | None = None,
    radius_km: float | None = None,
    origin: str = "initial",
) -> int:
    """
    Push para usuários com subscrição ativa.
    - Nunca envia para o dono.
    - origin="initial": alerta do desaparecimento, centrado no ponto do tutor
      (mp.lat/lng), exclui quem já recebeu.
    - origin="sighting": NOVO ponto de interesse — um avistamento plausível
      longe do ponto original. Centrado em `center`, raio `radius_km`, e
      NÃO exclui quem já recebeu (a graça é re-alertar a região nova).
      Nunca altera mp.lat/lng. Usa a MESMA tag do alerta (substitui a
      notificação em vez de empilhar uma segunda).
    - origin="rebroadcast": nudge "ainda desaparecido" nas primeiras horas —
      mesma mensagem, mas renotify=False (não vibra/re-alerta de novo; se o
      usuário já tem a notificação na tela, ela só é atualizada em silêncio).
    - Geo filter por usuário: qualquer aparelho no raio notifica o usuário.
    """
    quiet = origin == "rebroadcast"
    try:
        subs_by_user = _load_subscriptions_by_user()
        native_user_ids = _load_active_native_user_ids()
        # União: Web Push (navegador/PWA) + token nativo (app da loja).
        # push_to_user() decide o canal por usuário — nativo tem prioridade
        # quando existe, senão cai pro Web Push. Sem isso, usuários só-nativos
        # (o app publicado, que nunca registra Web Push) nunca entravam aqui.
        candidate_user_ids = set(subs_by_user.keys()) | native_user_ids

        # Localização do perfil (users.lat/lng) para quem tem subscription/
        # token mas o aparelho não mandou coordenadas (tokens nativos nunca
        # mandam) — uma query só pro batch todo.
        profile_locations: dict = {}
        if candidate_user_ids:
            _pl_db = SessionLocal()
            try:
                for _u in (
                    _pl_db.query(User)
                    .filter(User.id.in_(list(candidate_user_ids)),
                            User.lat.isnot(None), User.lng.isnot(None))
                    .all()
                ):
                    profile_locations[str(_u.id)] = (_u.lat, _u.lng)
            finally:
                _pl_db.close()

        c_lat, c_lng = center if center is not None else (mp.lat, mp.lng)
        radius = radius_km if radius_km is not None else _effective_radius_km(mp)
        has_location = c_lat is not None and c_lng is not None
        _notif_db = SessionLocal()
        if origin == "sighting":
            excluded = {str(mp.user_id)} if mp.user_id else set()
        else:
            excluded = _get_excluded_user_ids(_notif_db, mp.id, mp.user_id)

        print(
            f"[broadcast] pet={mp.id} origin={origin} owner={mp.user_id or 'public'} raio={radius}km "
            f"has_location={has_location} users={len(candidate_user_ids)} "
            f"web_devices={sum(len(d) for d in subs_by_user.values())} "
            f"native_users={len(native_user_ids)} excluded={len(excluded)}",
            flush=True,
        )

        if origin == "sighting":
            payload = {
                "title": f"🔎 Avistamento de {mp.pet_name} perto de você",
                "body": "Alguém viu um pet parecido nesta região. Toque para ajudar na busca.",
                # MESMA tag do alerta: substitui a notificação em vez de somar uma segunda.
                "tag": f"missing-pet-{mp.id}",
                "renotify": True,
                "requireInteraction": True,
                "vibrate": [300, 150, 300, 150, 300],
                "icon": "/icons/icon-192x192.png",
                "badge": "/icons/icon-72x72.png",
                "data": {"url": f"/achei-um-pet?id={mp.id}"},
            }
        else:
            location_part = f"Visto em: {mp.last_seen_location}. " if mp.last_seen_location else ""
            payload = {
                "title": f"🚨 {mp.pet_name} pode estar na sua região!",
                "body": f"{location_part}Desaparecido desde {_missing_date_br(mp.missing_date) or 'hoje'} às {mp.missing_time or '??:??'}. Toque para ajudar.",
                "tag": f"missing-pet-{mp.id}",
                "renotify": not quiet,
                "requireInteraction": True,
                "vibrate": None if quiet else [300, 150, 300, 150, 300],
                "icon": "/icons/icon-192x192.png",
                "badge": "/icons/icon-72x72.png",
                "data": {"url": f"/achei-um-pet?id={mp.id}"},
            }

        newly_notified: list = []
        sent = 0                    # USUÁRIOS notificados (>= 1 dispositivo/canal cada)
        devices_sent = 0
        skipped = 0

        # Achado 08/10/2026: um alerta real em Pitanga/PR notificou 14
        # usuários marcados "nearby" que, na verdade, não tinham localização
        # nenhuma (nem aparelho, nem perfil) — eram só os últimos cadastros
        # sem coordenada, de qualquer lugar do Brasil. Raio só vale alguma
        # coisa se todo lado da conta puder ser calculado: sem localização
        # do ALERTA não tem centro pra medir distância (nenhum push geo —
        # cartaz/link continuam existindo pra compartilhamento manual); sem
        # localização do RECEPTOR não dá pra confirmar que ele está dentro
        # do raio, então ele também não entra. Nenhum dos dois lados cai
        # num lote "melhor do que nada" às cegas.
        targets: list = []          # usuários selecionados (envio em paralelo depois)
        if has_location:
            for user_id in candidate_user_ids:
                if user_id in excluded or (mp.user_id and user_id == str(mp.user_id)):
                    continue

                devices = subs_by_user.get(user_id, [])
                # Geo filter — decisão POR USUÁRIO: se qualquer aparelho dele
                # está no raio, notifica todos os canais dele.
                coords = [
                    (d["lat"], d["lng"])
                    for d in devices
                    if d.get("lat") is not None and d.get("lng") is not None
                ]
                if not coords:
                    # Sem coords no aparelho (ou token nativo, que nunca
                    # manda) — tenta a localização do perfil (GPS
                    # compartilhado ou centro da cidade).
                    u_loc = profile_locations.get(str(user_id))
                    if u_loc:
                        coords = [u_loc]
                if not coords:
                    skipped += 1
                    continue

                nearest = min(_haversine_km(c_lat, c_lng, la, ln) for la, ln in coords)
                if nearest > radius:
                    print(f"[broadcast]   skip {user_id[:8]} dist={nearest:.1f}km > {radius}km", flush=True)
                    skipped += 1
                    continue

                targets.append(user_id)
        else:
            print(f"[broadcast]   sem localização do alerta — nenhum push geolocalizado (pet={mp.id})", flush=True)

        # Envio em PARALELO. Antes era um push por vez: cada um é uma ida e
        # volta de rede (FCM/APNs/Web Push) — com N usuários no raio o último
        # só recebia depois de N × latência ("demora vários segundos").
        # push_to_user() decide o canal (nativo/APNs quando existe, senão Web
        # Push) e já desativa subscriptions/tokens inválidos.
        nearby_notified: list = []
        caretaker_notified: list = []
        for user_id, ok_count in _parallel_push(targets, payload, subs_by_user):
            print(f"[broadcast]   user={user_id[:8]} devices_ok={ok_count}", flush=True)
            if ok_count > 0:
                sent += 1
                devices_sent += ok_count
                newly_notified.append(user_id)
                nearby_notified.append(user_id)

        # Notifica cuidadores e familiares do pet sempre (sem filtro de geo).
        # No re-alerta por avistamento (origin="sighting") isso é feito à parte
        # em _create_found_report_from_sighting — não repetir aqui.
        caretaker_sent = 0
        if mp.pet_id and origin != "sighting":
            try:
                from ..pets.caretaker_models import PetCaretaker
                from ..pets.models import Pet
                from sqlalchemy.orm import Session as _Session
                with SessionLocal() as _db:
                    family_user_ids: set[str] = set()
                    pet = _db.query(Pet).filter(Pet.id == mp.pet_id).first()
                    if pet:
                        family_members = (
                            _db.query(FamilyMember)
                            .join(FamilyGroup, FamilyGroup.id == FamilyMember.group_id)
                            .filter(FamilyGroup.owner_id == str(pet.user_id))
                            .all()
                        )
                        family_user_ids.update(str(m.user_id) for m in family_members)
                    caretakers = _db.query(PetCaretaker).filter(PetCaretaker.pet_id == mp.pet_id).all()
                    target_user_ids = {str(c.user_id) for c in caretakers} | family_user_ids
                    for c_id in target_user_ids:
                        if c_id in excluded or (mp.user_id and c_id == str(mp.user_id)) or c_id in newly_notified:
                            continue
                        ok_count = push_to_user(c_id, payload, subs_by_user)
                        if ok_count > 0:
                            caretaker_sent += 1
                            newly_notified.append(c_id)
                            caretaker_notified.append(c_id)
            except Exception as ce:
                print(f"[broadcast] caretaker push error: {ce}", flush=True)

        try:
            if nearby_notified:
                _mark_notified(_notif_db, mp.id, nearby_notified, reason="nearby")
            if caretaker_notified:
                _mark_notified(_notif_db, mp.id, caretaker_notified, reason="caretaker_or_family")
        finally:
            _notif_db.close()

        print(
            f"[broadcast] DONE: {sent} usuários ({devices_sent} dispositivos) + {caretaker_sent} cuidadores, "
            f"{skipped} fora do raio (pet={mp.id})",
            flush=True,
        )
        return sent + caretaker_sent
    except Exception as e:
        print(f"[broadcast] ERRO: {e}", flush=True)
        logger.error(f"_broadcast_missing_pet error: {e}")
    return 0


def _photo_url_is_approved(db: Session, photo_url: str) -> bool:
    """`photo_url` só é aceito como referência de alerta quando corresponde
    a uma foto que passou pela moderação de verdade e foi aprovada — nunca
    uma string qualquer que o cliente decidiu mandar (ver create_missing_pet)."""
    from ..moderation.classifier import APPROVED
    from ..moderation.models import PhotoModerationDecision

    key = (photo_url or "").lstrip("/")
    if key.startswith("uploads/"):
        key = key[len("uploads/"):]
    if not key:
        return False
    return (
        db.query(PhotoModerationDecision)
        .filter(PhotoModerationDecision.final_public_key == key, PhotoModerationDecision.status == APPROVED)
        .first()
        is not None
    )


def _save_sighting_photo(photo_b64: str) -> str:
    photo_bytes, mime = _decode_finder_photo(photo_b64)
    ext = "jpg"
    if mime == "image/png":
        ext = "png"
    elif mime == "image/webp":
        ext = "webp"
    elif mime == "image/gif":
        ext = "gif"
    upload_dir = os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "pet_sightings")
    os.makedirs(upload_dir, exist_ok=True)
    filename = f"{uuid.uuid4().hex}.{ext}"
    path = os.path.join(upload_dir, filename)
    with open(path, "wb") as fh:
        fh.write(photo_bytes)
    return f"/uploads/pet_sightings/{filename}"


def _save_missing_pet_photo_from_base64(photo_b64: str) -> str:
    photo_bytes, mime = _decode_finder_photo(photo_b64)
    ext = "jpg"
    if mime == "image/png":
        ext = "png"
    elif mime == "image/webp":
        ext = "webp"
    upload_dir = os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "pets")
    os.makedirs(upload_dir, exist_ok=True)
    filename = f"{uuid.uuid4().hex}.{ext}"
    path = os.path.join(upload_dir, filename)
    with open(path, "wb") as fh:
        fh.write(photo_bytes)
    return f"pets/{filename}"


def _nearby_active_missing_pets(
    db: Session,
    lat: float | None,
    lng: float | None,
    radius_km: float = 30.0,
    days: int = 30,
    limit: int = 80,
    require_photo: bool = True,
) -> list[MissingPet]:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    q = (
        db.query(MissingPet)
        .filter(MissingPet.status == "active")
        .filter(MissingPet.created_at >= since)
    )
    if require_photo:
        q = q.filter(MissingPet.photo_url.isnot(None))
    if lat is None or lng is None:
        return q.order_by(MissingPet.created_at.desc()).limit(min(limit, 40)).all()

    radius_km = max(3.0, min(float(radius_km or 30.0), 100.0))
    lat_delta = radius_km / 111.0
    lng_base = 111.0 * max(math.cos(math.radians(lat)), 0.1)
    lng_delta = radius_km / lng_base
    candidates = (
        q.filter(MissingPet.lat.isnot(None), MissingPet.lng.isnot(None))
        .filter(MissingPet.lat >= lat - lat_delta, MissingPet.lat <= lat + lat_delta)
        .filter(MissingPet.lng >= lng - lng_delta, MissingPet.lng <= lng + lng_delta)
        .order_by(MissingPet.created_at.desc())
        .limit(500)
        .all()
    )
    candidates = [
        p for p in candidates
        if p.lat is not None and p.lng is not None and _haversine_km(lat, lng, p.lat, p.lng) <= radius_km
    ]
    return sorted(candidates, key=lambda p: _haversine_km(lat, lng, p.lat, p.lng))[:limit]


def _user_within_any_point(db: Session, mp: "MissingPet", lat: float, lng: float) -> bool:
    """True se (lat,lng) está dentro do raio efetivo do ponto original do
    alerta ou de qualquer ponto extra aberto por avistamento."""
    if mp.lat is not None and mp.lng is not None:
        if _haversine_km(lat, lng, mp.lat, mp.lng) <= _effective_radius_km(mp):
            return True
    points = (
        db.query(MissingPetMonitorPoint)
        .filter(MissingPetMonitorPoint.missing_pet_id == mp.id, MissingPetMonitorPoint.source != "original")
        .all()
    )
    for pt in points:
        if pt.lat is None or pt.lng is None:
            continue
        if _haversine_km(lat, lng, pt.lat, pt.lng) <= _point_effective_radius_km(pt, mp.species):
            return True
    # sem localização nenhuma no alerta: mantém o comportamento antigo (não filtra)
    return (mp.lat is None or mp.lng is None) and not points


def _active_ids_with_monitor_point_near(db: Session, lat: float, lng: float, days: int = 30) -> set:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    d_lat = 30.0 / 111.0
    d_lng = 30.0 / (111.0 * max(math.cos(math.radians(lat)), 0.1))
    rows = (
        db.query(MissingPetMonitorPoint.missing_pet_id)
        .join(MissingPet, MissingPet.id == MissingPetMonitorPoint.missing_pet_id)
        .filter(
            MissingPet.status == "active",
            MissingPet.created_at >= since,
            MissingPetMonitorPoint.source != "original",
            MissingPetMonitorPoint.lat >= lat - d_lat, MissingPetMonitorPoint.lat <= lat + d_lat,
            MissingPetMonitorPoint.lng >= lng - d_lng, MissingPetMonitorPoint.lng <= lng + d_lng,
        )
        .distinct()
        .all()
    )
    return {r[0] for r in rows}


def _user_location(db: Session, user_id: str):
    """Localização conhecida do usuário, na ordem de confiança:
    1. users.lat/lng (compartilhada no perfil = GPS, ou centro da cidade)
    2. a push subscription ativa mais recente com lat/lng (legado)
    """
    u = db.query(User).filter(User.id == str(user_id)).first()
    if u is not None and u.lat is not None and u.lng is not None:
        return (u.lat, u.lng)
    row = (
        db.query(PushSubscription)
        .filter(
            PushSubscription.user_id == str(user_id),
            PushSubscription.disabled_at.is_(None),
            PushSubscription.lat.isnot(None),
            PushSubscription.lng.isnot(None),
        )
        .order_by(PushSubscription.last_seen_at.desc())
        .first()
    )
    return (row.lat, row.lng) if row else (None, None)


def catch_up_missing_pet_alerts_for_user(user_id: str, lat=None, lng=None, db: Session | None = None) -> int:
    """Alerta atrasado para quem não estava logado/no raio quando o push saiu.

    O push comunitário só chega a quem, NO INSTANTE do broadcast, estava logado
    e com subscription ativa no raio. Um vizinho que só abre o app depois nunca
    era avisado. Chamado (a) async no /subscribe e (b) inline no /my-alerts
    (que a home consulta a cada 60s).

    Para cada alerta ativo no raio efetivo que o usuário ainda não recebeu:
    marca como notificado SEMPRE (assim o banner vermelho aparece mesmo se o
    push falhar) e tenta enviar o push (best-effort).
    """
    own_db = db is None
    db = db or SessionLocal()
    try:
        if lat is None or lng is None:
            lat, lng = _user_location(db, user_id)
        if lat is None or lng is None:
            return 0

        pets = _nearby_active_missing_pets(
            db, lat, lng, radius_km=30, days=30, limit=25, require_photo=False,
        )
        # Alertas cujo ponto ORIGINAL está longe mas que ganharam um ponto
        # extra (avistamento) perto deste usuário também entram.
        extra_ids = _active_ids_with_monitor_point_near(db, lat, lng, days=30) - {p.id for p in pets}
        if extra_ids:
            pets = pets + db.query(MissingPet).filter(MissingPet.id.in_(extra_ids)).all()
        if not pets:
            return 0

        already_notified_pet_ids = {
            r[0] for r in db.query(MissingPetNotification.missing_pet_id).filter(
                MissingPetNotification.user_id == str(user_id),
                MissingPetNotification.missing_pet_id.in_([p.id for p in pets]),
            ).all()
        }
        newly: list[str] = []
        for mp in pets:
            if mp.user_id and str(mp.user_id) == str(user_id):
                continue
            if mp.id in already_notified_pet_ids:
                continue
            # raio EFETIVO do alerta (cresce com o tempo), não os 30 km da busca;
            # vale o ponto original OU qualquer ponto de avistamento.
            if not _user_within_any_point(db, mp, lat, lng):
                continue

            location_part = f"Visto em: {mp.last_seen_location}. " if mp.last_seen_location else ""
            payload = {
                "title": f"🚨 {mp.pet_name} pode estar na sua região!",
                "body": f"{location_part}Desaparecido desde {_missing_date_br(mp.missing_date) or 'hoje'}. Toque para ajudar.",
                "tag": f"missing-pet-{mp.id}",
                "requireInteraction": True,
                "icon": "/icons/icon-192x192.png",
                "badge": "/icons/icon-72x72.png",
                "data": {"url": f"/achei-um-pet?id={mp.id}"},
            }
            try:
                push_to_user(user_id, payload)  # best-effort — nativo ou Web Push
            except Exception:
                pass
            newly.append(mp.id)  # marca SEMPRE — o banner é o canal garantido

        for mp_id in newly:
            _mark_notified(db, mp_id, [str(user_id)], reason="catchup")
        if newly:
            print(f"[catch-up] user={str(user_id)[:8]} +{len(newly)} alerta(s) atrasado(s)", flush=True)
        return len(newly)
    except Exception as exc:
        logger.warning("catch_up_missing_pet_alerts_for_user erro: %s", exc)
        return 0
    finally:
        if own_db:
            db.close()


def catch_up_missing_pet_alerts_async(user_id: str, lat, lng) -> None:
    """Roda o catch-up fora do request para não atrasar o /subscribe."""
    threading.Thread(
        target=catch_up_missing_pet_alerts_for_user,
        args=(str(user_id), lat, lng),
        daemon=True,
    ).start()


def _create_found_report_from_sighting(
    db: Session,
    mp: MissingPet,
    sighting: PetSighting,
    score: int,
    analysis: str,
) -> FoundReport:
    contact = (sighting.contact or "Avistamento público").strip()
    existing = (
        db.query(FoundReport)
        # Avistamentos públicos sem contato usam todos o mesmo texto sintético
        # ("Avistamento público"). Deduplicar por contato fazia só o primeiro
        # relato compatível gerar push; os seguintes retornavam aqui antes de
        # avisar o tutor. O identificador estável deste relato é a própria
        # lista de fotos salva para este sighting.
        .filter(FoundReport.missing_pet_id == mp.id, FoundReport.finder_photos == sighting.photo_urls)
        .first()
    )
    if existing:
        return existing

    report = FoundReport(
        id=str(uuid.uuid4()),
        missing_pet_id=mp.id,
        finder_contact=contact,
        finder_location=sighting.location_text,
        notes=sighting.notes or f"Avistamento público: {sighting.situation}",
        finder_photos=sighting.photo_urls,
        compatibility_score=score,
        compatibility_analysis=analysis,
        created_at=datetime.now(timezone.utc),
    )
    db.add(report)
    sighting.matched_missing_pet_id = mp.id
    sighting.compatibility_score = score
    sighting.compatibility_analysis = analysis
    db.commit()

    distance_km = None
    if all(v is not None for v in (mp.lat, mp.lng, sighting.lat, sighting.lng)):
        distance_km = _haversine_km(mp.lat, mp.lng, sighting.lat, sighting.lng)
    minutes_ago = None
    if sighting.created_at:
        try:
            created = sighting.created_at
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            minutes_ago = max(0, int((datetime.now(timezone.utc) - created).total_seconds() // 60))
        except Exception:
            minutes_ago = None

    recipient_ids = _case_participant_user_ids(
        db, mp, include_finders=False, include_followers=False,
    )
    if recipient_ids:
        threading.Thread(
            target=_push_found_report_recipients,
            args=(recipient_ids, mp.pet_name, mp.id),
            kwargs={"score": score, "minutes_ago": minutes_ago, "distance_km": distance_km},
            daemon=True,
        ).start()

    # NOVO PONTO DE INTERESSE — avistamento forte, com coordenadas, fora do
    # raio atual de qualquer ponto já monitorado: abre um ponto extra ali
    # (mesmo raio que o ponto mais largo já tinha) e re-alerta a comunidade
    # perto do AVISTAMENTO. Nunca altera mp.lat/lng (o ponto do tutor segue
    # sendo "visto pela última vez pelo tutor"). _maybe_open_sighting_
    # monitor_point já faz a checagem de "é região nova?" e o gate de
    # ~6h (_should_sighting_broadcast) por dentro — daqui só decide se o
    # avistamento é forte o bastante (score) pra justificar abrir um ponto.
    if score >= 75 and sighting.lat is not None and sighting.lng is not None:
        try:
            _maybe_open_sighting_monitor_point(db, mp, sighting)
        except Exception as exc:
            logger.error(f"Abertura de ponto monitorado por avistamento falhou pra {mp.id}: {exc}")

    return report


def _match_sighting_against_missing_pets(
    db: Session,
    sighting: PetSighting,
    threshold: int = 75,
) -> dict:
    photos = json.loads(sighting.photo_urls) if sighting.photo_urls else []
    if not photos:
        return {"matched": False, "analyzed": 0}

    candidates = _nearby_active_missing_pets(db, sighting.lat, sighting.lng)
    finder_photo_bytes = []
    for photo_url in photos[:2]:
        try:
            finder_photo_bytes.append(_load_reference_photo(photo_url))
        except Exception as exc:
            logger.warning(f"Sighting photo load failed ({photo_url}): {exc}")
    candidates, visual_distances = _rank_candidates_by_visual_fingerprint(db, candidates, finder_photo_bytes)

    best: tuple[MissingPet, int, str] | None = None
    analyzed = 0
    for mp in candidates[:40]:
        if not mp.photo_url:
            continue
        analyzed += 1
        score, analysis = _analyze_photo_compatibility(mp.photo_url, photos, mp.characteristics)
        if score >= threshold and (best is None or score > best[1]):
            best = (mp, score, analysis)
        elif score >= 50 and visual_distances.get(mp.id, 999) <= 12 and (best is None or score > best[1]):
            best = (mp, score, analysis)

    if not best:
        return {"matched": False, "analyzed": analyzed}

    mp, score, analysis = best
    report = _create_found_report_from_sighting(db, mp, sighting, score, analysis)
    return {"matched": True, "analyzed": analyzed, "missing_pet_id": mp.id, "report_id": report.id}


def _retro_match_recent_sightings_for_missing_pet(db: Session, mp: MissingPet) -> int:
    if not mp.photo_url:
        return 0
    since = datetime.now(timezone.utc) - timedelta(days=30)
    q = (
        db.query(PetSighting)
        .filter(PetSighting.created_at >= since, PetSighting.matched_missing_pet_id.is_(None))
        .order_by(PetSighting.created_at.desc())
        .limit(200)
    )
    sightings = q.all()
    matched = 0
    for sighting in sightings:
        if mp.lat is not None and mp.lng is not None and sighting.lat is not None and sighting.lng is not None:
            if _haversine_km(mp.lat, mp.lng, sighting.lat, sighting.lng) > 30:
                continue
        photos = json.loads(sighting.photo_urls) if sighting.photo_urls else []
        if not photos:
            continue
        score, analysis = _analyze_photo_compatibility(mp.photo_url, photos, mp.characteristics)
        if score >= 75:
            _create_found_report_from_sighting(db, mp, sighting, score, analysis)
            matched += 1
    return matched


def expire_stale_missing_pet_alerts() -> int:
    """Varredura diária (ver main.py, scheduler de startup): qualquer alerta
    'active' passado dos 10 dias (_MISSING_PET_EXPIRY_DAYS) vira 'expired' —
    some da lista pública, do "perto de você" e do broadcast de push, do
    mesmo jeito que um alerta 'removed' some hoje. Avisa o tutor (se tiver
    conta/user_id) que pode gerar um novo alerta se o pet ainda não voltou.
    Roda fora de qualquer request (chamada pelo APScheduler), sessão própria
    igual aos outros jobs deste módulo (_broadcast_missing_pet_async etc)."""
    db = SessionLocal()
    expired_count = 0
    try:
        cutoff = datetime.now(timezone.utc) - timedelta(days=_MISSING_PET_EXPIRY_DAYS)
        stale = (
            db.query(MissingPet)
            .filter(MissingPet.status == "active", MissingPet.created_at <= cutoff)
            .all()
        )
        for mp in stale:
            mp.status = "expired"
            expired_count += 1
            if mp.user_id:
                try:
                    push_to_user(mp.user_id, {
                        "title": "⏳ Alerta de Pet Sumido venceu",
                        "body": f"O alerta de {mp.pet_name} venceu após {_MISSING_PET_EXPIRY_DAYS} dias. "
                                "Se ainda não encontrou, gere um novo alerta pra continuar avisando a região.",
                        "tag": f"missing-pet-expired-{mp.id}",
                        "icon": "/icons/icon-192x192.png",
                        "data": {"url": "/home"},
                    })
                except Exception as exc:
                    logger.error(f"Push de vencimento falhou pra alerta {mp.id}: {exc}")
        if stale:
            db.commit()
    except Exception as exc:
        logger.error(f"expire_stale_missing_pet_alerts falhou: {exc}")
    finally:
        db.close()
    return expired_count


def _ensure_original_monitor_point(db: Session, mp: "MissingPet") -> "MissingPetMonitorPoint | None":
    """Cria (uma vez, se ainda não existir) o ponto monitorado ORIGINAL de
    um alerta — todo alerta ativo criado antes desta feature (18/09/2026)
    ainda não tem nenhuma linha na tabela nova; recebe a dela aqui, na
    primeira vez que alguma função precisar iterar os pontos dele."""
    if mp.lat is None or mp.lng is None:
        return None
    existing = (
        db.query(MissingPetMonitorPoint)
        .filter(MissingPetMonitorPoint.missing_pet_id == mp.id, MissingPetMonitorPoint.source == "original")
        .first()
    )
    if existing:
        return existing
    point = MissingPetMonitorPoint(
        id=str(uuid.uuid4()),
        missing_pet_id=mp.id,
        lat=mp.lat,
        lng=mp.lng,
        current_radius_km=mp.current_radius_km or 2.0,
        source="original",
        created_at=_missing_since(mp) or mp.created_at or datetime.now(timezone.utc),
    )
    db.add(point)
    db.commit()
    return point


def _maybe_open_sighting_monitor_point(db: Session, mp: "MissingPet", sighting: "PetSighting") -> None:
    """Avistamento com foto compatível, numa coordenada FORA do raio atual
    de qualquer ponto já monitorado, abre um ponto extra ali — com o MESMO
    raio que o ponto mais largo já tinha nesse momento (pedido do tutor:
    "um novo raio do mesmo tamanho do primeiro", não recomeça em 2km) — e
    dispara o broadcast pra essa região na hora. origin="sighting" não
    filtra quem já foi notificado em OUTRO ponto: é uma região que nunca
    ouviu falar do alerta, a graça é justamente alcançá-la."""
    if sighting.lat is None or sighting.lng is None:
        return
    if not _should_sighting_broadcast(mp):
        return

    original = _ensure_original_monitor_point(db, mp)
    points = db.query(MissingPetMonitorPoint).filter(MissingPetMonitorPoint.missing_pet_id == mp.id).all()
    if not points and original:
        points = [original]
    if not points:
        return

    widest_radius = 2.0
    for point in points:
        radius = _point_effective_radius_km(point, mp.species)
        widest_radius = max(widest_radius, radius)
        if _haversine_km(point.lat, point.lng, sighting.lat, sighting.lng) <= radius:
            return  # já coberto por um ponto existente — não é região nova

    new_point = MissingPetMonitorPoint(
        id=str(uuid.uuid4()),
        missing_pet_id=mp.id,
        lat=sighting.lat,
        lng=sighting.lng,
        current_radius_km=widest_radius,
        source="sighting",
        created_at=datetime.now(timezone.utc),
    )
    db.add(new_point)
    db.commit()
    _mark_sighting_broadcast(db, mp)

    # Broadcast em thread própria (mesmo padrão de _broadcast_missing_pet_async
    # nos outros pontos de chamada deste módulo) — não trava a resposta HTTP
    # do registro de avistamento esperando N web-pushes, e recarrega o
    # MissingPet numa sessão nova dentro da thread (o `mp` daqui pode ficar
    # "desconectado" quando a sessão do request fechar).
    threading.Thread(
        target=_broadcast_missing_pet_async,
        args=(mp.id,),
        kwargs={"center": (sighting.lat, sighting.lng), "radius_km": widest_radius, "origin": "sighting"},
        daemon=True,
    ).start()


def grow_missing_pet_radii() -> int:
    """Job horário (ver main.py, scheduler de startup): cresce o raio de
    cada ponto monitorado de todo alerta 'active' — o original (onde o pet
    sumiu) e qualquer ponto extra aberto por avistamento em região
    diferente — e, quando um raio cresce de verdade, notifica só quem
    passou a estar dentro dele agora. A exclusão de quem já foi notificado
    é por mp.id (não por ponto), então ninguém que já recebeu o alerta
    recebe de novo, em nenhum dos pontos — só o total de pessoas com o
    alerta muda na tela. Avisa o tutor por push a cada vez que algum raio
    cresce, com esse total."""
    db = SessionLocal()
    grown_points = 0
    try:
        active_mps = db.query(MissingPet).filter(MissingPet.status == "active").all()
        for mp in active_mps:
            if mp.lat is None or mp.lng is None:
                continue
            original = _ensure_original_monitor_point(db, mp)
            points = db.query(MissingPetMonitorPoint).filter(MissingPetMonitorPoint.missing_pet_id == mp.id).all()
            if not points and original:
                points = [original]

            any_grew = False
            for point in points:
                new_radius = _point_effective_radius_km(point, mp.species)
                if new_radius > (point.current_radius_km or 0) + 0.01:
                    point.current_radius_km = new_radius
                    db.commit()
                    grown_points += 1
                    any_grew = True
                    try:
                        _broadcast_missing_pet(mp, center=(point.lat, point.lng), radius_km=new_radius, origin="initial")
                    except Exception as exc:
                        logger.error(f"Crescimento de raio (broadcast) falhou pet={mp.id} ponto={point.id}: {exc}")

            if any_grew and mp.user_id:
                try:
                    total_notified = db.query(func.count(MissingPetNotification.id)).filter(
                        MissingPetNotification.missing_pet_id == mp.id
                    ).scalar() or 0
                    push_to_user(mp.user_id, {
                        "title": f"📡 O raio de busca de {mp.pet_name} aumentou",
                        "body": f"{total_notified} pessoa{'s' if total_notified != 1 else ''} na região "
                                f"{'estão' if total_notified != 1 else 'está'} com o alerta agora.",
                        "tag": f"missing-pet-radius-{mp.id}",
                        "icon": "/icons/icon-192x192.png",
                        "data": {"url": "/home"},
                    })
                except Exception as exc:
                    logger.error(f"Push de crescimento de raio pro tutor falhou pet={mp.id}: {exc}")
    except Exception as exc:
        logger.error(f"grow_missing_pet_radii falhou: {exc}")
    finally:
        db.close()
    return grown_points


def _retro_match_recent_sightings_for_missing_pet_id(mp_id: str) -> None:
    db = SessionLocal()
    try:
        mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
        if mp:
            _retro_match_recent_sightings_for_missing_pet(db, mp)
    except Exception as exc:
        logger.error(f"Retroactive sighting match failed for {mp_id}: {exc}")
    finally:
        db.close()


def _broadcast_missing_pet_async(mp_id: str, **kwargs) -> None:
    """Roda _broadcast_missing_pet fora do request. O endpoint de criação NÃO
    espera N web-pushes — era o motivo de o cartaz demorar demais e, com o
    cliente re-tentando uma request lenta, de o alerta sair duas vezes.

    Recarrega o MissingPet numa sessão própria, aberta e fechada dentro
    desta mesma thread — nunca receber o objeto já carregado por outra
    sessão/thread, que pode ter sido fechada (db.close() no fim do
    request) antes desta thread rodar, e daria DetachedInstanceError ao
    ler qualquer atributo (engolido pelo try/except de _broadcast_missing_pet,
    silenciando o broadcast inteiro sem erro visível)."""
    db = SessionLocal()
    try:
        mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
        if mp:
            _broadcast_missing_pet(mp, **kwargs)
    except Exception as exc:
        logger.error(f"Async broadcast failed for {mp_id}: {exc}")
    finally:
        db.close()


def _mark_finder_following_nearby_alerts(db: Session, report: FoundReport, mp: MissingPet) -> int:
    targets = _nearby_active_missing_pets(db, mp.lat, mp.lng, radius_km=30, days=30, limit=80)
    if not targets:
        targets = [mp]
    created = 0
    for target in targets:
        exists = (
            db.query(MissingPetFollower)
            .filter(
                MissingPetFollower.missing_pet_id == target.id,
                MissingPetFollower.finder_user_id == report.finder_user_id,
                MissingPetFollower.finder_contact == report.finder_contact,
            )
            .first()
        )
        if exists:
            continue
        db.add(MissingPetFollower(
            id=str(uuid.uuid4()),
            missing_pet_id=target.id,
            finder_user_id=report.finder_user_id,
            finder_contact=report.finder_contact,
            source="dismissed_report",
            created_at=datetime.now(timezone.utc),
        ))
        created += 1
    db.commit()
    return created


# ── Endpoints ────────────────────────────────────────────────────────────────

@router.post("", status_code=201)
def create_missing_pet(
    body: MissingPetCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    user_id = str(current_user.id)
    owner_user_id = user_id
    pet_id = body.pet_id
    pet_name = body.pet_name
    species = body.species
    breed = body.breed
    photo_url = body.photo_url

    # Foto vinda pronta no corpo (fluxo normal: o app chama /upload-photo
    # ANTES, que já modera, e manda o resultado aqui) só é aceita se bater
    # com uma decisão realmente aprovada — sem isso, um POST direto na API
    # com uma string qualquer de photo_url contornaria a moderação
    # inteira. Checa ANTES de aplicar o fallback da foto do pet (essa,
    # lida direto do cadastro em vez de vinda no corpo da requisição, já é
    # confiável por definição — foi aprovada quando o pet ganhou a foto).
    if photo_url and not _photo_url_is_approved(db, photo_url):
        photo_url = None

    if pet_id:
        pet = get_accessible_pet_or_404(db, user_id, pet_id)
        owner_user_id = str(pet.user_id)
        pet_name = pet_name or pet.name
        species = species or pet.species
        breed = breed or pet.breed
        # bug pré-existente: `pet.photo_url` nunca existiu no modelo Pet
        # (o campo é `pet.photo`) — corrigido de passagem, este trecho já
        # estava sendo tocado pra guarda de moderação acima.
        photo_url = photo_url or pet.photo

    # Bloqueia se já existe alerta ativo para o mesmo pet — só pode reabrir após confirmar encontrado
    existing_q = db.query(MissingPet).filter(MissingPet.status == "active")
    if pet_id:
        existing_q = existing_q.filter(MissingPet.pet_id == pet_id)
    else:
        existing_q = existing_q.filter(MissingPet.user_id == user_id, MissingPet.pet_name == pet_name)

    existing_active = existing_q.first()
    if existing_active:
        # Um alerta "ativo" além dos 10 dias de vencimento não bloqueia um
        # novo — a varredura noturna (expire_stale_missing_pet_alerts) ainda
        # não passou por ele, mas o tutor tentando reportar de novo agora não
        # devia esperar até lá. Expira on-read e segue pro create normal.
        if _is_missing_pet_stale(existing_active):
            existing_active.status = "expired"
            db.commit()
        else:
            # Já existe alerta ativo pra este pet. Um segundo POST (toque
            # duplo, retry do cliente numa request lenta) NÃO cria um novo
            # alerta nem dispara um segundo broadcast — devolve o que já existe.
            return {"id": existing_active.id, "status": "already_active"}

    mp = MissingPet(
        id=str(uuid.uuid4()),
        user_id=owner_user_id,
        pet_id=pet_id,
        pet_name=pet_name,
        species=species,
        breed=breed,
        characteristics=body.characteristics,
        contact=body.contact,
        last_seen_location=body.last_seen_location,
        lat=body.lat,
        lng=body.lng,
        missing_date=body.missing_date,
        missing_time=body.missing_time,
        photo_url=photo_url,
        reporter_type="tutor_app",
        public_slug=_unique_missing_pet_slug(db, pet_name, body.last_seen_location),
        status="active",
        current_radius_km=body.radius_km or 2.0,
        created_at=datetime.now(timezone.utc),
    )
    db.add(mp)
    db.commit()
    db.refresh(mp)
    mp_id = mp.id

    # Tudo em background: a resposta volta na hora (cartaz rápido) e uma
    # request lenta re-tentada pelo cliente não dispara o alerta 2x.
    threading.Thread(target=_broadcast_missing_pet_async, args=(mp_id,), daemon=True).start()
    for delay in [3600, 7200]:
        threading.Thread(target=_delayed_rebroadcast, args=(mp_id, delay), daemon=True).start()
    threading.Thread(target=_retro_match_recent_sightings_for_missing_pet_id, args=(mp_id,), daemon=True).start()

    return {"id": mp_id, "status": "created"}


@router.post("/public-report", status_code=201)
async def create_public_missing_pet(
    body: PublicMissingPetCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    """Registro público de pet perdido por terceiro/instituição, sem login."""
    from ..moderation import ModerationRejected, PENDING_MESSAGE, REJECTED_MESSAGE, moderate_upload

    pet_name = (body.pet_name or "").strip()
    contact = (body.reporter_contact or "").strip()
    if not pet_name:
        raise HTTPException(status_code=400, detail="Informe o nome ou identificação do pet")
    if not contact:
        raise HTTPException(status_code=400, detail="Informe um contato para acompanhamento")

    ip = _enforce_public_report_rate_limit(db, request)
    photo_url = None
    photo_pending = False
    mp_id = str(uuid.uuid4())
    if body.photo_base64:
        try:
            decoded = _decode_finder_photo(body.photo_base64)
            quality = _assess_finder_photos_quality([decoded])
            if not quality.get("ok"):
                return {
                    "status": "rejected_photo_quality",
                    "photo_quality": quality,
                    "message": quality.get("message"),
                }
            raw_photo = decoded[0]
        except Exception:
            raise HTTPException(status_code=400, detail="Não foi possível ler a foto enviada")

        try:
            outcome = await moderate_upload(
                raw_photo,
                context="missing_pet_alert",
                db=db,
                entity_type="missing_pet",
                entity_id=mp_id,
                uploader_ip=ip,
            )
        except ModerationRejected as exc:
            raise HTTPException(status_code=422, detail=REJECTED_MESSAGE) from exc

        if outcome.status == "pending":
            photo_pending = True
        else:
            photo_url = outcome.public_url_path

    token = secrets.token_urlsafe(32)
    mp = MissingPet(
        id=mp_id,
        user_id=None,
        pet_id=None,
        pet_name=pet_name,
        species=body.species,
        breed=body.breed,
        characteristics=body.characteristics,
        contact=contact,
        reporter_type="public",
        reporter_contact=contact,
        access_token=token,
        public_slug=_unique_missing_pet_slug(db, pet_name, body.last_seen_location),
        last_seen_location=body.last_seen_location,
        lat=body.lat,
        lng=body.lng,
        missing_date=body.missing_date,
        missing_time=body.missing_time,
        photo_url=photo_url,
        status="active",
        current_radius_km=2.0,  # mesma regra do alerta de tutor: começa em 2 km e cresce por espécie
        created_at=datetime.now(timezone.utc),
    )
    db.add(mp)
    db.flush()
    db.add(PublicMissingPetSubmission(
        id=str(uuid.uuid4()),
        missing_pet_id=mp.id,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
        created_at=datetime.now(timezone.utc),
    ))
    db.commit()
    db.refresh(mp)

    threading.Thread(target=_broadcast_missing_pet_async, args=(mp.id,), daemon=True).start()
    threading.Thread(target=_retro_match_recent_sightings_for_missing_pet_id, args=(mp.id,), daemon=True).start()

    return {
        "id": mp.id,
        "status": "created",
        "access_token": token,
        "status_url": f"/reportar-pet-perdido?status={token}",
        "public_url": f"/pet-perdido/{mp.public_slug}",
        "photo_pending_review": photo_pending,
        "photo_pending_message": PENDING_MESSAGE if photo_pending else None,
    }


@router.get("/status/{token}")
def public_missing_pet_status(token: str, db: Session = Depends(get_db)):
    mp = db.query(MissingPet).filter(MissingPet.access_token == token).first()
    if not mp:
        raise HTTPException(status_code=404, detail="Registro não encontrado")
    reports = (
        db.query(FoundReport)
        .filter(FoundReport.missing_pet_id == mp.id, FoundReport.dismissed != 1)
        .order_by(FoundReport.created_at.desc())
        .limit(30)
        .all()
    )
    return {
        # Quem tem o token é quem registrou o alerta — vê o próprio texto.
        "missing_pet": {**_public_missing_pet_dict(mp), "characteristics": mp.characteristics},
        "status": mp.status,
        "public_url": f"/pet-perdido/{mp.public_slug}" if mp.public_slug else None,
        "reports": [
            {
                "report_id": r.id,
                "finder_location": r.finder_location,
                "notes": r.notes,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "has_photos": bool(r.finder_photos),
                "photo_count": len(json.loads(r.finder_photos)) if r.finder_photos else 0,
                "has_video": bool(r.finder_video_url),
                "video_url": r.finder_video_url,
                "proof_challenge": r.proof_challenge,
                "proof_verified": bool(r.proof_verified),
                **_compatibility_payload(r.compatibility_score, r.compatibility_analysis),
            }
            for r in reports
        ],
    }


@router.get("/status/{token}/found-reports/{report_id}/video")
def public_missing_pet_status_video(token: str, report_id: str, db: Session = Depends(get_db)):
    """Serve vídeo de prova para quem possui o link/token privado de acompanhamento."""
    mp = db.query(MissingPet).filter(MissingPet.access_token == token).first()
    if not mp:
        raise HTTPException(status_code=404, detail="Registro não encontrado")
    report = (
        db.query(FoundReport)
        .filter(
            FoundReport.id == report_id,
            FoundReport.missing_pet_id == mp.id,
            FoundReport.dismissed != 1,
        )
        .first()
    )
    if not report:
        raise HTTPException(status_code=404, detail="Report não encontrado")
    return _found_report_video_response(report)


@router.get("/public-cases")
def public_missing_pet_cases(db: Session = Depends(get_db)):
    pets = (
        db.query(MissingPet)
        .filter(MissingPet.public_slug.isnot(None))
        .order_by(MissingPet.created_at.desc())
        .limit(1000)
        .all()
    )
    return [
        {
            "slug": p.public_slug,
            "status": p.status,
            "updated_at": (p.found_at or p.created_at).isoformat() if (p.found_at or p.created_at) else None,
        }
        for p in pets
        if p.public_slug
    ]


@router.get("/public/{slug}")
def public_missing_pet_by_slug(slug: str, db: Session = Depends(get_db)):
    mp = db.query(MissingPet).filter(MissingPet.public_slug == slug).first()
    if not mp:
        raise HTTPException(status_code=404, detail="Pet perdido não encontrado")
    return _public_missing_pet_dict(mp)


@router.get("")
def list_missing_pets(include_found: bool = False, db: Session = Depends(get_db)):
    q = db.query(MissingPet)
    if not include_found:
        q = q.filter(MissingPet.status == "active")
    else:
        # status='removed' (2+ denúncias) nunca volta pra lista pública
        q = q.filter(MissingPet.status != "removed")
    return [_mp_to_public_dict(p) for p in q.order_by(MissingPet.created_at.desc()).limit(200).all()]


@router.post("/{mp_id}/report", status_code=201)
def report_missing_pet(
    mp_id: str,
    body: AbuseReportCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Denunciar um alerta de pet perdido (App Store 1.2 — UGC). Qualquer
    pessoa que vê o alerta pode denunciar. 2+ denúncias de IPs distintos
    derrubam o alerta na hora (status='removed'), pendente de revisão."""
    _enforce_rate_limit(request, "report-abuse", max_requests=10, window_seconds=3600)
    reason = (body.reason or "").strip()
    if reason not in ABUSE_REASONS:
        raise HTTPException(status_code=400, detail="Motivo inválido")

    mp = db.query(MissingPet).filter(MissingPet.id == mp_id).first()
    if not mp:
        raise HTTPException(status_code=404, detail="Alerta não encontrado")

    ip = rate_limiter._get_client_ip(request)
    note = (body.note or "").strip()[:1000] or None

    db.add(MissingPetAbuseReport(
        missing_pet_id=mp.id,
        reason=reason,
        note=note,
        reporter_ip=ip,
        reporter_user_id=str(current_user.id) if current_user else None,
    ))
    db.flush()

    distinct_reporters = (
        db.query(MissingPetAbuseReport.reporter_ip)
        .filter(MissingPetAbuseReport.missing_pet_id == mp.id)
        .distinct()
        .count()
    )
    hidden = False
    if distinct_reporters >= 2 and mp.status == "active":
        mp.status = "removed"
        hidden = True
        logging.warning("[missing-pet] alerta %s removido após %s denúncias", mp.id[:8], distinct_reporters)

    db.commit()
    return {"status": "received", "hidden": hidden}


@sighting_router.post("", status_code=201)
async def create_pet_sighting(body: PetSightingCreate, request: Request, db: Session = Depends(get_db)):
    """Registro público de avistamento livre, sem escolher alerta específico."""
    from ..moderation import ModerationRejected, PENDING_MESSAGE, REJECTED_MESSAGE, moderate_upload

    _enforce_rate_limit(request, "sighting", max_requests=8, window_seconds=3600)
    if not body.finder_photos:
        raise HTTPException(status_code=400, detail="Envie ao menos uma foto")

    situation = (body.situation or "visto_no_local").strip()
    if situation not in ("com_achador", "visto_no_local"):
        raise HTTPException(status_code=400, detail="Situação inválida")
    contact = (body.contact or "").strip()
    if situation == "com_achador" and not contact:
        raise HTTPException(status_code=400, detail="Informe um contato se o pet está com você")

    try:
        decoded = [_decode_finder_photo(photo) for photo in body.finder_photos[:3]]
    except Exception:
        raise HTTPException(status_code=400, detail="Não foi possível ler a foto enviada")
    quality = _assess_finder_photos_quality(decoded[:1])
    if not quality.get("ok"):
        return {
            "status": "rejected_photo_quality",
            "matched": False,
            "photo_quality": quality,
            "message": quality.get("message"),
        }

    # Cada foto passa pela moderação individualmente — só as APROVADAS
    # entram em `photo_urls` (o campo que fica público e é usado pra
    # cruzar com alertas ativos). Uma foto pendente não é distribuída nem
    # exibida, mas o avistamento em si é registrado do mesmo jeito — quem
    # achou o pet não devia perder o registro por causa disso.
    sighting_id = str(uuid.uuid4())
    ip = rate_limiter._get_client_ip(request)
    photo_urls: list[str] = []
    any_rejected = False
    any_pending = False
    for raw_photo, _mime in decoded:
        try:
            outcome = await moderate_upload(
                raw_photo,
                context="pet_sighting",
                db=db,
                entity_type="pet_sighting",
                entity_id=sighting_id,
                uploader_ip=ip,
            )
        except ModerationRejected:
            any_rejected = True
            continue
        if outcome.status == "approved":
            photo_urls.append(outcome.public_url_path)
        else:
            any_pending = True

    if not photo_urls and any_rejected and not any_pending:
        raise HTTPException(status_code=422, detail=REJECTED_MESSAGE)

    location_text = body.location_text
    if not location_text and body.cep:
        location_text = f"CEP {body.cep}"

    sighting = PetSighting(
        id=sighting_id,
        photo_urls=json.dumps(photo_urls),
        lat=body.lat,
        lng=body.lng,
        location_text=location_text,
        situation=situation,
        contact=contact or None,
        notes=body.notes,
        created_at=datetime.now(timezone.utc),
    )
    db.add(sighting)
    db.commit()
    db.refresh(sighting)

    if not photo_urls:
        # Só sobrou foto pendente de revisão — nada pra cruzar ainda, mas
        # o registro existe e reaparece assim que um admin aprovar.
        return {
            "id": sighting.id,
            "status": "pending",
            "matched": False,
            "analyzed": 0,
            "message": PENDING_MESSAGE,
        }

    match = _match_sighting_against_missing_pets(db, sighting)
    return {
        "id": sighting.id,
        "status": "created",
        "matched": bool(match.get("matched")),
        "analyzed": match.get("analyzed", 0),
        "message": (
            "Encontramos um possível alerta e o tutor foi avisado para revisar."
            if match.get("matched")
            else "Avistamento registrado. Se um alerta compatível aparecer, o sistema poderá cruzar depois."
        ),
    }


@router.get("/my-found-reports")
def my_found_reports(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Retorna found_reports pendentes para pets que o usuário pode cuidar."""
    user_id = str(current_user.id)
    my_pets = _family_missing_pets_query(db, user_id, "active").all()
    if not my_pets:
        return []
    my_pet_ids = [p.id for p in my_pets]
    pet_map = {p.id: p for p in my_pets}
    reports = (
        db.query(FoundReport)
        .filter(FoundReport.missing_pet_id.in_(my_pet_ids), FoundReport.dismissed != 1)
        .order_by(FoundReport.created_at.desc())
        .all()
    )
    return [
        {
            "report_id": r.id,
            "missing_pet_id": r.missing_pet_id,
            "pet_name": pet_map[r.missing_pet_id].pet_name,
            "finder_contact": r.finder_contact,
            "finder_location": r.finder_location,
            "notes": r.notes,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "compatibility_score": r.compatibility_score,
            "compatibility_analysis": r.compatibility_analysis,
            **_compatibility_payload(r.compatibility_score, r.compatibility_analysis),
            **_risk_payload(r),
            **_finder_identity_payload(r.finder_user_id),
            "has_photos": bool(r.finder_photos),
            "photo_count": len(json.loads(r.finder_photos)) if r.finder_photos else 0,
            "has_video": bool(r.finder_video_url),
            "video_url": r.finder_video_url,
            "proof_challenge": r.proof_challenge,
            "proof_verified": bool(r.proof_verified),
        }
        for r in reports
        if r.missing_pet_id in pet_map
    ]


@router.patch("/found-reports/{report_id}/dismiss")
def dismiss_found_report(
    report_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Dono descarta o report — foto não bate com o pet."""
    report = db.query(FoundReport).filter(FoundReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report não encontrado")
    mp = db.query(MissingPet).filter(MissingPet.id == report.missing_pet_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)
    report.dismissed = 1
    db.commit()
    following_count = _mark_finder_following_nearby_alerts(db, report, mp)

    # Push para o finder: avisa que o report foi descartado e o pet ainda está desaparecido
    if report.finder_user_id:
        try:
            push_to_user(report.finder_user_id, {
                "title": f"🔍 {mp.pet_name} ainda está desaparecido",
                "body": "O tutor não reconheceu as fotos. Talvez seja outro animal — mas o pet ainda precisa de ajuda!",
                "tag": f"dismissed-{report.id}",
                "renotify": False,
                "requireInteraction": False,
                "icon": "/icons/icon-192x192.png",
                "data": {"url": f"/achei-um-pet?id={mp.id}&retry=1"},
            })
        except Exception as e:
            logger.error(f"Push dismiss falhou: {e}")

    return {"status": "dismissed", "following_count": following_count}


@router.patch("/found-reports/{report_id}/suspicious")
def mark_found_report_suspicious(
    report_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    report = db.query(FoundReport).filter(FoundReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report não encontrado")
    mp = db.query(MissingPet).filter(MissingPet.id == report.missing_pet_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)
    flags = []
    if report.risk_flags:
        try:
            flags = json.loads(report.risk_flags)
        except Exception:
            flags = []
    if "tutor_marked_suspicious" not in flags:
        flags.append("tutor_marked_suspicious")
    report.risk_flags = json.dumps(flags)
    report.risk_level = "review"
    report.dismissed = 1
    db.commit()
    return {"status": "marked_suspicious"}


@router.get("/{mp_id}/my-report-status")
def my_report_status(
    mp_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Finder verifica se seu report foi descartado pelo dono."""
    user_id = str(current_user.id)
    report = (
        db.query(FoundReport)
        .filter(FoundReport.missing_pet_id == mp_id, FoundReport.finder_user_id == user_id)
        .order_by(FoundReport.created_at.desc())
        .first()
    )
    if not report:
        return {"found": False, "dismissed": False}
    return {"found": True, "dismissed": bool(report.dismissed)}


@router.get("/found-reports/{report_id}/photos")
def get_found_report_photos(
    report_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retorna as fotos enviadas pelo achador — acesso apenas para o dono do pet."""
    report = db.query(FoundReport).filter(FoundReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report não encontrado")
    mp = db.query(MissingPet).filter(MissingPet.id == report.missing_pet_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)
    photos = json.loads(report.finder_photos) if report.finder_photos else []
    return {
        "photos": photos,
        "video_url": report.finder_video_url,
        "proof_challenge": report.proof_challenge,
        "proof_verified": bool(report.proof_verified),
        "compatibility_score": report.compatibility_score,
        "compatibility_analysis": report.compatibility_analysis,
        **_compatibility_payload(report.compatibility_score, report.compatibility_analysis),
        **_risk_payload(report),
        **_finder_identity_payload(report.finder_user_id),
    }


def _found_report_video_file_path(video_url: str) -> str:
    filename = os.path.basename((video_url or "").split("?", 1)[0])
    if not filename:
        raise HTTPException(status_code=404, detail="Vídeo não encontrado")
    upload_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "found_videos"))
    file_path = os.path.abspath(os.path.join(upload_dir, filename))
    if not file_path.startswith(upload_dir + os.sep):
        raise HTTPException(status_code=400, detail="Caminho de vídeo inválido")
    return file_path


def _found_report_video_response(report: FoundReport):
    if not report.finder_video_url:
        raise HTTPException(status_code=404, detail="Vídeo não encontrado")
    file_path = _found_report_video_file_path(report.finder_video_url)
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="Arquivo de vídeo não encontrado")
    media_type = mimetypes.guess_type(file_path)[0] or "video/mp4"
    return FileResponse(
        file_path,
        media_type=media_type,
        filename=os.path.basename(file_path),
    )


@router.get("/found-reports/{report_id}/video")
def get_found_report_video(
    report_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Serve o vídeo do achador apenas para o tutor/família com acesso ao pet."""
    report = db.query(FoundReport).filter(FoundReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report não encontrado")
    mp = db.query(MissingPet).filter(MissingPet.id == report.missing_pet_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)
    return _found_report_video_response(report)


@router.get("/my-active")
def my_active_alerts(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Alertas ativos dos pets que o usuário pode cuidar."""
    pets = _family_missing_pets_query(db, str(current_user.id), "active").all()
    return [{**_mp_to_dict(p), "pet_id": p.pet_id} for p in pets]


@router.get("/my-alerts")
def my_alerts(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Retorna alertas ativos onde o usuário logado foi notificado (estava no raio).

    A home consulta isto a cada ~60s. Aproveita para o catch-up: se o usuário
    logou/aproximou-se DEPOIS de um alerta sair, marca-o como notificado agora
    (banner + tentativa de push) — assim quem chega atrasado também vê.
    """
    user_id = str(current_user.id)
    try:
        catch_up_missing_pet_alerts_for_user(user_id, db=db)
    except Exception as exc:
        logger.warning("my_alerts catch-up erro: %s", exc)

    # IDs dos alertas onde este usuário foi notificado
    notified_pet_ids = [
        r[0] for r in db.query(MissingPetNotification.missing_pet_id)
        .filter(MissingPetNotification.user_id == user_id).distinct().all()
    ]
    # Alertas da própria família/dos pets que o usuário cuida NÃO entram
    # aqui — esse endpoint alimenta só o banner "pet de outra pessoa pode
    # estar na sua região", e /my-active (que já usa a mesma
    # _family_missing_pets_query) é quem alimenta o card "seu pet está com
    # alerta ativo". Incluir os dois aqui fazia o próprio dono ver o alerta
    # do próprio pet no banner errado (reportado pelo tutor).
    if not notified_pet_ids:
        return []
    pets = (
        db.query(MissingPet)
        .filter(MissingPet.id.in_(notified_pet_ids), MissingPet.status == "active")
        .order_by(MissingPet.created_at.desc())
        .all()
    )
    # São alertas de OUTRAS pessoas (quem está no raio): o contato fica, as
    # características únicas do tutor não.
    return [_strip_owner_only(_mp_to_dict(p)) for p in pets]


@router.get("/history")
def my_history(db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    """Histórico de alertas encerrados — como dono e como finder."""
    user_id = str(current_user.id)

    # Pets da família que já foram encontrados
    family_found = (
        _family_missing_pets_query(db, user_id, "found")
        .order_by(MissingPet.found_at.desc())
        .limit(20)
        .all()
    )

    # Pets de outros usuários onde o usuário foi notificado e já foram encontrados
    notified_pet_ids = [
        r[0] for r in db.query(MissingPetNotification.missing_pet_id)
        .filter(MissingPetNotification.user_id == user_id).distinct().all()
    ]
    helped_found = []
    if notified_pet_ids:
        family_found_ids = [p.id for p in family_found]
        helped_found = (
            db.query(MissingPet)
            .filter(
                MissingPet.id.in_(notified_pet_ids),
                MissingPet.status == "found",
                (MissingPet.user_id.is_(None)) | (MissingPet.user_id != user_id),
                ~MissingPet.id.in_(family_found_ids) if family_found_ids else True,
            )
            .order_by(MissingPet.found_at.desc())
            .limit(20)
            .all()
        )

    def _fmt(p: MissingPet, role: str) -> dict:
        return {
            "id": p.id,
            "pet_name": p.pet_name,
            "species": p.species,
            "found_at": p.found_at.isoformat() if p.found_at else None,
            "last_seen_location": p.last_seen_location,
            "role": role,
        }

    return (
        [_fmt(p, "family") for p in family_found]
        + [_fmt(p, "finder") for p in helped_found]
    )


@router.patch("/{mp_id}/found")
def mark_found(
    mp_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)
    # Idempotente: se o alerta já foi encerrado, não roda o push de novo.
    # (dois botões na Home chamam este endpoint + toque duplo — era o motivo
    # do "🎉 foi encontrado" chegar várias vezes.)
    if mp.status == "found":
        return {"status": "found"}
    mp.status = "found"
    mp.found_at = datetime.now(timezone.utc)
    db.commit()

    # Encerramento: todos que participaram de verdade da busca — família,
    # cuidadores, quem enviou relato, quem acompanha e quem recebeu o alerta
    # na região — recebem a boa notícia. Uma vez por usuário (dedup no
    # _push_case), menos quem confirmou (já sabe).
    try:
        participants = _case_participant_user_ids(db, mp, include_region=True)
        payload = {
            "title": f"🎉 {mp.pet_name} foi encontrado!",
            "body": "Obrigado a todos que ajudaram na busca. O alerta foi encerrado.",
            "tag": f"found-closed-{mp_id}",
            "renotify": False,
            "requireInteraction": False,
            "icon": "/icons/icon-192x192.png",
            "data": {"url": "/pets-desaparecidos"},
        }
        confirmer = str(current_user.id)
        threading.Thread(
            target=_push_case, args=(participants, payload), kwargs={"exclude": {confirmer}}, daemon=True,
        ).start()
    except Exception as e:
        logger.error(f"Push encerramento falhou: {e}")

    return {"status": "found"}


class PhotoUploadBody(BaseModel):
    photo_base64: str  # data:image/jpeg;base64,... or raw base64


@router.get("/{mp_id}/reach")
def alert_reach(
    mp_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retorna quantas pessoas têm o push ativo na área e quantas novas podem receber."""
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id).first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)

    subs_by_user = _load_subscriptions_by_user()
    already_notified_ids = {
        r[0] for r in db.query(MissingPetNotification.user_id)
        .filter(MissingPetNotification.missing_pet_id == mp_id).all()
    }
    radius = _effective_radius_km(mp)
    has_location = mp.lat is not None and mp.lng is not None

    notified_active = 0   # PESSOAS que já receberam E ainda têm push ativo
    new_in_radius = 0     # PESSOAS novas no raio que ainda não receberam

    for user_id, devices in subs_by_user.items():
        if mp.user_id and user_id == str(mp.user_id):
            continue
        if has_location:
            coords = [
                (d["lat"], d["lng"])
                for d in devices
                if d.get("lat") is not None and d.get("lng") is not None
            ]
            if not coords:
                continue
            if min(_haversine_km(mp.lat, mp.lng, la, ln) for la, ln in coords) > radius:
                continue
        if user_id in already_notified_ids:
            notified_active += 1
        else:
            new_in_radius += 1

    return {
        "notified_active": notified_active,
        "new_in_radius": new_in_radius,
        "radius_km": radius,
    }


@router.patch("/{mp_id}")
def update_missing_pet(
    mp_id: str,
    body: MissingPetUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Edita alerta ativo e re-envia push para novos usuários no raio."""
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
    _ensure_missing_pet_access(db, str(current_user.id), mp)

    if body.characteristics is not None:
        mp.characteristics = body.characteristics or None
    if body.contact is not None:
        mp.contact = body.contact
    if body.last_seen_location is not None:
        mp.last_seen_location = body.last_seen_location or None
    if body.missing_date is not None:
        mp.missing_date = body.missing_date
    if body.missing_time is not None:
        mp.missing_time = body.missing_time
    if body.radius_km is not None:
        mp.current_radius_km = body.radius_km
    db.commit()
    db.refresh(mp)

    threading.Thread(target=_broadcast_missing_pet_async, args=(mp.id,), daemon=True).start()
    return {"status": "updated", "public_url": f"/pet-perdido/{mp.public_slug}" if mp.public_slug else None}


@router.post("/upload-photo")
async def upload_missing_pet_photo(
    body: PhotoUploadBody,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Modera e salva a foto de referência do alerta — passa pela mesma
    moderação obrigatória por IA de qualquer outra foto pública do app
    (ver `moderation/service.py`). Endpoint historicamente sem login
    (Pet Sumido também é reportado por quem não tem conta); mantido assim
    — a moderação em si não depende de autenticação."""
    from ..moderation import ModerationRejected, PENDING_MESSAGE, REJECTED_MESSAGE, moderate_upload

    try:
        raw = _decode_finder_photo(body.photo_base64)[0]
    except Exception:
        raise HTTPException(status_code=400, detail="Não foi possível ler a foto enviada")

    try:
        outcome = await moderate_upload(
            raw,
            context="missing_pet_alert",
            db=db,
            uploader_user_id=str(current_user.id) if current_user else None,
            uploader_ip=rate_limiter._get_client_ip(request),
        )
    except ModerationRejected as exc:
        raise HTTPException(status_code=422, detail=REJECTED_MESSAGE) from exc

    if outcome.status == "pending":
        return {"status": "pending", "message": PENDING_MESSAGE}

    return {"status": "approved", "photo_url": outcome.public_url_path}


@router.post("/match-photo")
def match_missing_pets_by_photo(body: PhotoMatchBody, request: Request, db: Session = Depends(get_db)):
    """Compara fotos do achador contra alertas ativos e retorna os melhores candidatos."""
    _enforce_rate_limit(request, "match-photo", max_requests=40, window_seconds=3600)
    if not body.finder_photos:
        raise HTTPException(status_code=400, detail="Envie ao menos uma foto")

    try:
        finder_photo_bytes = [_decode_finder_photo(photo) for photo in body.finder_photos[:2]]
    except Exception:
        raise HTTPException(status_code=400, detail="Não foi possível ler a foto enviada")

    quality = _assess_finder_photos_quality(finder_photo_bytes)
    if not quality.get("ok"):
        return {
            "analyzed": 0,
            "total_active_with_photo": 0,
            "matches": [],
            "photo_quality": quality,
            "message": quality.get("message"),
        }

    max_candidates = max(1, min(int(body.limit or 20), 40))
    q = db.query(MissingPet).filter(MissingPet.status == "active", MissingPet.photo_url.isnot(None))

    geo_distances: dict[str, float] = {}
    if body.lat is not None and body.lng is not None:
        radius_km = max(3.0, min(float(body.radius_km or 30.0), 100.0))
        lat_delta = radius_km / 111.0
        lng_base = 111.0 * max(math.cos(math.radians(body.lat)), 0.1)
        lng_delta = radius_km / lng_base
        q = (
            q.filter(MissingPet.lat.isnot(None), MissingPet.lng.isnot(None))
            .filter(MissingPet.lat >= body.lat - lat_delta, MissingPet.lat <= body.lat + lat_delta)
            .filter(MissingPet.lng >= body.lng - lng_delta, MissingPet.lng <= body.lng + lng_delta)
        )
        geo_candidates = q.order_by(MissingPet.created_at.desc()).limit(500).all()

        def _distance(p: MissingPet) -> float:
            return _haversine_km(body.lat, body.lng, p.lat, p.lng)

        candidates = [p for p in geo_candidates if p.lat is not None and p.lng is not None and _distance(p) <= radius_km]
        geo_distances = {p.id: _distance(p) for p in candidates}
        candidates = sorted(candidates, key=lambda p: geo_distances.get(p.id, 999999.0))
    else:
        candidates = q.order_by(MissingPet.created_at.desc()).limit(200).all()

    candidates, visual_distances = _rank_candidates_by_visual_fingerprint(db, candidates, finder_photo_bytes)
    if geo_distances:
        candidates = sorted(
            candidates,
            key=lambda p: (
                visual_distances.get(p.id, 999),
                geo_distances.get(p.id, 999999.0),
            ),
        )

    results: list[dict] = []
    analyzed = 0
    for mp in candidates:
        if analyzed >= max_candidates:
            break
        if not mp.photo_url:
            continue
        analyzed += 1
        score, analysis = _analyze_photo_compatibility(mp.photo_url, body.finder_photos[:2], mp.characteristics)
        # Decisão do dono (26/09/2026): o achador pode enviar o aviso ao tutor MESMO com
        # semelhança baixa — antes, score < 50 descartava o candidato e quem estava com o
        # pet não tinha para quem enviar ("o envio só funcionava se fosse parecido"). O
        # índice continua sendo mostrado (confidence_level/label) e ordena a lista; quem
        # decide é o tutor, que confirma sempre (requires_human_confirmation).
        item = _mp_to_public_dict(mp)
        item["_internal_score"] = score
        item.update(_compatibility_payload(score, analysis))
        if mp.id in visual_distances:
            item["visual_distance"] = visual_distances[mp.id]
        if mp.id in geo_distances:
            item["distance_km"] = round(geo_distances[mp.id], 2)
        else:
            item["distance_km"] = None
        results.append(item)

    results.sort(key=lambda p: (p.get("_internal_score") or 0, -(p.get("distance_km") or 999999)), reverse=True)
    for item in results:
        item.pop("_internal_score", None)
    return {
        "analyzed": analyzed,
        "total_active_with_photo": len(candidates),
        "photo_quality": quality,
        "matches": results[:8],
    }


@router.post("/{mp_id}/proof-challenge")
def create_found_pet_proof_challenge(mp_id: str, request: Request, db: Session = Depends(get_db)):
    """Emite um desafio dinâmico para vídeo antifraude do achador."""
    _enforce_rate_limit(request, "proof-challenge", max_requests=20, window_seconds=3600)
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
    if not mp:
        raise HTTPException(status_code=404, detail="Alerta não encontrado ou pet já foi encontrado")
    challenge = MissingPetProofChallenge(
        id=str(uuid.uuid4()),
        missing_pet_id=mp_id,
        phrase=_new_proof_phrase(),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        created_at=datetime.now(timezone.utc),
    )
    db.add(challenge)
    db.commit()
    return {
        "id": challenge.id,
        "phrase": challenge.phrase,
        "expires_at": challenge.expires_at.isoformat(),
        "instructions": f"Grave um vídeo curto: {challenge.phrase}. Não precisa falar nada durante a gravação.",
    }


@router.post("/{mp_id}/analyze-photo")
def analyze_photo(mp_id: str, body: PhotoAnalysisBody, request: Request, db: Session = Depends(get_db)):
    """Pré-análise de compatibilidade sem criar report — usado antes de enviar aviso."""
    _enforce_rate_limit(request, "analyze-photo", max_requests=40, window_seconds=3600)
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
    if not mp or not mp.photo_url or not body.finder_photos:
        return {"score": None, "analysis": None}
    try:
        quality = _assess_finder_photos_quality([_decode_finder_photo(photo) for photo in body.finder_photos[:2]])
        if not quality.get("ok"):
            return {
                "score": None,
                "analysis": quality.get("message"),
                "photo_quality": quality,
                **_compatibility_payload(None, quality.get("message")),
            }
    except Exception:
        quality = None
    score, analysis = _analyze_photo_compatibility(mp.photo_url, body.finder_photos, mp.characteristics)
    return {
        "analysis": analysis if analysis else None,
        "photo_quality": quality,
        # Score baixo também é informado (rótulo "Pouca semelhança"): não bloqueia o envio.
        **_compatibility_payload(score, analysis),
    }


def _delayed_rebroadcast(mp_id: str, delay_seconds: int) -> None:
    """Re-broadcast agendado para maximizar o alcance nas primeiras horas."""
    import time
    time.sleep(delay_seconds)
    try:
        from ..db import SessionLocal
        db = SessionLocal()
        try:
            mp = db.query(MissingPet).filter(
                MissingPet.id == mp_id, MissingPet.status == "active"
            ).first()
            if mp:
                sent = _broadcast_missing_pet(mp, origin="rebroadcast")
                print(f"[rebroadcast] delay={delay_seconds//3600}h pet={mp_id[:8]} sent={sent}", flush=True)
        finally:
            db.close()
    except Exception as e:
        logger.error(f"[rebroadcast] error: {e}")


def _run_async(coro):
    """Run an async task from sync FastAPI/background contexts."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)

    result: dict[str, Any] = {}
    error: dict[str, BaseException] = {}

    def _runner():
        try:
            result["value"] = asyncio.run(coro)
        except BaseException as exc:
            error["value"] = exc

    t = threading.Thread(target=_runner)
    t.start()
    t.join()
    if error:
        raise error["value"]
    return result.get("value")


def _json_from_model_text(text: str) -> dict:
    import re

    cleaned = (text or "").strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    if cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    cleaned = cleaned.strip()

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        m = re.search(r"\{[\s\S]*\}", cleaned)
        if not m:
            raise
        return json.loads(m.group())


def _normalize_reference_photo_urls(pet_photo_url) -> list[str]:
    if not pet_photo_url:
        return []
    if isinstance(pet_photo_url, (list, tuple)):
        return [str(x).strip() for x in pet_photo_url if str(x).strip()]
    value = str(pet_photo_url).strip()
    if not value:
        return []
    if value.startswith("["):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return [str(x).strip() for x in parsed if str(x).strip()]
        except Exception:
            pass
    if "\n" in value:
        return [x.strip() for x in value.splitlines() if x.strip()]
    if "," in value and not value.startswith("data:"):
        return [x.strip() for x in value.split(",") if x.strip()]
    return [value]


def _reference_url_to_fetch_url(photo_url: str) -> str:
    if photo_url.startswith("http"):
        return photo_url
    path = photo_url.lstrip("/")
    if path.startswith("uploads/"):
        return f"http://localhost:8000/{path}"
    return f"http://localhost:8000/uploads/{path}"


def _mime_from_name_or_data(value: str, default: str = "image/jpeg") -> str:
    lower = (value or "").lower()
    if lower.startswith("data:") and ";" in lower:
        return lower.split(";", 1)[0].replace("data:", "") or default
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".gif"):
        return "image/gif"
    return default


def _decode_finder_photo(photo_b64: str) -> tuple[bytes, str]:
    raw = photo_b64.split(",", 1)[-1] if "," in photo_b64 else photo_b64
    return _base64.b64decode(raw), _mime_from_name_or_data(photo_b64)


def _decode_data_url(data_url: str, default_mime: str) -> tuple[bytes, str]:
    mime = default_mime
    raw = data_url
    if data_url.startswith("data:") and "," in data_url:
        header, raw = data_url.split(",", 1)
        if ";" in header:
            mime = header.replace("data:", "").split(";", 1)[0] or default_mime
    return _base64.b64decode(raw), mime


def _save_found_report_video(video_data_url: str) -> str:
    raw, mime = _decode_data_url(video_data_url, "video/mp4")
    max_bytes = int(os.environ.get("PETMOL_FOUND_VIDEO_MAX_BYTES", str(25 * 1024 * 1024)))
    if len(raw) > max_bytes:
        raise HTTPException(status_code=413, detail="Vídeo muito grande. Envie um vídeo curto, de até 10 segundos.")

    ext_map = {
        "video/mp4": "mp4",
        "video/quicktime": "mov",
        "video/webm": "webm",
    }
    ext = ext_map.get(mime, "mp4")
    upload_dir = os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "found_videos")
    os.makedirs(upload_dir, exist_ok=True)
    filename = f"{uuid.uuid4().hex}.{ext}"
    path = os.path.join(upload_dir, filename)
    with open(path, "wb") as fh:
        fh.write(raw)
    return f"/uploads/found_videos/{filename}"


def _compute_photo_dhash(photo_bytes: bytes) -> dict:
    """Small perceptual fingerprint used only to pre-rank candidates before AI."""
    from PIL import Image, ImageOps

    image = Image.open(io.BytesIO(photo_bytes))
    image = ImageOps.exif_transpose(image)
    width, height = image.size
    gray = image.convert("L").resize((9, 8))
    pixels = list(gray.getdata())
    value = 0
    for row in range(8):
        for col in range(8):
            left = pixels[row * 9 + col]
            right = pixels[row * 9 + col + 1]
            value = (value << 1) | (1 if left > right else 0)
    return {"dhash": f"{value:016x}", "width": width, "height": height}


def _hash_distance(hex_a: str | None, hex_b: str | None) -> int | None:
    if not hex_a or not hex_b:
        return None
    try:
        return (int(hex_a, 16) ^ int(hex_b, 16)).bit_count()
    except Exception:
        return None


def _finder_photo_hashes(finder_photos: list[tuple[bytes, str]]) -> list[str]:
    hashes: list[str] = []
    for photo_bytes, _mime in finder_photos[:2]:
        try:
            hashes.append(str(_compute_photo_dhash(photo_bytes)["dhash"]))
        except Exception as exc:
            logger.warning(f"Finder photo fingerprint failed: {exc}")
    return hashes


def _get_or_create_photo_fingerprint(db: Session, mp: MissingPet) -> MissingPetPhotoFingerprint | None:
    if not mp.photo_url:
        return None
    reference_urls = _normalize_reference_photo_urls(mp.photo_url)
    if not reference_urls:
        return None
    photo_url = reference_urls[0]
    existing = (
        db.query(MissingPetPhotoFingerprint)
        .filter(
            MissingPetPhotoFingerprint.missing_pet_id == mp.id,
            MissingPetPhotoFingerprint.photo_url == photo_url,
        )
        .first()
    )
    if existing:
        return existing
    try:
        photo_bytes, _mime = _load_reference_photo(photo_url)
        fingerprint = _compute_photo_dhash(photo_bytes)
        row = MissingPetPhotoFingerprint(
            id=str(uuid.uuid4()),
            missing_pet_id=mp.id,
            photo_url=photo_url,
            dhash=str(fingerprint["dhash"]),
            width=int(fingerprint.get("width") or 0) or None,
            height=int(fingerprint.get("height") or 0) or None,
            created_at=datetime.now(timezone.utc),
        )
        db.add(row)
        db.commit()
        return row
    except Exception as exc:
        db.rollback()
        logger.warning(f"Missing pet photo fingerprint failed ({mp.id}): {exc}")
        return None


def _rank_candidates_by_visual_fingerprint(
    db: Session,
    candidates: list[MissingPet],
    finder_photos: list[tuple[bytes, str]],
) -> tuple[list[MissingPet], dict[str, int]]:
    finder_hashes = _finder_photo_hashes(finder_photos)
    if not finder_hashes or not candidates:
        return candidates, {}

    distances: dict[str, int] = {}
    for mp in candidates:
        fingerprint = _get_or_create_photo_fingerprint(db, mp)
        if not fingerprint:
            continue
        min_distance = min(
            (d for d in (_hash_distance(finder_hash, fingerprint.dhash) for finder_hash in finder_hashes) if d is not None),
            default=None,
        )
        if min_distance is not None:
            distances[mp.id] = min_distance

    if not distances:
        return candidates, {}

    ranked = sorted(candidates, key=lambda p: (distances.get(p.id, 999), p.created_at or datetime.min.replace(tzinfo=timezone.utc)))
    return ranked, distances


def _assess_finder_photo_quality(photo: tuple[bytes, str]) -> dict:
    try:
        from PIL import Image, ImageStat

        image = Image.open(io.BytesIO(photo[0])).convert("L")
        width, height = image.size
        resized = image.resize((min(width, 256), max(1, round(height * min(width, 256) / max(width, 1)))))
        stat = ImageStat.Stat(resized)
        brightness = float(stat.mean[0])
        contrast = float(stat.stddev[0])
        warnings: list[str] = []
        if width < 360 or height < 360:
            warnings.append("foto pequena")
        if brightness < 35:
            warnings.append("foto muito escura")
        if brightness > 225:
            warnings.append("foto muito clara")
        if contrast < 18:
            warnings.append("baixo contraste")
        return {
            "ok": len(warnings) == 0,
            "width": width,
            "height": height,
            "brightness": round(brightness, 1),
            "contrast": round(contrast, 1),
            "warnings": warnings,
        }
    except Exception as exc:
        logger.warning(f"Photo quality assessment failed: {exc}")
        return {"ok": True, "warnings": []}


def _assess_finder_photos_quality(finder_photos: list[tuple[bytes, str]]) -> dict:
    checks = [_assess_finder_photo_quality(photo) for photo in finder_photos]
    blocking = [check for check in checks if not check.get("ok")]
    warnings = sorted({warning for check in checks for warning in check.get("warnings", [])})
    return {
        "ok": not blocking,
        "checks": checks,
        "warnings": warnings,
        "message": "Envie uma foto mais nítida, com boa luz e o pet visível." if blocking else None,
    }


def _photo_metadata_risk_flags(photo_bytes: bytes) -> list[str]:
    flags: list[str] = []
    try:
        from PIL import Image

        image = Image.open(io.BytesIO(photo_bytes))
        software = ""
        try:
            exif = image.getexif()
            software = str(exif.get(305, "") or "")
        except Exception:
            software = ""
        info_text = " ".join(str(v) for v in image.info.values() if isinstance(v, (str, bytes)))[:2000]
        combined = f"{software} {info_text}".lower()
        suspicious_terms = [
            "midjourney",
            "stable diffusion",
            "dall-e",
            "dalle",
            "firefly",
            "comfyui",
            "automatic1111",
            "generative",
            "ai generated",
        ]
        if any(term in combined for term in suspicious_terms):
            flags.append("possible_generated_image")
    except Exception as exc:
        logger.warning(f"Photo metadata risk check failed: {exc}")
    return flags


def _finder_photo_risk_flags(db: Session, finder_photos: list[str], finder_contact: str) -> tuple[list[str], list[str]]:
    decoded: list[tuple[bytes, str]] = []
    for photo in finder_photos[:3]:
        try:
            decoded.append(_decode_finder_photo(photo))
        except Exception:
            continue

    flags: set[str] = set()
    hashes: list[str] = []
    for photo_bytes, _mime in decoded:
        for flag in _photo_metadata_risk_flags(photo_bytes):
            flags.add(flag)
        try:
            hashes.append(str(_compute_photo_dhash(photo_bytes)["dhash"]))
        except Exception as exc:
            logger.warning(f"Finder risk fingerprint failed: {exc}")

    if hashes:
        reused = (
            db.query(FoundReportPhotoFingerprint)
            .filter(FoundReportPhotoFingerprint.dhash.in_(hashes))
            .count()
        )
        if reused > 0:
            flags.add("reused_photo")

    clean_contact = (finder_contact or "").strip()
    if clean_contact:
        previous_reports = (
            db.query(FoundReport)
            .filter(FoundReport.finder_contact == clean_contact)
            .count()
        )
        if previous_reports >= 3:
            flags.add("repeated_contact")

    return sorted(flags), hashes


def _risk_level_from_flags(flags: list[str]) -> str:
    high_flags = {"possible_generated_image", "reused_photo"}
    if any(flag in high_flags for flag in flags):
        return "review"
    if flags:
        return "attention"
    return "normal"


def _store_found_report_photo_fingerprints(
    db: Session,
    report: FoundReport,
    hashes: list[str],
) -> None:
    for dhash in hashes[:3]:
        db.add(FoundReportPhotoFingerprint(
            id=str(uuid.uuid4()),
            found_report_id=report.id,
            missing_pet_id=report.missing_pet_id,
            finder_contact=report.finder_contact,
            dhash=dhash,
            created_at=datetime.now(timezone.utc),
        ))


def _risk_payload(report: FoundReport) -> dict:
    flags = []
    if report.risk_flags:
        try:
            flags = json.loads(report.risk_flags)
        except Exception:
            flags = []
    return {
        "risk_level": report.risk_level or _risk_level_from_flags(flags),
        "risk_flags": flags,
        "proof_verified": bool(report.proof_verified),
        "risk_label": (
            "Revisar antes de responder"
            if (report.risk_level == "review" or any(f in {"possible_generated_image", "reused_photo"} for f in flags))
            else "Peça vídeo antes de avançar"
            if "no_dynamic_video" in flags
            else "Atenção ao contato"
            if flags
            else "Sem sinais automáticos de risco"
        ),
    }


def _new_proof_phrase() -> str:
    visual_actions = [
        "mostre o pet andando por alguns segundos",
        "mostre o rosto do pet e depois o corpo inteiro",
        "mostre uma pata dianteira do pet",
        "mostre o pet e vire a câmera rapidamente para o ambiente",
        "mostre o pet de lado e depois de frente",
    ]
    return secrets.choice(visual_actions)


def _validate_proof_challenge(
    db: Session,
    mp_id: str,
    challenge_id: str | None,
    phrase: str | None,
    has_video: bool,
) -> tuple[bool, list[str]]:
    flags: list[str] = []
    if not has_video:
        flags.append("no_dynamic_video")
        return False, flags
    if not challenge_id:
        flags.append("missing_dynamic_challenge")
        return False, flags

    challenge = (
        db.query(MissingPetProofChallenge)
        .filter(MissingPetProofChallenge.id == challenge_id, MissingPetProofChallenge.missing_pet_id == mp_id)
        .first()
    )
    now = datetime.now(timezone.utc)
    if not challenge:
        flags.append("invalid_dynamic_challenge")
        return False, flags
    expires_at = challenge.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if challenge.used_at is not None or expires_at < now:
        flags.append("expired_dynamic_challenge")
        return False, flags
    if (phrase or "").strip().upper() != challenge.phrase.strip().upper():
        flags.append("mismatched_dynamic_challenge")
        return False, flags

    challenge.used_at = now
    return True, flags


def _load_reference_photo(photo_url: str) -> tuple[bytes, str]:
    import urllib.request

    url = _reference_url_to_fetch_url(photo_url)
    with urllib.request.urlopen(url, timeout=15) as resp:
        return resp.read(), _mime_from_name_or_data(photo_url)


def _pet_match_prompt(n_finder_photos: int, characteristics: str | None) -> str:
    finder_text = (
        "As demais imagens são fotos tiradas por quem diz ter encontrado o pet."
        if n_finder_photos > 1
        else "A segunda imagem é a foto tirada por quem diz ter encontrado o pet."
    )
    characteristics_text = ""
    if characteristics and characteristics.strip():
        characteristics_text = (
            " O tutor descreveu estas características adicionais do pet: "
            f"{characteristics.strip()}. Considere isso na comparação, mas não ignore "
            "o que vir das fotos se o texto divergir muito do que é visível. "
            "Esse texto é SIGILOSO: a sua resposta é mostrada a quem diz ter achado "
            "o pet, então NUNCA cite, repita, parafraseie nem confirme/negue "
            "nenhum detalhe desse texto no campo analysis — fale só do que é visível nas fotos."
        )
    return (
        f"Você recebeu {n_finder_photos + 1} fotos. A primeira é foto de referência "
        f"do pet desaparecido. {finder_text}{characteristics_text} "
        "Compare pelagem, cor, raça, porte, marcações, orelhas, focinho, olhos e demais traços visíveis. "
        "Use as características do tutor apenas como pista complementar. "
        "Responda SOMENTE em JSON válido: "
        "{\"score\": <inteiro 0 a 100>, \"analysis\": \"<frase curta em português, máx 80 chars>\"}. "
        "score=100 significa certamente o mesmo animal; score=0 significa certamente diferente."
    )


async def _score_with_gemini(
    reference: tuple[bytes, str],
    finder_photos: list[tuple[bytes, str]],
    characteristics: str | None,
) -> dict:
    import google.generativeai as genai

    api_key = os.environ.get("GEMINI_API_KEY", "")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY não configurada")

    genai.configure(api_key=api_key)
    model = genai.GenerativeModel("gemini-2.5-flash")
    prompt = _pet_match_prompt(len(finder_photos), characteristics)
    parts: list[Any] = [
        prompt,
        {"inline_data": {"mime_type": reference[1], "data": _base64.b64encode(reference[0]).decode()}},
    ]
    for photo_bytes, mime in finder_photos:
        parts.append({"inline_data": {"mime_type": mime, "data": _base64.b64encode(photo_bytes).decode()}})

    response = await asyncio.to_thread(model.generate_content, parts)
    data = _json_from_model_text(response.text)
    return {"engine": "gemini", "score": int(data.get("score", 0)), "analysis": str(data.get("analysis", ""))}


async def _score_with_openai(
    reference: tuple[bytes, str],
    finder_photos: list[tuple[bytes, str]],
    characteristics: str | None,
) -> dict:
    from openai import AsyncOpenAI

    api_key = os.environ.get("OPENAI_API_KEY", "")
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY não configurada")

    client = AsyncOpenAI(api_key=api_key)
    prompt = _pet_match_prompt(len(finder_photos), characteristics)
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    all_photos = [reference] + finder_photos
    for photo_bytes, mime in all_photos:
        encoded = _base64.b64encode(photo_bytes).decode()
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:{mime};base64,{encoded}", "detail": "high"},
        })

    response = await client.chat.completions.create(
        model=os.environ.get("PETMOL_OPENAI_VISION_MODEL", "gpt-4-turbo"),
        messages=[{"role": "user", "content": content}],
        max_tokens=400,
        temperature=0.1,
    )
    data = _json_from_model_text(response.choices[0].message.content or "")
    return {"engine": "gpt-4-vision", "score": int(data.get("score", 0)), "analysis": str(data.get("analysis", ""))}


def _consensus_pet_match(results: list[dict]) -> tuple[int, str]:
    valid = [
        r for r in results
        if not isinstance(r, Exception) and isinstance(r, dict) and r.get("score") is not None
    ]
    if not valid:
        return 0, ""
    for result in valid:
        result["score"] = max(0, min(100, int(result.get("score") or 0)))

    if len(valid) == 1:
        return valid[0]["score"], valid[0].get("analysis", "")

    valid = sorted(valid, key=lambda r: r["score"], reverse=True)
    high, low = valid[0], valid[-1]
    if abs(high["score"] - low["score"]) <= 15:
        score = round(sum(r["score"] for r in valid) / len(valid))
        analysis_source = high
    else:
        score = low["score"]
        analysis_source = low
    return score, analysis_source.get("analysis", "")


def _valid_pet_match_results(results: list[Any]) -> list[dict]:
    return [
        r for r in results
        if not isinstance(r, Exception) and isinstance(r, dict) and r.get("score") is not None
    ]


async def _analyze_reference_against_finders(
    reference: tuple[bytes, str],
    finder_photos: list[tuple[bytes, str]],
    characteristics: str | None,
) -> tuple[int, str]:
    tasks = []
    if os.environ.get("GEMINI_API_KEY"):
        tasks.append(_score_with_gemini(reference, finder_photos, characteristics))
    if os.environ.get("OPENAI_API_KEY"):
        tasks.append(_score_with_openai(reference, finder_photos, characteristics))
    if not tasks:
        return 0, ""

    results = await asyncio.gather(*tasks, return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            logger.warning(f"Pet compat engine failed: {result}")
    score, analysis = _consensus_pet_match(list(results))
    if len(tasks) >= 2 and len(_valid_pet_match_results(list(results))) < 2:
        score = min(score, 74)
        analysis = analysis or "Apenas uma IA conseguiu avaliar; confirme manualmente."
    return score, analysis


def _analyze_photo_compatibility(pet_photo_url, finder_photos_b64: list, characteristics: str | None = None) -> tuple:
    """Compare pet photos with Gemini and OpenAI Vision, using conservative consensus."""
    try:
        if not finder_photos_b64:
            return 0, ""

        reference_urls = _normalize_reference_photo_urls(pet_photo_url)
        if not reference_urls:
            return 0, ""

        finder_photos = [_decode_finder_photo(b64) for b64 in finder_photos_b64[:3]]
        best_score = 0
        best_analysis = ""

        for reference_url in reference_urls:
            try:
                reference = _load_reference_photo(reference_url)
                score, analysis = _run_async(
                    _analyze_reference_against_finders(reference, finder_photos, characteristics)
                )
                if score > best_score:
                    best_score = score
                    best_analysis = analysis
            except Exception as e:
                logger.warning(f"Pet compat reference failed ({reference_url}): {e}")

        return best_score, best_analysis
    except Exception as e:
        logger.error(f"Pet compat analysis failed: {e}")
    return 0, ""


def _case_participant_user_ids(
    db: Session,
    mp: MissingPet,
    *,
    include_finders: bool = True,
    include_followers: bool = True,
    include_region: bool = False,
) -> set[str]:
    """User IDs que 'entraram de forma relevante' num caso de pet sumido e
    devem acompanhar os acontecimentos importantes até o encerramento:
    dono + família + cuidadores (+ finders + followers + região notificada).
    Nunca inclui None/vazio."""
    ids: set[str] = set()
    if mp.user_id:
        ids.add(str(mp.user_id))

    if mp.pet_id:
        try:
            from ..pets.caretaker_models import PetCaretaker
            from ..pets.models import Pet
            pet = db.query(Pet).filter(Pet.id == mp.pet_id).first()
            if pet:
                fam = (
                    db.query(FamilyMember)
                    .join(FamilyGroup, FamilyGroup.id == FamilyMember.group_id)
                    .filter(FamilyGroup.owner_id == str(pet.user_id))
                    .all()
                )
                ids.update(str(m.user_id) for m in fam)
            for c in db.query(PetCaretaker).filter(PetCaretaker.pet_id == mp.pet_id).all():
                ids.add(str(c.user_id))
        except Exception as exc:
            logger.warning(f"case participants (family/caretaker) failed: {exc}")

    if include_finders:
        for r in db.query(FoundReport).filter(FoundReport.missing_pet_id == mp.id).all():
            if r.finder_user_id:
                ids.add(str(r.finder_user_id))

    if include_followers:
        for f in db.query(MissingPetFollower).filter(MissingPetFollower.missing_pet_id == mp.id).all():
            if f.finder_user_id:
                ids.add(str(f.finder_user_id))

    if include_region:
        region_ids = db.query(MissingPetNotification.user_id).filter(
            MissingPetNotification.missing_pet_id == mp.id
        ).all()
        ids.update(str(r[0]) for r in region_ids)

    ids.discard("")
    ids.discard("None")
    return ids


def _push_case(user_ids, payload: dict, *, exclude: set | None = None) -> int:
    """Push para um conjunto de usuários de um caso — uma vez por usuário
    (push_to_user já cobre todos os aparelhos do usuário). Uma única leitura
    de subscriptions para o lote todo, dedup por user_id."""
    excluded = {str(x) for x in (exclude or set())}
    subs_by_user = _load_subscriptions_by_user()
    targets = list({str(u) for u in user_ids} - excluded)
    return sum(1 for _, ok in _parallel_push(targets, payload, subs_by_user) if ok > 0)


def _owner_found_body(score: int | None, minutes_ago: int | None, distance_km: float | None) -> str:
    """Corpo do push ao tutor: relato, nunca o contato do achador (§privacidade)."""
    parts: list[str] = []
    if minutes_ago is not None:
        parts.append("agora mesmo" if minutes_ago < 2 else f"há {minutes_ago} min")
    if distance_km is not None and distance_km >= 0:
        parts.append(f"a {distance_km:.1f} km do último ponto" if distance_km >= 0.1 else "bem perto do último ponto")
    when_where = " · ".join(parts)
    if score is not None:
        tail = f"{score}% — {_compatibility_label(score)}"
    else:
        tail = "Abra o app para ver o relato e confirmar com cuidado."
    return f"{when_where}. {tail}".strip(" .·") + "."


def _found_report_push_payload(
    pet_name: str,
    mp_id: str,
    *,
    score: int | None = None,
    minutes_ago: int | None = None,
    distance_km: float | None = None,
) -> dict:
    emoji = "🔎" if score is None or score >= 90 else "⚠️" if score >= 75 else "❓"
    return {
        "title": f"{emoji} Possível avistamento de {pet_name}",
        "body": _owner_found_body(score, minutes_ago, distance_km),
        "tag": f"found-report-{mp_id}",
        "renotify": True,
        "requireInteraction": True,
        "vibrate": [300, 150, 300, 150, 300],
        "icon": "/icons/icon-192x192.png",
        "data": {"url": "/home"},
    }


def _push_found_report_recipients(
    recipient_user_ids,
    pet_name: str,
    mp_id: str,
    *,
    score: int | None = None,
    minutes_ago: int | None = None,
    distance_km: float | None = None,
    exclude: set | None = None,
) -> None:
    """Push de possível avistamento para quem cuida do pet.

    O achador não recebe o push inicial do próprio avistamento; ele acompanha
    pelo feedback da tela e só volta a receber push quando o tutor decide
    (descarta ou encerra como encontrado)."""
    try:
        if not recipient_user_ids:
            return
        _push_case(
            recipient_user_ids,
            _found_report_push_payload(
                pet_name,
                mp_id,
                score=score,
                minutes_ago=minutes_ago,
                distance_km=distance_km,
            ),
            exclude=exclude,
        )
    except Exception as e:
        logger.error(f"Push aos cuidadores do pet sumido falhou: {e}")


def _analyze_and_save(
    report_id: str,
    mp_photo_url: str,
    finder_photos: list,
    recipient_user_ids,
    pet_name: str,
    mp_id: str,
    characteristics: str | None = None,
    exclude_user_ids: set | None = None,
) -> None:
    """Roda análise de foto em background e salva o score — depois envia push com o resultado."""
    try:
        from ..db import SessionLocal
        score, analysis = _analyze_photo_compatibility(mp_photo_url, finder_photos, characteristics)
        if score <= 0:
            return
        db = SessionLocal()
        try:
            rep = db.query(FoundReport).filter(FoundReport.id == report_id).first()
            if rep:
                rep.compatibility_score = score
                rep.compatibility_analysis = analysis
                db.commit()
        finally:
            db.close()
        # Atualiza a MESMA notificação do avistamento (tag found-report-*) com o
        # % de compatibilidade — não empilha uma segunda notificação em quem cuida.
        try:
            if recipient_user_ids:
                emoji = "🔎" if score >= 90 else "⚠️" if score >= 75 else "❓"
                label = _compatibility_label(score)
                _push_case(recipient_user_ids, {
                    "title": f"{emoji} Possível avistamento de {pet_name}",
                    "body": f"{score}% — {label}. Abra o app para ver o relato e confirmar com cuidado.",
                    "tag": f"found-report-{mp_id}",
                    "renotify": True,
                    "requireInteraction": True,
                    "icon": "/icons/icon-192x192.png",
                    "data": {"url": "/home"},
                }, exclude=exclude_user_ids)
        except Exception as e:
            logger.error(f"Push compatibilidade falhou: {e}")
    except Exception as e:
        logger.error(f"_analyze_and_save error: {e}")


@router.post("/{mp_id}/report-found", status_code=201)
async def report_found(
    mp_id: str,
    body: FoundReportCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Achador registra que encontrou o pet — sem autenticação necessária."""
    _enforce_rate_limit(request, "report-found", max_requests=8, window_seconds=3600)
    # §11: só confiamos no finder_user_id que vem de um token válido. Um id no
    # corpo, sem Authorization, é ignorado (não dá pra verificar).
    finder_user_id = str(current_user.id) if current_user else None
    mp = db.query(MissingPet).filter(MissingPet.id == mp_id, MissingPet.status == "active").first()
    if not mp:
        raise HTTPException(status_code=404, detail="Alerta não encontrado ou pet já foi encontrado")
    if not body.finder_contact.strip():
        raise HTTPException(status_code=400, detail="Contato do achador é obrigatório")
    # Bug real (18/09/2026): esta exigência era incondicional, mas o
    # frontend só oferece a etapa de vídeo quando has_possession=True ("está
    # comigo") — quem só avistou ("visto no local"), ou reportou pelo
    # mini-formulário do PetCard (nunca oferece vídeo), nunca tinha como
    # cumprir isso. Toda tentativa de "Enviar aviso para o tutor" (sem
    # posse) batia nesse 422 sem exceção — o botão "não funcionava" porque
    # o backend rejeitava sempre, silenciosamente pra quem não visse a
    # mensagem de erro.
    if body.has_possession and (not body.finder_video or not body.proof_challenge_id or not body.proof_challenge):
        raise HTTPException(
            status_code=422,
            detail="Para proteger o tutor contra golpes, envie um vídeo curto mostrando o pet antes de notificar.",
        )

    existing = (
        db.query(FoundReport)
        .filter(FoundReport.missing_pet_id == mp_id, FoundReport.finder_contact == body.finder_contact.strip())
        .first()
    )
    if existing:
        updated = False
        risk_flags = []
        if existing.risk_flags:
            try:
                risk_flags = json.loads(existing.risk_flags)
            except Exception:
                risk_flags = []
        dynamic_proof_flags = {
            "no_dynamic_video",
            "missing_dynamic_challenge",
            "invalid_dynamic_challenge",
            "expired_dynamic_challenge",
            "mismatched_dynamic_challenge",
        }
        if body.finder_photos:
            existing.finder_photos = json.dumps(body.finder_photos)
            photo_risk_flags, photo_hashes = _finder_photo_risk_flags(db, body.finder_photos, body.finder_contact.strip())
            risk_flags = sorted(set(risk_flags + photo_risk_flags))
            _store_found_report_photo_fingerprints(db, existing, photo_hashes)
            updated = True
        if body.finder_video:
            finder_video_url = _save_found_report_video(body.finder_video)
            proof_verified, proof_flags = _validate_proof_challenge(
                db,
                mp_id,
                body.proof_challenge_id,
                body.proof_challenge,
                True,
            )
            existing.finder_video_url = finder_video_url
            existing.proof_challenge = (body.proof_challenge or "").strip()[:160] or existing.proof_challenge
            existing.proof_challenge_id = body.proof_challenge_id or existing.proof_challenge_id
            existing.proof_verified = 1 if proof_verified else 0
            risk_flags = [flag for flag in risk_flags if flag not in dynamic_proof_flags]
            risk_flags = sorted(set(risk_flags + proof_flags))
            updated = True
        if body.finder_location:
            existing.finder_location = body.finder_location
            updated = True
        if body.notes:
            existing.notes = body.notes
            updated = True
        if updated:
            existing.risk_flags = json.dumps(risk_flags)
            existing.risk_level = _risk_level_from_flags(risk_flags)
            if finder_user_id and not existing.finder_user_id:
                existing.finder_user_id = finder_user_id
            # Bug real (18/09/2026): se o tutor já tinha dispensado esta
            # linha antes (ex.: um relato mais fraco, só foto), a evidência
            # NOVA que acabou de chegar (vídeo, local, notas) nunca reaparecia
            # no banner de avaliação — dismissed=1 nunca era limpo, e
            # /my-found-reports filtra por dismissed != 1 pra sempre. O
            # tutor recebia o push mas o cartão laranja nunca voltava.
            # Dispensar a versão antiga não deve esconder a versão nova.
            existing.dismissed = 0
            db.commit()
            recipient_ids = _case_participant_user_ids(
                db, mp, include_finders=False, include_followers=False,
            )
            # Em thread própria — não travar a resposta HTTP esperando N
            # web-pushes (mesmo padrão documentado no resto deste módulo;
            # regressão real introduzida ao restaurar este push, corrigida
            # 18/09/2026).
            threading.Thread(
                target=_push_found_report_recipients,
                args=(recipient_ids, mp.pet_name, mp_id),
                kwargs={
                    "score": existing.compatibility_score,
                    "exclude": {finder_user_id} if finder_user_id else set(),
                },
                daemon=True,
            ).start()
        return {
            "id": existing.id,
            "status": "updated_existing_report" if updated else "already_reported",
            "message": "O tutor e quem cuida do pet foram notificados para avaliar." if updated else None,
            **_compatibility_payload(existing.compatibility_score, existing.compatibility_analysis),
            **_risk_payload(existing),
        }

    # Se o frontend já rodou a pré-análise Gemini, reusar o score — evita duas chamadas
    has_pre_score = body.pre_score is not None and body.pre_score > 0
    # Fingerprint/risco de fraude olha as fotos RAW como o achador mandou —
    # isso não muda (é detecção de foto reaproveitada entre golpes, não
    # tem relação com o conteúdo em si). Roda antes e independente da
    # moderação.
    risk_flags, photo_hashes = _finder_photo_risk_flags(db, body.finder_photos or [], body.finder_contact.strip())

    # Moderação obrigatória — quem recebe essas fotos é o tutor de verdade,
    # já fragilizado procurando o pet; só fotos aprovadas chegam até ele.
    # Não bloqueia o relato inteiro por uma foto ruim (pode ser só a prova
    # de que encontrou o pet que importa) — só filtra o que é exibido.
    from ..moderation import ModerationRejected, moderate_upload

    found_report_id = str(uuid.uuid4())
    moderated_photo_keys: list[str] = []
    for raw_b64 in (body.finder_photos or [])[:3]:
        try:
            raw_bytes, _mime = _decode_finder_photo(raw_b64)
        except Exception:
            continue
        try:
            outcome = await moderate_upload(
                raw_bytes,
                context="pet_sighting",
                db=db,
                entity_type="found_report",
                entity_id=found_report_id,
                uploader_user_id=finder_user_id,
                uploader_ip=rate_limiter._get_client_ip(request),
            )
        except ModerationRejected:
            continue
        if outcome.status == "approved":
            moderated_photo_keys.append(outcome.public_url_path)

    finder_video_url = None
    if body.finder_video:
        finder_video_url = _save_found_report_video(body.finder_video)
    proof_verified, proof_flags = _validate_proof_challenge(
        db,
        mp_id,
        body.proof_challenge_id,
        body.proof_challenge,
        bool(finder_video_url),
    )
    risk_flags.extend(proof_flags)
    risk_level = _risk_level_from_flags(risk_flags)

    report = FoundReport(
        id=found_report_id,
        missing_pet_id=mp_id,
        finder_contact=body.finder_contact.strip(),
        finder_location=body.finder_location,
        notes=body.notes,
        finder_photos=json.dumps(moderated_photo_keys) if moderated_photo_keys else None,
        finder_video_url=finder_video_url,
        proof_challenge=(body.proof_challenge or "").strip()[:160] or None,
        proof_challenge_id=body.proof_challenge_id,
        proof_verified=1 if proof_verified else 0,
        finder_user_id=finder_user_id,
        compatibility_score=body.pre_score if has_pre_score else None,
        compatibility_analysis=body.pre_analysis if has_pre_score else None,
        risk_level=risk_level,
        risk_flags=json.dumps(risk_flags),
        created_at=datetime.now(timezone.utc),
    )
    db.add(report)
    _store_found_report_photo_fingerprints(db, report, photo_hashes)

    # Quem enviou um relato passa a acompanhar o caso (recebe o encerramento).
    if finder_user_id:
        exists = (
            db.query(MissingPetFollower)
            .filter(
                MissingPetFollower.missing_pet_id == mp_id,
                MissingPetFollower.finder_user_id == finder_user_id,
            )
            .first()
        )
        if not exists:
            db.add(MissingPetFollower(
                id=str(uuid.uuid4()),
                missing_pet_id=mp_id,
                finder_user_id=finder_user_id,
                finder_contact=body.finder_contact.strip(),
                source="report_found",
                created_at=datetime.now(timezone.utc),
            ))
    db.commit()
    report_id = report.id

    recipient_ids = _case_participant_user_ids(
        db, mp, include_finders=False, include_followers=False,
    )
    excluded_finder_ids = {finder_user_id} if finder_user_id else set()

    # Em thread própria — mesmo motivo do outro ponto de chamada acima.
    threading.Thread(
        target=_push_found_report_recipients,
        args=(recipient_ids, mp.pet_name, mp_id),
        kwargs={
            "score": body.pre_score if has_pre_score else None,
            "exclude": excluded_finder_ids,
        },
        daemon=True,
    ).start()

    if not has_pre_score and body.finder_photos and mp.photo_url:
        # Sem pré-análise — roda Gemini em background e atualiza a notificação.
        threading.Thread(
            target=_analyze_and_save,
            args=(report_id, mp.photo_url, body.finder_photos, recipient_ids, mp.pet_name, mp_id, mp.characteristics, excluded_finder_ids),
            daemon=True,
        ).start()

    return {
        "id": report_id,
        "status": "reported",
        "message": "O tutor e quem cuida do pet foram notificados para avaliar.",
        **_compatibility_payload(body.pre_score if has_pre_score else None, body.pre_analysis if has_pre_score else None),
        "risk_level": risk_level,
    }
