"""
Push Notifications — sistema simples de lembretes push para PETMOL.

Fluxo: usuário define lembrete no sheet → POST /notifications/reminders →
scheduler (1 min) detecta remind_at <= now → envia push via VAPID.
"""
import json
import logging
import re
import uuid
from datetime import datetime, timezone, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from pywebpush import webpush, WebPushException
from sqlalchemy import Boolean, Column, DateTime, Float, Integer, String, Text, UniqueConstraint, or_

from ..db import Base, SessionLocal, engine
from ..user_auth.deps import get_current_user
from ..config import get_settings
from .apns import apns_configured, send_apns
from .fcm import fcm_configured, send_fcm
from ..family.models import FamilyGroup, FamilyMember
from ..pets.access import accessible_pets_query, get_accessible_pet_or_404
from ..pets.caretaker_models import PetCaretaker
from ..pets.models import Pet

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/notifications", tags=["Notifications"])


# ── Push send helper ─────────────────────────────────────────────────────────

def _normalize_subscription(sub: dict) -> dict:
    """Convert flat subscription (old format) to nested keys format (Web Push standard)."""
    if "keys" not in sub and ("p256dh" in sub or "auth" in sub):
        return {
            "endpoint": sub["endpoint"],
            "keys": {
                "p256dh": sub.get("p256dh", ""),
                "auth": sub.get("auth", ""),
            },
        }
    return sub


def _send_push(subscription: dict, payload: dict) -> tuple:
    """Returns (ok: bool, sub_invalid: bool). sub_invalid=True means subscription should be removed."""
    settings = get_settings()
    try:
        webpush(
            subscription_info=_normalize_subscription(subscription),
            data=json.dumps(payload),
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": settings.vapid_claims_email},
        )
        return True, False
    except WebPushException as e:
        status = getattr(e.response, "status_code", None) if e.response else None
        if status in (404, 410):
            logger.warning(f"Subscription expirada/removida ({status}) — será descartada. Body: {getattr(e.response, 'text', '')[:200]}")
            return False, True
        else:
            logger.warning(f"WebPushException ({status}): {e}")
            return False, False
    except Exception as e:
        logger.error(f"_send_push error: {e}")
        return False, False


# ── Reminder model ───────────────────────────────────────────────────────────

_MAX_RETRY = 5

class Reminder(Base):
    __tablename__ = "reminders"

    id          = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id     = Column(String(36), nullable=False, index=True)
    pet_id      = Column(String(36), nullable=True, index=True)
    type        = Column(String(50), nullable=False)
    title       = Column(String(255), nullable=False)
    body        = Column(Text, nullable=True)
    url         = Column(Text, nullable=True)
    remind_at   = Column(DateTime(timezone=True), nullable=False, index=True)
    sent        = Column(Boolean, default=False, nullable=False)
    retry_count = Column(Integer, default=0, nullable=False)
    created_at  = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class MedicationLostNotice(Base):
    """Registro permanente de cada aviso de "remédio não entregue" que o PETMOL
    mandou por e-mail (ao admin e ao tutor). O histórico do mailer vive só na
    memória do serviço e zera a cada deploy — sem esta tabela não há como provar
    depois que o tutor foi avisado. Só registra; não altera nenhum envio."""
    __tablename__ = "medication_lost_notices"

    id          = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id     = Column(String(36), nullable=True, index=True)   # tutor do lembrete
    pet_id      = Column(String(36), nullable=True, index=True)
    audience    = Column(String(10), nullable=False)               # "tutor" | "admin"
    reason      = Column(String(120), nullable=True)
    medications = Column(Text, nullable=True)
    remind_at   = Column(DateTime(timezone=True), nullable=True)
    email_ok    = Column(Boolean, nullable=False, default=False)   # e-mail aceito pelo servidor de envio
    created_at  = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class PushSubscription(Base):
    """Web Push subscription — uma linha por dispositivo/navegador.

    Substituiu o arquivo shared/persistent/push_subscriptions.json (single-
    device por usuário, sujeito a race condition em escritas concorrentes —
    dois POST /subscribe simultâneos podiam colidir no rename do .tmp e
    devolver 500). (user_id, endpoint) é a chave natural de dispositivo: o
    endpoint do Web Push já é único por registro de push do navegador, então
    isso já dá suporte a múltiplos dispositivos por tutor de graça.
    """
    __tablename__ = "push_subscriptions"
    __table_args__ = (UniqueConstraint("user_id", "endpoint", name="uq_push_subscriptions_user_endpoint"),)

    id           = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id      = Column(String(36), nullable=False, index=True)
    endpoint     = Column(Text, nullable=False)
    p256dh       = Column(Text, nullable=False)
    auth         = Column(Text, nullable=False)
    lat          = Column(Float, nullable=True)
    lng          = Column(Float, nullable=True)
    device_id    = Column(String(64), nullable=True)
    created_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_seen_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    disabled_at  = Column(DateTime(timezone=True), nullable=True, index=True)


class NativePushToken(Base):
    """Token de push nativo (FCM/APNs) — dispositivo Android/iOS via o shell
    Capacitor, DISTINTO de PushSubscription (Web Push, endpoint/p256dh/auth).

    Web Push não funciona de forma confiável dentro do WebView nativo do
    Capacitor — daí esta tabela separada em vez de forçar o token nativo nos
    campos de Web Push (que são NOT NULL e não fazem sentido pra esse caso).

    IMPORTANTE: esta tabela só REGISTRA o token — o envio de fato (via
    Firebase Cloud Messaging / Apple Push Notification service, ver
    fcm.py/apns.py) ainda depende de credenciais externas que precisam ser
    configuradas no servidor (FCM_SERVICE_ACCOUNT_JSON_FILE; APNS_AUTH_KEY_P8_FILE
    + APNS_KEY_ID + APNS_TEAM_ID) — e, no caso do Android, o app também
    precisa do google-services.json embutido no build pra sequer gerar um
    token válido pra registrar aqui. Ver docs/MOBILE_RELEASE_CHECKLIST.md
    para o que falta exatamente e quem precisa fazer o quê.
    """
    __tablename__ = "native_push_tokens"
    __table_args__ = (UniqueConstraint("user_id", "token", name="uq_native_push_tokens_user_token"),)

    id           = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id      = Column(String(36), nullable=False, index=True)
    platform     = Column(String(10), nullable=False)  # "ios" | "android"
    token        = Column(Text, nullable=False)
    created_at   = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_seen_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    disabled_at  = Column(DateTime(timezone=True), nullable=True, index=True)
    # Por que foi desativado — "push_invalid_token" (Apple/Google recusou o
    # token = proxy aproximado de desinstalação, pode ser falso positivo em
    # rotação de token), "account_switch" (trocou de conta no mesmo
    # aparelho) ou "manual_unregister" (logout). NULL = desativado antes
    # desta coluna existir (Out/2026) — motivo nunca foi guardado, não dá
    # pra reconstruir retroativamente.
    disabled_reason = Column(String(30), nullable=True)


# Cria as tabelas se não existirem
Base.metadata.create_all(bind=engine, tables=[Reminder.__table__, PushSubscription.__table__, NativePushToken.__table__])


# ── Compat shims (missing_pets/__init__.py e family/utils.py importam estas
# duas funções diretamente, no formato antigo {user_id: {endpoint, keys, lat,
# lng}} de um dispositivo por usuário). Reescrever esses dois módulos pra
# multi-dispositivo fica pra depois — aqui só troca o armazenamento por baixo
# (Postgres em vez do JSON), sem quebrar quem já chama essas funções. Os
# endpoints /subscribe, /unsubscribe, /test e o scheduler abaixo JÁ usam
# PushSubscription diretamente e já suportam múltiplos dispositivos. ─────────

def _load_subscriptions() -> dict:
    db = SessionLocal()
    try:
        rows = (
            db.query(PushSubscription)
            .filter(PushSubscription.disabled_at.is_(None))
            .order_by(PushSubscription.last_seen_at.desc())
            .all()
        )
        result: dict = {}
        for r in rows:
            if r.user_id in result:
                continue  # já tem o dispositivo mais recente deste usuário
            entry = {"endpoint": r.endpoint, "keys": {"p256dh": r.p256dh, "auth": r.auth}}
            if r.lat is not None:
                entry["lat"] = r.lat
            if r.lng is not None:
                entry["lng"] = r.lng
            result[r.user_id] = entry
        return result
    finally:
        db.close()


def _save_subscriptions(subs: dict) -> None:
    """`subs` é tratado como autoritativo: qualquer dispositivo ativo cujo
    user_id não esteja mais em `subs` é desativado. Os chamadores atuais só
    fazem pop() antes de chamar isso (nunca adicionam), então na prática só
    desativa."""
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        active = db.query(PushSubscription).filter(PushSubscription.disabled_at.is_(None)).all()
        for row in active:
            if row.user_id not in subs:
                row.disabled_at = now
        db.commit()
    finally:
        db.close()


# ── Multi-device ────────────────────────────────────────────────────────────
# `_load_subscriptions()` acima colapsa para 1 dispositivo por usuário (herança
# do JSON single-device). Estas funções carregam TODAS as subscriptions ativas,
# uma por dispositivo, e desativam só o dispositivo com subscription inválida —
# sem afetar os outros aparelhos do mesmo usuário.

def _load_subscriptions_by_user() -> dict:
    """{user_id: [ {id, endpoint, keys, lat?, lng?}, ... ]} — todos os
    dispositivos ativos, agrupados por usuário, mais recente primeiro."""
    db = SessionLocal()
    try:
        rows = (
            db.query(PushSubscription)
            .filter(PushSubscription.disabled_at.is_(None))
            .order_by(PushSubscription.last_seen_at.desc())
            .all()
        )
        result: dict = {}
        for r in rows:
            entry = {"id": r.id, "endpoint": r.endpoint, "keys": {"p256dh": r.p256dh, "auth": r.auth}}
            if r.lat is not None:
                entry["lat"] = r.lat
            if r.lng is not None:
                entry["lng"] = r.lng
            result.setdefault(r.user_id, []).append(entry)
        return result
    finally:
        db.close()


def _load_active_native_user_ids() -> set:
    """Ids de usuários com pelo menos 1 device token nativo ativo (iOS ou
    Android). Usado pelos broadcasts (ex.: Pet Sumido) que hoje só olham
    push_subscriptions (Web Push) — sem isso, usuários só-nativos (o app
    publicado, que nunca registra Web Push) nunca entram no envio."""
    if not apns_configured() and not fcm_configured():
        return set()
    db = SessionLocal()
    try:
        rows = (
            db.query(NativePushToken.user_id)
            .filter(NativePushToken.disabled_at.is_(None))
            .distinct()
            .all()
        )
        return {str(r[0]) for r in rows}
    finally:
        db.close()


def _disable_subscriptions_by_id(sub_ids: list) -> None:
    ids = [s for s in (sub_ids or []) if s]
    if not ids:
        return
    db = SessionLocal()
    try:
        db.query(PushSubscription).filter(PushSubscription.id.in_(ids)).update(
            {PushSubscription.disabled_at: datetime.now(timezone.utc)},
            synchronize_session=False,
        )
        db.commit()
    finally:
        db.close()


def _send_push_devices(devices: list, payload: dict) -> tuple:
    """Envia para todos os dispositivos de UM usuário. A falha de um não
    impede os outros. Retorna (dispositivos_ok, [ids_de_subscription_invalida])."""
    ok_count = 0
    invalid_ids: list = []
    for dev in devices or []:
        ok, invalid = _send_push(dev, payload)
        if ok:
            ok_count += 1
        if invalid and dev.get("id"):
            invalid_ids.append(dev["id"])
    return ok_count, invalid_ids


def user_has_active_native_token(user_id: str) -> bool:
    """True se o usuário tem pelo menos 1 device token nativo ativo (iOS ou
    Android) E o canal correspondente (APNs/FCM) está configurado. Nesse
    caso o app NATIVO é o canal — não mandamos também Web Push pro mesmo
    usuário (senão o mesmo lembrete chega 2x: uma pelo app nativo, outra
    pelo PWA/navegador, que pode nem estar logado)."""
    configured_platforms = [p for p, ok in (("ios", apns_configured()), ("android", fcm_configured())) if ok]
    if not configured_platforms:
        return False
    db = SessionLocal()
    try:
        return (
            db.query(NativePushToken.id)
            .filter(
                NativePushToken.user_id == str(user_id),
                NativePushToken.platform.in_(configured_platforms),
                NativePushToken.disabled_at.is_(None),
            )
            .first()
            is not None
        )
    except Exception:
        return False
    finally:
        db.close()


def push_native_ios_to_user(user_id: str, payload: dict) -> int:
    """Envia `payload` (mesmo formato do Web Push: title/body/badge/data)
    para todos os device tokens nativos ativos do usuário — iOS via APNs,
    Android via FCM. No-op por plataforma se o canal correspondente não
    estiver configurado. Desativa tokens inválidos. Retorna quantos
    dispositivos receberam.

    Nome mantido por compatibilidade (vários call sites já usam este nome
    diretamente) mesmo cobrindo os dois canais nativos agora — ver
    fcm.py/apns.py para o "configured" de cada um."""
    senders = {"ios": (apns_configured, send_apns), "android": (fcm_configured, send_fcm)}
    if not any(is_configured() for is_configured, _ in senders.values()):
        return 0
    db = SessionLocal()
    try:
        tokens = (
            db.query(NativePushToken)
            .filter(
                NativePushToken.user_id == str(user_id),
                NativePushToken.platform.in_(list(senders.keys())),
                NativePushToken.disabled_at.is_(None),
            )
            .all()
        )
        ok = 0
        invalid_ids: list = []
        for t in tokens:
            is_configured, send = senders.get(t.platform, (None, None))
            if not is_configured or not send or not is_configured():
                continue
            sent, invalid = send(t.token, payload)
            if sent:
                ok += 1
            if invalid:
                invalid_ids.append(t.id)
        if invalid_ids:
            db.query(NativePushToken).filter(NativePushToken.id.in_(invalid_ids)).update(
                {"disabled_at": datetime.now(timezone.utc), "disabled_reason": "push_invalid_token"},
                synchronize_session=False,
            )
            db.commit()
        return ok
    except Exception as e:
        logger.error(f"push_native_ios_to_user error: {e}")
        return 0
    finally:
        db.close()


def push_to_user(user_id, payload: dict, _subs_by_user: dict | None = None) -> int:
    """Push para TODOS os dispositivos ativos de um usuário — Web Push +
    APNs (iOS nativo). Desativa apenas as subscriptions/tokens inválidos.
    Retorna quantos dispositivos receberam."""
    # App nativo é o canal quando existe — não duplicar via Web Push.
    if user_has_active_native_token(str(user_id)):
        return push_native_ios_to_user(str(user_id), payload)

    by_user = _subs_by_user if _subs_by_user is not None else _load_subscriptions_by_user()
    devices = by_user.get(str(user_id)) or []
    ok_count, invalid_ids = _send_push_devices(devices, payload)
    _disable_subscriptions_by_id(invalid_ids)
    return ok_count


# ── Deep link builder ────────────────────────────────────────────────────────

_TYPE_TO_MODAL = {
    "food":       ("food",      None),
    "medication": ("medication", None),
    "vaccine":    ("vaccines",  None),
    "dewormer":   ("parasites", "dewormer"),
    "flea":       ("parasites", "flea_tick"),
    "collar":     ("parasites", "collar"),
    "grooming":   ("grooming",  None),
}


def _build_deep_link(reminder_type: str, pet_id: Optional[str]) -> str:
    modal, subtype = _TYPE_TO_MODAL.get(reminder_type, ("home", None))
    if modal == "home":
        return "/home"
    params = f"modal={modal}"
    if pet_id:
        params += f"&petId={pet_id}"
    if subtype:
        params += f"&subtype={subtype}"
    return f"/home?{params}"


_TYPE_CONFIG: dict = {
    # ── Produtos: lembrete para COMPRAR ──
    "food": {
        "action_label": "🛒 Comprar ração",
        "action_id": "buy",
        "fallback_body": "Hora de comprar ração. O estoque está acabando!",
    },
    "dewormer": {
        "action_label": "🛒 Comprar vermífugo",
        "action_id": "buy",
        "fallback_body": "Hora de comprar o vermífugo para o seu pet.",
    },
    "flea": {
        "action_label": "🛒 Comprar antipulgas",
        "action_id": "buy",
        "fallback_body": "Hora de comprar o antipulgas para o seu pet.",
    },
    "collar": {
        "action_label": "🛒 Comprar coleira",
        "action_id": "buy",
        "fallback_body": "Hora de comprar a coleira antipulgas para o seu pet.",
    },
    # ── Serviços/ações: lembrete para FAZER ──
    "medication": {
        "action_label": "✅ Registrar dose",
        "action_id": "register",
        "fallback_body": "Hora de dar o medicamento para o seu pet. Toque para registrar a dose.",
    },
    "vaccine": {
        "action_label": "📅 Agendar consulta",
        "action_id": "view",
        "fallback_body": "Hora de levar ao veterinário para a vacina. Agende a consulta!",
    },
    "grooming": {
        "action_label": "📅 Agendar serviço",
        "action_id": "view",
        "fallback_body": "Hora de agendar o banho e/ou tosa no pet shop.",
    },
    "walk": {
        "action_label": "Abrir PETMOL",
        "action_id": "open",
        "fallback_body": "Hora do passeio! Um passeio faz bem para vocês dois.",
    },
}


# ── Scheduler job ────────────────────────────────────────────────────────────

_MED_TYPES = ("medication", "medicacao")
_MED_RETRY_WINDOW = timedelta(hours=2)


def _reminder_minute(remind_at):
    return remind_at.replace(second=0, microsecond=0) if remind_at else remind_at


_QTY = re.compile(r"^\d+([.,]\d+)?(mg|mcg|ml|g|kg|ui)?$", re.IGNORECASE)
_UNIT = {"mg", "mcg", "ml", "g", "kg", "ui"}


def _medication_name(reminder) -> str:
    """Nome curto do remédio para o aviso: 1ª palavra + dosagem
    ("Zelotril 50mg Antibacteriano para Cães…" → "Zelotril 50mg")."""
    m = re.search(r"Hora de dar (.+) para [^.]+\. Toque", reminder.body or "")
    full = ((m.group(1) if m else (reminder.title or "medicação")).replace("💊", "")).strip()
    words = full.split()
    if not words:
        return "medicação"
    out = [words[0]]
    for w in words[1:4]:
        if _QTY.match(w) or (w.lower() in _UNIT and _QTY.match(out[-1])):
            out.append(w)
        else:
            break
    return " ".join(out)[:40]


def _combine_medication_reminders(group, pet_name: Optional[str], pet_sex: Optional[str] = None):
    """Vários remédios do mesmo pet no mesmo horário viram UM aviso que lista
    todos (antes só um chegava e os outros eram descartados como 'duplicados').
    Devolve (title, body) ou None quando há um só remédio."""
    names: list = []
    for r in group:
        n = _medication_name(r)
        if n not in names:
            names.append(n)
    if len(names) < 2:
        return None
    listed = ", ".join(names[:-1]) + " e " + names[-1]
    # "do"/"da" conforme o sexo do pet (bug real reportado por um tutor:
    # título sempre saía "Hora dos remédios do Akira" mesmo ela sendo fêmea
    # — a função só recebia o nome, nunca o sexo, não tinha como acertar).
    article = "da" if pet_sex == "female" else "do"
    title = f"💊 Hora dos remédios{' ' + article + ' ' + pet_name if pet_name else ''}"
    return title, f"Hora de dar: {listed}. Toque para registrar as doses."


def _medication_deep_link(db, group, pet_id: Optional[str]) -> str:
    """Toque no aviso → Medicação já destacando os remédios DESTE aviso."""
    from ..events.models import Event

    ids: list = []
    for r in group:
        title = (r.title or "").replace("💊", "").strip()
        if not title or not r.pet_id:
            continue
        ev = (
            db.query(Event)
            .filter(Event.pet_id == r.pet_id, Event.type.in_(_MED_TYPES), Event.deleted_at.is_(None), Event.title == title)
            .first()
        )
        if ev and ev.id not in ids:
            ids.append(ev.id)
    base = _build_deep_link("medication", pet_id)
    return f"{base}&eventId={','.join(ids)}" if ids else base


def _record_lost_notice(db, group, audience: str, reason: str, ok: bool) -> None:
    """Grava o aviso enviado (ou que falhou) em medication_lost_notices."""
    try:
        first = group[0]
        db.add(MedicationLostNotice(
            user_id=first.user_id, pet_id=first.pet_id, audience=audience, reason=reason[:120],
            medications=", ".join(dict.fromkeys(_medication_name(r) for r in group)),
            remind_at=first.remind_at, email_ok=bool(ok),
        ))
    except Exception as exc:  # o registro nunca derruba o envio
        logger.warning(f"registro de aviso de remédio perdido falhou: {exc}")


def _alert_admin_medication_lost(db, group, reason: str) -> None:
    """Aviso de remédio que NÃO pôde ser entregue ao tutor: NÃO manda mais e-mail na hora
    (enchia a caixa do dono, um e-mail por lembrete). Só grava o registro como PENDENTE
    (audience "admin", email_ok=False) e o resumo diário das 9h
    (medication_lost_digest.send_medication_lost_digest) junta tudo num e-mail só. Para o
    admin, email_ok=True passa a significar "já entrou num resumo enviado"."""
    try:
        _record_lost_notice(db, group, "admin", reason, False)
    except Exception as exc:  # nunca deixa o registro derrubar o envio
        logger.warning(f"registro do alerta de remédio perdido falhou: {exc}")


_BRT_TZ = timezone(timedelta(hours=-3))


def _med_when_brt(first) -> str:
    """Horário previsto do aviso, em Brasília ('21/11 às 18:30'); '' se desconhecido."""
    if not getattr(first, "remind_at", None):
        return ""
    return first.remind_at.astimezone(_BRT_TZ).strftime("%d/%m às %H:%M")


def _tutor_medication_lost_copy(tutor_first: str, pet: str, meds: list, when: str = "") -> tuple:
    """Mesmo tom/estrutura da campanha de ativação push+localização (texto
    original escrito pelo dono, 03/10/2026, em admin/activation_campaign_router.py)
    — só trocando o motivo genérico pelo remédio específico que ficou sem avisar."""
    from html import escape

    if len(meds) > 2:
        med = ", ".join(meds[:-1]) + " e " + meds[-1]
    elif len(meds) == 2:
        med = " e ".join(meds)
    else:
        med = meds[0] if meds else "medicação"
    plural_med = len(meds) > 1
    do_remedio = "dos remédios" if plural_med else "do remédio"
    o_remedio = "os remédios" if plural_med else "o remédio"
    saudacao = f"Oi, {tutor_first}!" if tutor_first else "Oi!"

    subject = f"⚠️ {pet} está sem receber o lembrete de {med}"
    quando = f" ({when}, horário de Brasília)" if when else ""
    aviso = f"Lembrete que não chegou por notificação: hora de dar {med} a {pet}{quando}."
    body_text = (
        f"{saudacao}\n\n"
        f"{aviso}\n\n"
        f"{pet} toma {med} em horário certo — e o PETMOL tentou avisar isso nos "
        "últimos dias, mas o aviso não chegou porque as notificações do app estão "
        "desativadas no seu aparelho.\n\n"
        "Sabemos como é chato receber notificação o "
        "tempo todo só pra vender alguma coisa. Esse não é o nosso caso.\n\n"
        f"Pedimos que você ative as notificações pra não perder a hora certa {do_remedio} "
        f"de {pet} — e também os outros avisos importantes, como vacina e ração.\n\n"
        f"Com as notificações desativadas, {pet} pode ficar sem {o_remedio} na hora "
        "certa sem você nem saber.\n\n"
        'Leva só 10 segundos: abra o PETMOL, toque no seu perfil e depois em "Ativar '
        'notificações".\n\n'
        f"{pet} já tem o mais importante: o seu carinho. Deixe o PETMOL ajudar você a "
        "cuidar dos detalhes.\n\n"
        "Equipe PETMOL"
    )
    pet_html = escape(pet)
    med_html = escape(med)
    body_html = (
        '<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;line-height:1.6;max-width:480px">'
        f"<p>{escape(saudacao)}</p>"
        f'<p style="background:#FFF7E6;border-left:4px solid #F59E0B;padding:10px 12px;border-radius:6px">'
        f"<strong>{escape(aviso)}</strong></p>"
        f"<p>{pet_html} toma <strong>{med_html}</strong> em horário certo — e o PETMOL "
        "tentou avisar isso nos últimos dias, mas o aviso não chegou porque as "
        "notificações do app estão desativadas no seu aparelho.</p>"
        "<p>Sabemos como é chato receber notificação "
        "o tempo todo só pra vender alguma coisa. Esse não é o nosso caso.</p>"
        f"<p><strong>Pedimos que você ative as notificações pra não perder a hora certa "
        f"{do_remedio} de {pet_html}</strong> — e também os outros avisos importantes, "
        "como vacina e ração.</p>"
        f"<p>Com as notificações desativadas, {pet_html} pode ficar sem {o_remedio} na "
        "hora certa sem você nem saber.</p>"
        '<p><strong>Leva só 10 segundos: abra o PETMOL, toque no seu perfil e depois em '
        '"Ativar notificações".</strong></p>'
        f"<p>{pet_html} já tem o mais importante: o seu carinho. Deixe o PETMOL ajudar "
        "você a cuidar dos detalhes. 💛</p>"
        "<p>Equipe PETMOL</p>"
        "</div>"
    )
    return subject, body_text, body_html


def _tutor_medication_missed_copy(tutor_first: str, pet: str, meds: list, when: str = "") -> tuple:
    """Aviso ao tutor quando o push FALHOU na entrega (ele tem aparelho cadastrado, então NÃO
    adianta pedir pra "ativar notificações"): entrega o próprio lembrete por e-mail."""
    from html import escape

    med = ", ".join(meds[:-1]) + " e " + meds[-1] if len(meds) > 1 else (meds[0] if meds else "medicação")
    saudacao = f"Oi, {tutor_first}!" if tutor_first else "Oi!"
    quando = f" ({when}, horário de Brasília)" if when else ""
    subject = f"💊 Hora de dar {med} a {pet}"
    body_text = (
        f"{saudacao}\n\n"
        f"Lembrete: hora de dar {med} a {pet}{quando}.\n\n"
        "A notificação do app não conseguiu chegar até você agora, então mandamos por aqui "
        "para ninguém ficar sem o aviso. Se já deu, é só registrar no PETMOL.\n\n"
        "Equipe PETMOL"
    )
    body_html = (
        '<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;line-height:1.6;max-width:480px">'
        f"<p>{escape(saudacao)}</p>"
        f'<p style="background:#FFF7E6;border-left:4px solid #F59E0B;padding:10px 12px;border-radius:6px">'
        f"<strong>Hora de dar {escape(med)} a {escape(pet)}</strong>{escape(quando)}.</p>"
        "<p>A notificação do app não conseguiu chegar até você agora, então mandamos por aqui "
        "para ninguém ficar sem o aviso. Se já deu, é só registrar no PETMOL.</p>"
        "<p>Equipe PETMOL</p></div>"
    )
    return subject, body_text, body_html


def _notify_tutor_medication_lost(db, group, no_destination: bool = True, reason: str = "sem destino ativo por mais de 2h") -> None:
    """Quando o tutor não tem NENHUM destino de push ativo (reason == "sem
    destino ativo por mais de 2h"), o aviso ao admin sozinho não resolve nada
    — ninguém mexe no aparelho do tutor por ele. Manda um e-mail direto pro
    tutor citando o remédio específico que ficou sem notificação, pedindo pra
    ativar. Pedido do dono (11/10/2026) depois de confirmar via
    /admin/debug/user que 4 tutores reais (contas novas, criadas na mesma
    semana) tinham push_subscriptions=[] e native_push_tokens=[] — nunca
    completaram o registro de notificação, não é o caso de token expirado.
    Só chamada no branch "sem destino ativo"; no branch de hard_fail após
    _MAX_RETRY tentativas o tutor JÁ tem um destino cadastrado (só a entrega
    técnica que falhou), então pedir pra "ativar notificações" seria
    confuso — esse caso continua só no e-mail interno pro admin investigar."""
    try:
        from ..mailer import send_mail
        from ..user_auth.models import User

        first = group[0]
        if not first.user_id:
            return
        tutor = db.query(User).filter(User.id == first.user_id).first()
        if not tutor or not tutor.email:
            return
        pet = db.query(Pet).filter(Pet.id == first.pet_id).first() if first.pet_id else None
        pet_name = getattr(pet, "name", None) or "seu pet"
        meds = list(dict.fromkeys(_medication_name(r) for r in group))
        tutor_first = (tutor.name or "").split(" ")[0] if tutor.name else ""

        when = _med_when_brt(first)
        copy_fn = _tutor_medication_lost_copy if no_destination else _tutor_medication_missed_copy
        subject, body_text, body_html = copy_fn(tutor_first, pet_name, meds, when)
        # Garantia do aviso: tenta 2x antes de desistir; se as duas falharem, fica gravado
        # email_ok=False e o resumo diário das 9h mostra ao dono que o tutor NÃO foi avisado.
        ok = False
        for _ in range(2):
            ok = send_mail(to=tutor.email, subject=subject, body_text=body_text, body_html=body_html)
            if ok:
                break
        _record_lost_notice(db, group, "tutor", reason, ok)
    except Exception as exc:  # nunca deixa o aviso ao tutor derrubar o scheduler
        logger.warning(f"aviso de remédio ao tutor falhou: {exc}")


def _live_medication_pet_titles(db) -> set:
    """(pet_id, título do aviso) de toda medicação viva — não excluída, não
    cancelada/concluída. Um lembrete que não bate com nenhum destes é órfão:
    sobrou de uma medicação já excluída (ou editada e renomeada) e o próprio
    dono nem vê mais na lista — nunca deveria continuar avisando."""
    from ..events.models import Event

    rows = (
        db.query(Event.pet_id, Event.title)
        .filter(Event.type.in_(_MED_TYPES), Event.deleted_at.is_(None), Event.status.notin_(("cancelled", "completed")))
        .all()
    )
    return {(pet_id, f"💊 {(title or '').strip()}") for pet_id, title in rows}


def _grooming_subtype(title: Optional[str]) -> str:
    """'bath_grooming' | 'grooming' | 'bath' | '' — lido do título do lembrete, ignorando emoji e formato antigo."""
    t = (title or "").lower()
    has_bath = "banho" in t
    has_groom = "tosa" in t
    if has_bath and has_groom:
        return "bath_grooming"
    if has_groom:
        return "grooming"
    if has_bath:
        return "bath"
    return ""


def _combine_vaccine_reminders(group: list) -> Optional[tuple]:
    """Várias vacinas do mesmo pet no mesmo minuto viram UM aviso com todos os nomes.
    None quando é uma vacina só (vale o título/texto do próprio lembrete)."""
    names: dict = {}
    for r in group:
        text = (r.title or "").split("Reforço:", 1)[-1].strip()
        for name in text.split(" e "):
            for part in name.split(", "):
                if part.strip():
                    names.setdefault(part.strip().lower(), part.strip())
    if len(names) < 2:
        return None
    ordered = list(names.values())
    joined = ", ".join(ordered[:-1]) + " e " + ordered[-1]
    return (f"💉 Reforço: {joined}", "Hora de agendar o reforço com o veterinário. Confira a data na carteirinha.")


def _vaccine_key(r) -> tuple:
    # Sem o user_id quando há pet: os destinatários saem do pet, então tutor e cuidador não recebem dobrado.
    return (r.pet_id or r.user_id, "vaccine", _reminder_minute(r.remind_at))


def send_due_reminders() -> None:
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        due = (
            db.query(Reminder)
            .filter(Reminder.sent == False, Reminder.remind_at <= now)
            .order_by(Reminder.created_at.desc())  # o mais recente é o "de verdade"
            .all()
        )
        if not due:
            return

        # Auto-cura: lembrete de remédio sem uma medicação viva por trás (ela
        # foi excluída — ou renomeada — depois que o lembrete já existia; a
        # exclusão de evento só marca deleted_at e nunca apagava os lembretes
        # já criados). Consome sem enviar; nunca chega no usuário.
        live_meds = _live_medication_pet_titles(db)
        orphaned = [r for r in due if r.type in _MED_TYPES and (r.pet_id, r.title) not in live_meds]
        if orphaned:
            for r in orphaned:
                r.sent = True
            logger.info(f"[med-orphan] {len(orphaned)} lembrete(s) de remédio já excluído consumido(s) sem enviar")
            due = [r for r in due if r not in orphaned]
            if not due:
                db.commit()
                return

        # Uma query só pra todas as subscriptions ativas, reaproveitada por
        # todos os reminders deste batch (mesmo padrão de antes, só que lendo
        # de push_subscriptions em vez do JSON) — evita N+1.
        active_subs = (
            db.query(PushSubscription)
            .filter(PushSubscription.disabled_at.is_(None))
            .all()
        )
        subs_by_user: dict = {}
        for s in active_subs:
            subs_by_user.setdefault(s.user_id, []).append(s)
        invalid_sub_ids: set = set()

        # Dedup: envia UM push por grupo, marca o resto como enviado (consome
        # os duplicados sem notificar). Para os tipos em que o `type` já é a
        # identidade por pet (ração/vermífugo/antipulgas/coleira/banho-tosa),
        # a chave ignora `remind_at` E `user_id` — não só um lembrete ANTIGO
        # herdado (título/deep-link em formato velho) não pode virar um 2º
        # push junto do novo, como dois lembretes criados por PESSOAS
        # diferentes pro mesmo pet (dono abriu a tela, depois um cuidador
        # também abriu) também não podem. O envio já recalcula os
        # destinatários (dono+cuidadores+família) a partir do pet, então
        # ninguém deixa de ser avisado por causa disso — só evita o mesmo
        # aviso chegando em dobro pra todo mundo.
        # Como `due` vem ordenado por created_at desc, o primeiro visto (=mais
        # recente) é o que dispara.
        _UNIQUE_PER_PET_TYPES = {"food", "dewormer", "flea", "collar", "grooming"}
        seen: set = set()
        medications_enabled = get_settings().medications_enabled

        # Remédios do mesmo pet e horário: um só aviso (o mais recente lidera).
        med_groups: dict = {}
        for r in due:
            if medications_enabled and r.type in _MED_TYPES:
                med_groups.setdefault(
                    (r.user_id, r.pet_id or "", r.type, _reminder_minute(r.remind_at)), []
                ).append(r)
        med_followers: list = []  # (líder, seguidor) — remédios e vacinas
        # Vacinas do mesmo pet no mesmo minuto: idem (antes, uma delas era consumida sem avisar).
        vaccine_groups: dict = {}
        for r in due:
            if r.type == "vaccine":
                vaccine_groups.setdefault(_vaccine_key(r), []).append(r)

        for reminder in due:
            # Medicamentos desativados no PETMOL 1.0 (ver
            # docs/MEDICAMENTOS_DESATIVADOS.md) — pula sem marcar `sent`,
            # a linha fica pendente pra sempre (nada é apagado) e volta a
            # disparar normalmente se medications_enabled=True um dia.
            if not medications_enabled and reminder.type in ("medication", "medicacao"):
                continue
            # Passeio (Rotina do pet): com o interruptor desligado nada é enviado
            # (a linha fica pendente; o job de rotina a limpa).
            if reminder.type == "walk" and not get_settings().routine_walk_enabled:
                continue
            # Banho/tosa: o tutor desativou os lembretes deste pet — não envia (a linha fica pendente).
            if reminder.type == "grooming":
                from ..pets.grooming_routine import grooming_paused
                if grooming_paused(db, reminder.pet_id):
                    continue
            if reminder.type == "grooming":
                # Banho e banho e tosa são ROTINAS DIFERENTES (cada uma com o seu intervalo): um aviso de cada.
                # Só colapsa duplicatas do MESMO subtipo (ex.: o antigo "Tosa: Rex" e o novo "✂️ Tosa: Rex").
                dedup_key = (reminder.pet_id or "", reminder.type, _grooming_subtype(reminder.title))
            elif reminder.type in _UNIQUE_PER_PET_TYPES:
                dedup_key = (reminder.pet_id or "", reminder.type)
            elif reminder.type in _MED_TYPES:
                dedup_key = (reminder.user_id, reminder.pet_id or "", reminder.type, _reminder_minute(reminder.remind_at))
            elif reminder.type == "vaccine":
                dedup_key = _vaccine_key(reminder)
            else:
                dedup_key = (reminder.user_id, reminder.pet_id or "", reminder.type, reminder.remind_at)
            is_duplicate = dedup_key in seen
            seen.add(dedup_key)

            if is_duplicate:
                if reminder.type in _MED_TYPES:
                    # Seguidor: vai junto no aviso do líder e só é dado como
                    # enviado quando o líder for (ver pós-passo abaixo).
                    leader = med_groups[dedup_key][0]
                    med_followers.append((leader, reminder))
                    continue
                if reminder.type == "vaccine":
                    med_followers.append((vaccine_groups[dedup_key][0], reminder))
                    continue
                logger.info(f"Reminder {reminder.id}: duplicado suprimido — marcado como enviado")
                reminder.sent = True
                continue

            recipient_ids = {str(reminder.user_id)}
            pet = None
            if reminder.pet_id:
                pet = db.query(Pet).filter(Pet.id == reminder.pet_id).first()
                if pet:
                    recipient_ids.add(str(pet.user_id))
                    caretakers = db.query(PetCaretaker).filter(PetCaretaker.pet_id == reminder.pet_id).all()
                    recipient_ids.update(str(c.user_id) for c in caretakers)
                    family_members = (
                        db.query(FamilyMember)
                        .join(FamilyGroup, FamilyGroup.id == FamilyMember.group_id)
                        .filter(FamilyGroup.owner_id == str(pet.user_id))
                        .all()
                    )
                    recipient_ids.update(str(m.user_id) for m in family_members)

            recipient_subs = [
                (uid, sub_row)
                for uid in recipient_ids
                for sub_row in subs_by_user.get(uid, [])
            ]
            # apns_configured()/fcm_configured() = pode haver destinatário
            # nativo iOS/Android (os tokens são conferidos por usuário no
            # envio). Sem web nem nenhum canal nativo, não há pra onde
            # mandar — consome o lembrete.
            if not recipient_subs and not apns_configured() and not fcm_configured():
                logger.info(f"Reminder {reminder.id}: sem subscriptions para o pet/user — consumindo")
                if is_duplicate:
                    logger.info(f"Reminder {reminder.id}: duplicado suprimido — marcado como enviado")
                reminder.sent = True
                continue

            deep_url = _build_deep_link(reminder.type, reminder.pet_id)
            if reminder.type in _MED_TYPES:
                deep_url = _medication_deep_link(db, med_groups.get(dedup_key, [reminder]), reminder.pet_id)
            cfg = _TYPE_CONFIG.get(reminder.type, {})
            body = reminder.body or cfg.get("fallback_body", "Toque para ver detalhes no PETMOL.")

            # Se o lembrete tem URL customizada (ex: wa.me), usá-la como destino principal
            custom_url = reminder.url
            is_whatsapp = custom_url and custom_url.startswith("https://wa.me")
            main_url = custom_url if custom_url else deep_url

            if is_whatsapp:
                action_label = "📱 Agendar no WhatsApp"
                action_id = "whatsapp"
            else:
                action_label = cfg.get("action_label", "Abrir PETMOL")
                action_id = cfg.get("action_id", "open")

            title = reminder.title
            if reminder.type in _MED_TYPES:
                combo = _combine_medication_reminders(
                    med_groups.get(dedup_key, [reminder]), getattr(pet, "name", None), getattr(pet, "sex", None)
                )
                if combo:
                    title, body = combo
            elif reminder.type == "vaccine":
                combo = _combine_vaccine_reminders(vaccine_groups[dedup_key])
                if combo:
                    title, body = combo

            payload = {
                "title": title,
                "body": body,
                "icon": cfg.get("icon", "/icons/icon-192x192.png"),
                "badge": cfg.get("badge", "/icons/badge-mono.png"),
                # Banho e banho e tosa têm tags próprias: no Web Push a mesma tag faz o 2º aviso SUBSTITUIR o 1º na tela.
                "tag": (
                    f"petmol-{reminder.type}-{reminder.pet_id or 'x'}-{_grooming_subtype(reminder.title) or 'x'}"
                    if reminder.type == "grooming"
                    else f"petmol-{reminder.type}-{reminder.pet_id or 'x'}"
                ),
                "renotify": True,
                "requireInteraction": True,
                "vibrate": [300, 150, 300, 150, 300],
                "actions": [
                    {"action": action_id, "title": action_label},
                    {"action": "dismiss", "title": "Dispensar"},
                ],
                "data": {
                    "url": main_url,
                    "action_urls": {
                        action_id: main_url,
                        "dismiss": "/home",
                    },
                    "pet_id": reminder.pet_id or "",
                    "type": reminder.type,
                },
            }
            # Quem tem app nativo recebe SÓ pelo canal nativo (APNs/FCM) —
            # nada de Web Push pro mesmo usuário (senão o lembrete chega 2x:
            # app nativo + PWA/navegador, que pode até nem estar logado →
            # cai no /login).
            native_recipient_ids = {
                rid for rid in recipient_ids if user_has_active_native_token(rid)
            }

            ok_count = 0
            hard_fail = False
            for recipient_id, sub_row in recipient_subs:
                if recipient_id in native_recipient_ids:
                    continue  # já vai receber pelo canal nativo abaixo
                sub_dict = {"endpoint": sub_row.endpoint, "keys": {"p256dh": sub_row.p256dh, "auth": sub_row.auth}}
                ok, sub_invalid = _send_push(sub_dict, payload)
                logger.info(
                    f"Reminder {reminder.id} ({reminder.type}) user={recipient_id}: "
                    f"push={'ok' if ok else 'falhou'} retries={reminder.retry_count}"
                )
                if ok:
                    ok_count += 1
                elif sub_invalid:
                    invalid_sub_ids.add(sub_row.id)
                else:
                    hard_fail = True

            # Push nativo iOS (APNs).
            for rid in native_recipient_ids:
                ok_count += push_native_ios_to_user(rid, payload)

            if ok_count == 0 and not hard_fail and reminder.type in _MED_TYPES:
                # Ninguém pra receber agora (sem token/assinatura ativa): não
                # descarta o lembrete de remédio na hora — tenta de novo por
                # até 2h (ex.: token nativo ainda registrando).
                idade = datetime.utcnow() - reminder.remind_at.replace(tzinfo=None)
                if idade < _MED_RETRY_WINDOW:
                    logger.info(f"Reminder {reminder.id}: sem destino ativo — mantido pra tentar de novo")
                else:
                    reminder.sent = True
                    group = med_groups.get(dedup_key, [reminder])
                    _alert_admin_medication_lost(db, group, "sem destino ativo por mais de 2h")
                    _notify_tutor_medication_lost(db, group)
            elif ok_count > 0 or not hard_fail:
                reminder.sent = True
            else:
                reminder.retry_count = (reminder.retry_count or 0) + 1
                if reminder.retry_count >= _MAX_RETRY:
                    logger.warning(f"Reminder {reminder.id}: desistindo após {_MAX_RETRY} tentativas")
                    reminder.sent = True
                    if reminder.type in _MED_TYPES:
                        _lost_group = med_groups.get(dedup_key, [reminder])
                        _lost_reason = f"falha de envio após {_MAX_RETRY} tentativas"
                        _alert_admin_medication_lost(db, _lost_group, _lost_reason)
                        _notify_tutor_medication_lost(db, _lost_group, no_destination=False, reason=_lost_reason)

        for leader, follower in med_followers:
            follower.sent = bool(leader.sent)

        if invalid_sub_ids:
            now2 = datetime.now(timezone.utc)
            db.query(PushSubscription).filter(PushSubscription.id.in_(invalid_sub_ids)).update(
                {"disabled_at": now2}, synchronize_session=False,
            )
        db.commit()

    except Exception as e:
        logger.error(f"send_due_reminders error: {e}")
        db.rollback()
    finally:
        db.close()


# ── Schemas ──────────────────────────────────────────────────────────────────

class SubscribeRequest(BaseModel):
    subscription: dict
    lat: Optional[float] = None
    lng: Optional[float] = None
    device_id: Optional[str] = None


class UnsubscribeRequest(BaseModel):
    # Endpoint do dispositivo a desativar. None (corpo vazio, cliente antigo
    # em cache) desativa TODOS os dispositivos do usuário — mesmo
    # comportamento que o arquivo JSON tinha antes (só suportava um
    # dispositivo por usuário de qualquer forma).
    endpoint: Optional[str] = None


class RegisterNativeDeviceRequest(BaseModel):
    platform: str  # "ios" | "android"
    token: str


class UnregisterNativeDeviceRequest(BaseModel):
    token: Optional[str] = None


class ReminderIn(BaseModel):
    pet_id:    Optional[str] = None
    type:      str
    title:     str
    body:      Optional[str] = None
    url:       Optional[str] = None
    remind_at: str  # ISO 8601


class ReminderOut(BaseModel):
    id:         str
    pet_id:     Optional[str]
    type:       str
    title:      str
    body:       Optional[str]
    remind_at:  str
    sent:       bool
    created_at: str

    class Config:
        from_attributes = True


# ── Endpoints ────────────────────────────────────────────────────────────────

@router.get("/vapid-public-key")
def get_vapid_public_key():
    settings = get_settings()
    return {"publicKey": settings.vapid_public_key}


# ── Diagnóstico do fluxo de push nativo (temporário, sem auth) ────────────
# O app posta aqui em cada passo da ativação de notificação; a gente lê o
# resultado via GET sem precisar de Web Inspector nem print da tela. Guarda
# só os últimos 40 na memória do processo. REMOVER quando o push estiver ok.
_NATIVE_DIAG: list = []


@router.post("/native-diag")
async def native_diag(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    entry = {
        "at": datetime.now(timezone.utc).isoformat(),
        # IP deliberadamente NÃO guardado (dado pessoal); o user-agent basta para o diagnóstico.
        "ua": request.headers.get("user-agent", "")[:200],
        "data": body if isinstance(body, dict) else {"raw": str(body)[:500]},
    }
    _NATIVE_DIAG.append(entry)
    del _NATIVE_DIAG[:-40]
    logger.warning("NATIVE-DIAG %s", json.dumps(entry, ensure_ascii=False)[:600])
    return {"ok": True}


def _native_diag_guard(request: Request):
    """Só administrador (login ou chave de leitura) lê o diagnóstico — antes era público. Imports tardios
    para não criar ciclo com o pacote admin."""
    from ..admin.deps import get_current_admin_or_readonly_key
    from ..user_auth.router import COOKIE_NAME
    db = SessionLocal()
    try:
        return get_current_admin_or_readonly_key(
            db=db,
            authorization=request.headers.get("authorization"),
            cookie_token=request.cookies.get(COOKIE_NAME),
            x_admin_api_key=request.headers.get("x-admin-api-key"),
        )
    finally:
        db.close()


@router.get("/native-diag")
def native_diag_dump(_admin=Depends(_native_diag_guard)):
    return {"count": len(_NATIVE_DIAG), "entries": _NATIVE_DIAG[-40:]}


# ── Plano B da campanha de link: "abriu o app → abre o produto" ──────────────────────────────────────────────
# O toque na notificação sempre acorda o PETMOL; se a abertura direta da loja falhar, o app pergunta aqui, ao abrir, se há um
# link de campanha enviado a este tutor há pouco e ainda não aberto, e abre a loja sozinho.
PENDING_LINK_WINDOW = timedelta(minutes=30)


@router.get("/pending-link")
def pending_campaign_link(current_user=Depends(get_current_user)):
    from sqlalchemy import func, exists
    from ..admin.push_campaigns import PushCampaign, PushCampaignRecipient, PushLinkOpen
    uid = str(current_user.id)
    since = datetime.now(timezone.utc) - PENDING_LINK_WINDOW
    when = func.coalesce(PushCampaignRecipient.finished_at, PushCampaignRecipient.attempted_at)
    db = SessionLocal()
    try:
        opened = exists().where(PushLinkOpen.user_id == uid, PushLinkOpen.batch_id == PushCampaignRecipient.batch_id)
        row = (db.query(PushCampaignRecipient.batch_id, PushCampaign.id, PushCampaign.product_url, PushCampaign.product_title)
               .join(PushCampaign, PushCampaign.id == PushCampaignRecipient.campaign_id)
               .filter(PushCampaignRecipient.user_id == uid, PushCampaignRecipient.state == "accepted", when >= since,
                       PushCampaign.product_url.is_not(None), ~opened)
               .order_by(when.desc()).first())
        if not row:
            return {"pending": None}
        return {"pending": {"batch_id": row[0], "campaign_id": row[1], "url": row[2], "title": row[3]}}
    finally:
        db.close()


class ConsumeLinkRequest(BaseModel):
    batch_id: str
    via: Optional[str] = None


@router.post("/pending-link/consume")
def consume_pending_link(body: ConsumeLinkRequest, current_user=Depends(get_current_user)):
    from ..admin.push_campaigns import PushLinkOpen
    uid = str(current_user.id)
    db = SessionLocal()
    try:
        if not db.query(PushLinkOpen.id).filter(PushLinkOpen.user_id == uid, PushLinkOpen.batch_id == body.batch_id[:36]).first():
            db.add(PushLinkOpen(user_id=uid, batch_id=body.batch_id[:36], via=(body.via or "")[:12] or None))
            try:
                db.commit()
            except Exception:
                db.rollback()          # corrida: já registrado por outro pedido
        return {"ok": True}
    finally:
        db.close()


def _user_never_had_push(db, user_id: str) -> bool:
    """True se o tutor nunca teve NENHUM aparelho de push (ativo ou não) — evita "ativou" falso
    por troca de token/aparelho de quem já tinha notificação."""
    has_web = db.query(PushSubscription.id).filter(PushSubscription.user_id == user_id).first() is not None
    has_native = db.query(NativePushToken.id).filter(NativePushToken.user_id == user_id).first() is not None
    return not (has_web or has_native)


def _notify_push_enabled_safe(user_id: str) -> None:
    try:
        from ..admin_alerts import notify_push_enabled
        notify_push_enabled(user_id)
    except Exception:
        pass


@router.post("/subscribe")
def subscribe(body: SubscribeRequest, current_user=Depends(get_current_user)):
    sub_data = _normalize_subscription(body.subscription)
    endpoint = sub_data.get("endpoint")
    keys = sub_data.get("keys") or {}
    if not endpoint or not keys.get("p256dh") or not keys.get("auth"):
        raise HTTPException(status_code=400, detail="subscription incompleta (endpoint/keys)")

    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        user_id = str(current_user.id)
        device_id = (body.device_id or "").strip()[:64] or None
        existing = (
            db.query(PushSubscription)
            .filter(PushSubscription.user_id == user_id, PushSubscription.endpoint == endpoint)
            .first()
        )
        if existing:
            existing.p256dh = keys["p256dh"]
            existing.auth = keys["auth"]
            existing.lat = round(body.lat, 3) if body.lat is not None else None
            existing.lng = round(body.lng, 3) if body.lng is not None else None
            existing.last_seen_at = now
            existing.disabled_at = None
            if device_id:
                existing.device_id = device_id
        else:
            first_ever_push = _user_never_had_push(db, user_id)
            db.add(PushSubscription(
                user_id=user_id, endpoint=endpoint,
                p256dh=keys["p256dh"], auth=keys["auth"],
                lat=round(body.lat, 3) if body.lat is not None else None,
                lng=round(body.lng, 3) if body.lng is not None else None, device_id=device_id,
                created_at=now, last_seen_at=now,
            ))

        # Anti-duplicata: o cliente re-inscreve a cada abertura do app. Se
        # há OUTRAS subscriptions ativas do mesmo usuário para o mesmo
        # aparelho (mesmo device_id) ou que não dão sinal há > 24h (endpoint
        # rotacionado / PWA desinstalada), desativa — senão o mesmo celular
        # recebe o push 2x.
        stale_cutoff = now - timedelta(hours=24)
        cleanup = db.query(PushSubscription).filter(
            PushSubscription.user_id == user_id,
            PushSubscription.endpoint != endpoint,
            PushSubscription.disabled_at.is_(None),
        )
        if device_id:
            cleanup = cleanup.filter(
                (PushSubscription.device_id == device_id)
                | (PushSubscription.last_seen_at < stale_cutoff)
            )
        else:
            cleanup = cleanup.filter(PushSubscription.last_seen_at < stale_cutoff)
        cleanup.update({PushSubscription.disabled_at: now}, synchronize_session=False)

        # Bug real (18/09/2026, "uma conta disparando na outra"): o endpoint
        # do Web Push é do NAVEGADOR/instalação, não da conta. Se a conta A
        # se inscreveu neste mesmo aparelho antes e depois alguém troca pra
        # conta B no mesmo navegador/app, a linha antiga (user_id=A,
        # endpoint=E) nunca era desativada — A continuava "ativo" nesse
        # endpoint pra sempre, então um lembrete/alerta de A empurrava push
        # pro aparelho que agora está logado como B. Um endpoint só pode
        # estar ativo pra UMA conta por vez: desativa qualquer outra conta
        # que ainda esteja "dona" deste mesmo endpoint.
        db.query(PushSubscription).filter(
            PushSubscription.endpoint == endpoint,
            PushSubscription.user_id != user_id,
            PushSubscription.disabled_at.is_(None),
        ).update({PushSubscription.disabled_at: now}, synchronize_session=False)

        db.commit()

        if not existing and first_ever_push:
            _notify_push_enabled_safe(user_id)

        # Alerta atrasado de Pet Sumido: se este usuário estava deslogado
        # quando um alerta da região saiu, ele nunca recebeu o push. Agora que
        # (re)inscreveu com localização, manda o que ficou faltando (1x, async).
        if body.lat is not None and body.lng is not None:
            try:
                from ..missing_pets import catch_up_missing_pet_alerts_async
                catch_up_missing_pet_alerts_async(user_id, body.lat, body.lng)
            except Exception:
                pass

        return {"status": "subscribed"}
    finally:
        db.close()


@router.delete("/subscribe")
def unsubscribe(body: Optional[UnsubscribeRequest] = None, current_user=Depends(get_current_user)):
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        q = db.query(PushSubscription).filter(PushSubscription.user_id == str(current_user.id))
        if body and body.endpoint:
            q = q.filter(PushSubscription.endpoint == body.endpoint)
        q.update({"disabled_at": now}, synchronize_session=False)
        db.commit()
        return {"status": "unsubscribed"}
    finally:
        db.close()


@router.post("/native-device")
def register_native_device(body: RegisterNativeDeviceRequest, current_user=Depends(get_current_user)):
    """Registra/atualiza o token de push nativo (FCM/APNs) do dispositivo
    atual. Não envia notificação nenhuma sozinho — só guarda o token para
    quando o envio nativo estiver disponível (ver NativePushToken). Nunca
    loga o valor do token, só metadados (plataforma, contagem)."""
    if body.platform not in ("ios", "android"):
        raise HTTPException(status_code=400, detail="platform deve ser 'ios' ou 'android'")
    if not body.token or not body.token.strip():
        raise HTTPException(status_code=400, detail="token vazio")

    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        user_id = str(current_user.id)
        existing = (
            db.query(NativePushToken)
            .filter(NativePushToken.user_id == user_id, NativePushToken.token == body.token)
            .first()
        )
        if existing:
            existing.platform = body.platform
            existing.last_seen_at = now
            existing.disabled_at = None
            existing.disabled_reason = None
        else:
            first_ever_push = _user_never_had_push(db, user_id)
            db.add(NativePushToken(
                user_id=user_id, platform=body.platform, token=body.token,
                created_at=now, last_seen_at=now,
            ))

        # Mesmo bug do /subscribe (Web Push) acontece aqui: o token
        # nativo (FCM/APNs) é do APARELHO, não da conta. Trocar de conta
        # no mesmo celular sem isso deixava a conta antiga "dona" do token
        # pra sempre -- ela continuava recebendo os pushes desse aparelho
        # mesmo depois de outra conta logar nele.
        db.query(NativePushToken).filter(
            NativePushToken.token == body.token,
            NativePushToken.user_id != user_id,
            NativePushToken.disabled_at.is_(None),
        ).update(
            {NativePushToken.disabled_at: now, NativePushToken.disabled_reason: "account_switch"},
            synchronize_session=False,
        )

        db.commit()
        if not existing and first_ever_push:
            _notify_push_enabled_safe(user_id)
        return {"status": "registered"}
    finally:
        db.close()


@router.delete("/native-device")
def unregister_native_device(body: Optional[UnregisterNativeDeviceRequest] = None, current_user=Depends(get_current_user)):
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        q = db.query(NativePushToken).filter(NativePushToken.user_id == str(current_user.id))
        if body and body.token:
            q = q.filter(NativePushToken.token == body.token)
        q.update({"disabled_at": now, "disabled_reason": "manual_unregister"}, synchronize_session=False)
        db.commit()
        return {"status": "unregistered"}
    finally:
        db.close()


@router.post("/test")
def test_push(current_user=Depends(get_current_user)):
    payload = {"title": "🐾 Teste PETMOL", "body": "Push funcionando!", "tag": "test",
               "data": {"url": "/home"}}
    db = SessionLocal()
    try:
        # Se o usuário tem remédio em tratamento, o teste manda o toque para a
        # Medicação: assim dá pra provar, na hora, o caminho completo
        # (aviso → toque → sheet) sem esperar o horário de uma dose real.
        from ..events.models import Event
        meds = (
            db.query(Event)
            .filter(
                Event.user_id == str(current_user.id),
                Event.type.in_(("medicacao", "medication")),
                Event.deleted_at.is_(None),
                Event.status.notin_(("cancelled", "completed")),
            )
            .order_by(Event.scheduled_at.desc())
            .limit(3)
            .all()
        )
        med = meds[0] if meds else None
        if med is not None:
            pet = db.query(Pet).filter(Pet.id == med.pet_id).first()
            url = f"/home?modal=medication&petId={med.pet_id}&eventId={','.join(m.id for m in meds if m.pet_id == med.pet_id)}"
            payload = {
                "title": "🐾 Teste PETMOL",
                "body": f"Toque para abrir a Medicação{' de ' + pet.name if pet else ''}.",
                "tag": "test",
                "data": {"url": url, "action_urls": {"open": url}, "pet_id": med.pet_id, "type": "medication"},
            }
        subs = (
            db.query(PushSubscription)
            .filter(PushSubscription.user_id == str(current_user.id), PushSubscription.disabled_at.is_(None))
            .all()
        )
        native_ok = push_native_ios_to_user(str(current_user.id), payload)

        if not subs and native_ok == 0:
            # Nenhum canal: sem sub Web e (canal nativo off OU sem token).
            native_token = (
                db.query(NativePushToken.platform)
                .filter(
                    NativePushToken.user_id == str(current_user.id),
                    NativePushToken.disabled_at.is_(None),
                )
                .first()
            )
            if native_token:
                platform = native_token[0]
                is_configured = apns_configured() if platform == "ios" else fcm_configured()
                if not is_configured:
                    raise HTTPException(
                        status_code=503,
                        detail=f"Push nativo {'iOS' if platform == 'ios' else 'Android'} ainda não está ativo no servidor",
                    )
            raise HTTPException(status_code=404, detail="Sem dispositivo registrado para este usuário")

        any_ok = native_ok > 0
        for s in subs:
            ok, _ = _send_push(
                {"endpoint": s.endpoint, "keys": {"p256dh": s.p256dh, "auth": s.auth}},
                payload,
            )
            any_ok = any_ok or ok
        if not any_ok:
            raise HTTPException(status_code=502, detail="Falha ao enviar push")
        return {"status": "sent"}
    finally:
        db.close()


@router.get("/reminders", response_model=List[ReminderOut])
def list_reminders(current_user=Depends(get_current_user)):
    """Lembretes do usuário — os que ele criou, MAIS os de qualquer pet ao
    qual ele tem acesso (dono, cuidador convidado ou família). Sem isso, um
    cuidador que edita um lembrete criado pelo tutor (ou vice-versa) nunca
    encontra o antigo pra cancelar: cada edição vira um lembrete "fantasma"
    duplicado, com a data velha, além do novo."""
    db = SessionLocal()
    try:
        accessible_pet_ids = [
            p.id for p in accessible_pets_query(db, str(current_user.id)).all()
        ]
        rows = (
            db.query(Reminder)
            .filter(
                Reminder.sent == False,
                or_(
                    Reminder.user_id == str(current_user.id),
                    Reminder.pet_id.in_(accessible_pet_ids),
                ),
            )
            .order_by(Reminder.remind_at)
            .all()
        )
        return [
            ReminderOut(
                id=r.id, pet_id=r.pet_id, type=r.type, title=r.title, body=r.body,
                remind_at=r.remind_at.isoformat(), sent=r.sent,
                created_at=r.created_at.isoformat(),
            )
            for r in rows
        ]
    finally:
        db.close()


@router.post("/reminders", response_model=ReminderOut)
def create_reminder(body: ReminderIn, current_user=Depends(get_current_user)):
    db = SessionLocal()
    try:
        if body.pet_id:
            get_accessible_pet_or_404(db, str(current_user.id), body.pet_id)
        remind_at = datetime.fromisoformat(body.remind_at.replace("Z", "+00:00"))
        r = Reminder(
            user_id=str(current_user.id),
            pet_id=body.pet_id,
            type=body.type,
            title=body.title,
            body=body.body,
            url=body.url,
            remind_at=remind_at,
        )
        db.add(r)
        db.commit()
        db.refresh(r)
        return ReminderOut(
            id=r.id, pet_id=r.pet_id, type=r.type, title=r.title, body=r.body,
            remind_at=r.remind_at.isoformat(), sent=r.sent,
            created_at=r.created_at.isoformat(),
        )
    finally:
        db.close()


@router.delete("/reminders/{reminder_id}")
def delete_reminder(reminder_id: str, current_user=Depends(get_current_user)):
    db = SessionLocal()
    try:
        r = db.query(Reminder).filter(Reminder.id == reminder_id).first()
        if not r:
            raise HTTPException(status_code=404, detail="Lembrete não encontrado")
        # Dono do lembrete sempre pode apagar. Senão, só se o lembrete for de
        # um pet ao qual o usuário atual tem acesso (dono/cuidador/família) —
        # é o caso de um cuidador cancelando um lembrete que o tutor criou.
        allowed = str(r.user_id) == str(current_user.id)
        if not allowed and r.pet_id:
            try:
                get_accessible_pet_or_404(db, str(current_user.id), r.pet_id)
                allowed = True
            except HTTPException:
                allowed = False
        if not allowed:
            raise HTTPException(status_code=404, detail="Lembrete não encontrado")
        db.delete(r)
        db.commit()
        return {"status": "deleted"}
    finally:
        db.close()
