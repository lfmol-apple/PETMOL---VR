"""
PETMOL Health Module - API Router

Health endpoints with authentication and pet ownership validation.
Integrates with existing backend structure.
"""
import json
import logging
import unicodedata

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..user_auth.models import User
from ..user_auth.deps import get_current_user
from ..pets.access import get_accessible_pet_or_404
from ..pets.models import Pet
from ..pets.vaccine_models import VaccineRecord
from ..events.models import Event
from ..product_catalog_lookup import ProductCatalog, normalize_gtin
from .models import FeedingAdjustment, FeedingHistory, FeedingPlan, FeedingRepurchaseIntent
from .repurchase_reminder import mark_resolved as _mark_repurchase_resolved
from .catalog import VACCINE_CATALOG, COUNTRY_CONFIG, lookup_vaccine_code
from .schemas import (
    BulkConfirmRequest,
    BulkConfirmResponse,
    VaccineResponse,
    VaccinePayload,
    AlertsSummary,
    HealthSnapshotResponse,
    SnapshotAlerts,
    FeedingPlanCreateRequest,
    FeedingPlanResponse,
    FeedingPlanData,
    FeedingEstimate,
    FeedingPlanItemData,
    FeedingPlanItemPayload,
    FeedingSnapshot,
    CountriesResponse,
    CountryInfo,
    VaccineCodeInfo,
)
from .services import (
    calculate_food_stock_estimates,
    is_food_stock_low,
    calculate_days_until_out,
)

# Health v1 routes are defined under /health and mounted with + without "/api"
# in main.py to support proxy variations (/api prefix stripped or preserved).
logger = logging.getLogger(__name__)

router = APIRouter(prefix="/health", tags=["health"])


# ============================================================================
# Helper Functions
# ============================================================================

def _check_pet_ownership(pet_id: str, user: User, db: Session) -> Pet:
    """Validate that pet is owned by or shared with current user."""
    return get_accessible_pet_or_404(db, user.id, pet_id)


# --- Puppy/kitten age-gated protocol (WSAVA 2024 guidelines) -----------------
# Puppies/kittens need a core-vaccine series every 2-4 weeks starting around
# 6-8 weeks of age, with the FINAL dose at 16+ weeks — maternal antibodies
# block the vaccine from taking effect reliably before then, so a flat
# annual/catalog interval (built for adults) is wrong for this whole stage.
# One more booster at 26+ weeks is recommended to immunise the minority of
# animals still under antibody interference at their 16-week dose. Source:
# WSAVA Vaccination Guidelines Group, 2024
# (https://wsava.org/wp-content/uploads/2024/04/WSAVA-Vaccination-guidelines-2024.pdf).
#
# This is a SUGGESTION, not a mandate — the tutor (and vet) can always
# override next_due_on manually; see the priority order in
# bulk_confirm_vaccines below. Only applies when we actually know the pet's
# birth date; falls through to the normal catalog/fallback logic for adult
# pets or when birth date is unknown (e.g. an adopted adult with no reliable
# history).
PUPPY_SERIES_CUTOFF_DAYS = 16 * 7   # 112 — keep boosting until 16+ weeks old
PUPPY_BOOSTER_CUTOFF_DAYS = 26 * 7  # 182 — one more booster at 26+ weeks old
PUPPY_SERIES_INTERVAL_DAYS = 21     # 3 weeks — common BR practice (e.g. V10 ~45/65/90d), within WSAVA's 2-4 week range; always editable by the tutor


# Vacinas que NÃO seguem a série de filhote: dose única e reforço anual (raiva) ou esquema próprio. Aplicar a série de 3 em 3 semanas
# (ou o "reforço de 26 semanas") nelas gera datas sem sentido — ex.: antirrábica dada com 17 semanas "vencia" na semana 26, embora
# valha até 1 ano depois. Caso real (Zara, nov/2026): todas apareciam vencidas, mas estavam em dia.
_NON_SERIES_VACCINE_WORDS = ("raiva", "antirrab", "rabies", "bordetella", "tosse", "influenza", "gripe", "giardia", "leishmani", "fiv", "felv")


def _vaccine_follows_puppy_series(display_name: Optional[str]) -> bool:
    n = unicodedata.normalize("NFKD", (display_name or "").lower())
    n = "".join(c for c in n if not unicodedata.combining(c))
    return not any(w in n for w in _NON_SERIES_VACCINE_WORDS)


def _puppy_protocol_next_dose(pet_birth_date: Optional[date], applied_date: datetime, display_name: Optional[str] = None,
                              today: Optional[date] = None) -> Optional[datetime]:
    """Returns a suggested next-dose date if this vaccine was given while the
    pet was still in its puppy/kitten core-vaccine window, else None (meaning:
    use the normal adult catalog/fallback logic instead).

    Duas travas contra "vencida" que não existe:
    - só vale para vacinas de SÉRIE (polivalente etc.), nunca antirrábica/bordetella/gripe/giárdia/leishmaniose;
    - se a sugestão já está no PASSADO (o tutor está registrando uma dose antiga), ela não vale: a data viraria "vencida" no mesmo dia
      do cadastro sem o tutor ter perdido nada. Cai no intervalo normal contado da aplicação."""
    if not pet_birth_date:
        return None
    if not _vaccine_follows_puppy_series(display_name):
        return None
    age_days = (applied_date.date() - pet_birth_date).days
    if age_days < 0 or age_days >= PUPPY_BOOSTER_CUTOFF_DAYS:
        return None
    if age_days < PUPPY_SERIES_CUTOFF_DAYS:
        suggestion = applied_date + timedelta(days=PUPPY_SERIES_INTERVAL_DAYS)
    else:
        # 16-26 weeks old: this dose is at/around the "final" series dose —
        # suggest the 26-week safety booster, floored so it's never sooner than
        # a normal series gap even if already close to 26 weeks at this dose.
        booster_date = datetime.combine(pet_birth_date, datetime.min.time()) + timedelta(days=PUPPY_BOOSTER_CUTOFF_DAYS)
        floor_date = applied_date + timedelta(days=14)
        suggestion = max(booster_date, floor_date)
    if suggestion.date() < (today or date.today()):
        return None
    return suggestion


def _vaccine_record_to_response(record: VaccineRecord) -> VaccineResponse:
    """Convert ORM VaccineRecord to response schema."""
    # Resolve canonical_name from catalog if vaccine_code is known
    canonical_name: Optional[str] = None
    if record.vaccine_code and record.vaccine_code in VACCINE_CATALOG:
        entry = VACCINE_CATALOG[record.vaccine_code]
        canon_country = record.country_code or "BR"
        canonical_name = entry.display_name.get(canon_country) or entry.display_name.get("BR") or record.vaccine_code

    return VaccineResponse(
        id=record.id,
        vaccine_code=record.vaccine_code,
        country_code=record.country_code,
        code=record.vaccine_code,            # backward-compat alias
        canonical_name=canonical_name,
        display_name=record.vaccine_name,
        brand=None,
        dose_number=record.dose_number,
        applied_on=record.applied_date.date().isoformat(),
        next_due_on=record.next_dose_date.date().isoformat() if record.next_dose_date else None,
        next_due_source=record.next_due_source or "unknown",
        notes=record.notes,
        source=record.source or "manual",
        confirmed_by_user=True,
        is_confirmed=bool(getattr(record, "is_confirmed", True)),
        record_type=record.record_type or "confirmed_application",
        alert_days_before=record.alert_days_before,
        reminder_date=record.reminder_date.isoformat() if getattr(record, "reminder_date", None) else None,
        reminder_time=record.reminder_time,
        reminder_enabled=getattr(record, "reminder_enabled", False),
    )


def _parse_feeding_date(value: Optional[str], field_name: str) -> Optional[date]:
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid date format for {field_name}. Use YYYY-MM-DD",
        ) from exc


def _parse_optional_local_date(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    return datetime.strptime(value, "%Y-%m-%d").date()


def _coerce_duration_days(value: Any) -> Optional[int]:
    try:
        duration = int(value)
    except (TypeError, ValueError):
        return None
    return duration if duration > 0 else None


def _derive_duration_days(start: Optional[date], end: Optional[date]) -> Optional[int]:
    if not start or not end or end <= start:
        return None
    return (end - start).days


def _resolve_product_id(db: Session, barcode: Optional[str]) -> Optional[int]:
    """Resolve barcode -> products_catalog.id, se já catalogado.

    Nunca cria/consulta provedor externo aqui (esse trabalho é do fluxo de
    escaneamento, product_catalog_lookup.lookup_product_by_gtin) — só
    reaproveita o que já foi resolvido antes. Sem match, product_id fica
    None (não bloqueia o item, o barcode cru continua salvo em items_json).
    """
    if not barcode:
        return None
    gtin_normalized = normalize_gtin(barcode)
    if not gtin_normalized:
        return None
    product = db.scalar(select(ProductCatalog).where(ProductCatalog.barcode_normalized == gtin_normalized))
    return product.id if product else None


def _normalize_feeding_items_from_request(db: Session, request: FeedingPlanCreateRequest) -> List[Dict[str, Any]]:
    raw_items = request.items or []
    normalized: List[Dict[str, Any]] = []

    for index, item in enumerate(raw_items):
        _parse_feeding_date(item.last_refill_date, f"items[{index}].last_refill_date")
        brand = (item.food_brand or "").strip() or None
        barcode = (item.barcode or "").strip() or None
        normalized.append({
            "id": item.id or str(uuid4()),
            "label": (item.label or brand or f"Produto {index + 1}").strip(),
            "food_brand": brand,
            "package_size_kg": item.package_size_kg,
            "daily_amount_g": item.daily_amount_g,
            "duration_days": _coerce_duration_days(item.duration_days),
            "last_refill_date": item.last_refill_date,
            "mode": item.mode or request.mode,
            "barcode": barcode,
            "product_id": _resolve_product_id(db, barcode),
            "category": (item.category or "").strip() or None,
            "notes": (item.notes or "").strip() or None,
            "is_primary": bool(item.is_primary),
        })

    if not normalized:
        _parse_feeding_date(request.last_refill_date, "last_refill_date")
        brand = (request.food_brand or "").strip() or None
        normalized.append({
            "id": str(uuid4()),
            "label": brand or "Produto 1",
            "food_brand": brand,
            "package_size_kg": request.package_size_kg,
            "daily_amount_g": request.daily_amount_g,
            "duration_days": _coerce_duration_days(request.duration_days),
            "last_refill_date": request.last_refill_date,
            "mode": request.mode,
            "barcode": None,
            "product_id": None,
            "category": None,
            "notes": None,
            "is_primary": True,
        })

    primary_index = next((index for index, item in enumerate(normalized) if item["is_primary"]), 0)
    for index, item in enumerate(normalized):
        item["is_primary"] = index == primary_index

    return normalized


def _fallback_feeding_item_from_plan(plan: FeedingPlan) -> Dict[str, Any]:
    return {
        "id": str(uuid4()),
        "label": (plan.food_brand or "Produto 1").strip() or "Produto 1",
        "food_brand": plan.food_brand,
        "package_size_kg": plan.package_size_kg,
        "daily_amount_g": plan.daily_amount_g,
        "duration_days": plan.duration_days,
        "last_refill_date": plan.last_refill_date.isoformat() if plan.last_refill_date else None,
        "mode": plan.mode,
        "barcode": None,
        "product_id": None,
        "category": None,
        "notes": None,
        "is_primary": True,
    }


def _parse_feeding_items_from_plan(plan: FeedingPlan) -> List[Dict[str, Any]]:
    parsed: List[Dict[str, Any]] = []
    if plan.items_json:
        try:
            raw_items = json.loads(plan.items_json)
            if isinstance(raw_items, list):
                for index, raw_item in enumerate(raw_items):
                    if not isinstance(raw_item, dict):
                        continue
                    brand = str(raw_item.get("food_brand") or "").strip() or None
                    parsed.append({
                        "id": str(raw_item.get("id") or uuid4()),
                        "label": str(raw_item.get("label") or brand or f"Produto {index + 1}").strip(),
                        "food_brand": brand,
                        "package_size_kg": raw_item.get("package_size_kg"),
                        "daily_amount_g": raw_item.get("daily_amount_g"),
                        "duration_days": _coerce_duration_days(raw_item.get("duration_days")),
                        "last_refill_date": raw_item.get("last_refill_date"),
                        "mode": str(raw_item.get("mode") or plan.mode or "kibble"),
                        "barcode": str(raw_item.get("barcode") or "").strip() or None,
                        "product_id": raw_item.get("product_id"),
                        "category": str(raw_item.get("category") or "").strip() or None,
                        "notes": str(raw_item.get("notes") or "").strip() or None,
                        "is_primary": bool(raw_item.get("is_primary")),
                    })
        except (TypeError, ValueError, json.JSONDecodeError):
            parsed = []

    if not parsed:
        parsed = [_fallback_feeding_item_from_plan(plan)]

    primary_index = next((index for index, item in enumerate(parsed) if item["is_primary"]), 0)
    for index, item in enumerate(parsed):
        item["is_primary"] = index == primary_index

    return parsed


def _get_primary_feeding_item(items: List[Dict[str, Any]]) -> Dict[str, Any]:
    return next((item for item in items if item.get("is_primary")), items[0])


def _serialize_feeding_items(items: List[Dict[str, Any]]) -> str:
    return json.dumps(items, ensure_ascii=False)


def _list_active_feeding_plans(db: Session, pet_id: str) -> List[FeedingPlan]:
    """Return active feeding plans ordered by freshest first."""
    return (
        db.query(FeedingPlan)
        .filter(
            FeedingPlan.pet_id == pet_id,
            FeedingPlan.deleted_at.is_(None),
        )
        .order_by(
            FeedingPlan.updated_at.desc(),
            FeedingPlan.created_at.desc(),
            FeedingPlan.id.desc(),
        )
        .all()
    )


def _get_active_feeding_plan(db: Session, pet_id: str) -> Optional[FeedingPlan]:
    plans = _list_active_feeding_plans(db, pet_id)
    return plans[0] if plans else None


def _get_any_feeding_plan(db: Session, pet_id: str) -> Optional[FeedingPlan]:
    return (
        db.query(FeedingPlan)
        .filter(FeedingPlan.pet_id == pet_id)
        .order_by(
            FeedingPlan.updated_at.desc(),
            FeedingPlan.created_at.desc(),
            FeedingPlan.id.desc(),
        )
        .first()
    )


def _soft_delete_duplicate_feeding_plans(
    plans: List[FeedingPlan],
    *,
    keep_id: str,
) -> None:
    now = datetime.utcnow()
    for plan in plans:
        if plan.id == keep_id:
            continue
        plan.deleted_at = now
        plan.updated_at = now


def _build_feeding_item_data(items: List[Dict[str, Any]]) -> List[FeedingPlanItemData]:
    return [
        FeedingPlanItemData(
            id=str(item.get("id") or uuid4()),
            label=item.get("label"),
            food_brand=item.get("food_brand"),
            package_size_kg=item.get("package_size_kg"),
            daily_amount_g=item.get("daily_amount_g"),
            duration_days=item.get("duration_days"),
            last_refill_date=item.get("last_refill_date"),
            mode=str(item.get("mode") or "kibble"),
            barcode=item.get("barcode"),
            product_id=item.get("product_id"),
            category=item.get("category"),
            notes=item.get("notes"),
            is_primary=bool(item.get("is_primary")),
        )
        for item in items
    ]


def _build_feeding_plan_data(plan: FeedingPlan, items: List[Dict[str, Any]]) -> FeedingPlanData:
    return FeedingPlanData(
        pet_id=plan.pet_id,
        species=plan.species,
        country_code=plan.country_code,
        food_brand=plan.food_brand,
        package_size_kg=plan.package_size_kg,
        daily_amount_g=plan.daily_amount_g,
        duration_days=plan.duration_days,
        last_refill_date=plan.last_refill_date.isoformat() if plan.last_refill_date else None,
        safety_buffer_days=plan.safety_buffer_days,
        meals_per_day=plan.meals_per_day,
        mode=plan.mode,
        notes=plan.notes,
        enabled=plan.enabled,
        no_consumption_control=plan.no_consumption_control,
        next_purchase_date=plan.next_purchase_date.isoformat() if plan.next_purchase_date else None,
        manual_reminder_days_before=plan.manual_reminder_days_before,
        reminder_time=plan.reminder_time,
        reminder_source=getattr(plan, "reminder_source", "calculated"),
        items=_build_feeding_item_data(items),
        created_at=plan.created_at.isoformat(),
        updated_at=plan.updated_at.isoformat(),
    )


def _ensure_vaccine_reminders(
    db: Session,
    *,
    user_id: str,
    pet_id: str,
    vaccine_id: str,
    vaccine_name: str,
    next_due_date: datetime,
    unverified: bool = False,
) -> None:
    """Create lightweight vaccine reminders at D-30, D-7 and D-1 if missing.

    `unverified=True` (registro veio de OCR e o tutor ainda não confirmou) faz o
    lembrete pedir explicitamente que a data seja conferida na carteirinha.
    """
    for days_before in (30, 7, 1):
        scheduled_at = next_due_date - timedelta(days=days_before)
        if scheduled_at < datetime.utcnow():
            continue
        title = f"Reforço previsto: {vaccine_name}"
        description = f"Lembrete automático de vacina ({days_before} dia(s) antes)."
        if unverified:
            title = f"Confira a data: {vaccine_name}"
            description = (
                f"Lembrete de vacina ({days_before} dia(s) antes). Esta data foi lida "
                f"por IA e ainda não foi conferida — confira na carteirinha do pet."
            )
        existing = (
            db.query(Event)
            .filter(
                Event.user_id == user_id,
                Event.pet_id == pet_id,
                Event.type == "vaccine",
                Event.title == title,
                Event.scheduled_at == scheduled_at,
                Event.status == "pending",
            )
            .first()
        )
        if existing:
            continue
        db.add(Event(
            id=str(uuid4()),
            user_id=user_id,
            pet_id=pet_id,
            type="vaccine",
            status="pending",
            scheduled_at=scheduled_at,
            title=title,
            description=description,
            notes=f"vaccine_id={vaccine_id}",
            next_due_date=next_due_date,
            reminder_days_before=days_before,
            reminder_sent=False,
            source="manual",
        ))


def _vaccine_group_key(v) -> str:
    """Canonical dedup key for a VaccineRecord.

    Priority:
      1. vaccine_code — set by catalog lookup (e.g. "DOG_RABIES").
         Groups all name variants ("Antirrábica", "Raiva", ...) sharing the same code.
      2. Normalised vaccine_name — strips parenthetical qualifiers, common modifiers
         (anual, booster, reforço, dose N) and combining accents so that
         "V10", "V10 (Múltipla)", "V10 anual" all collapse to "v10".
    """
    import re as _re
    import unicodedata as _ud

    if getattr(v, "vaccine_code", None):
        return v.vaccine_code

    name = (getattr(v, "vaccine_name", None) or getattr(v, "vaccine_type", None) or "").lower().strip()
    # Strip combining accents
    name = "".join(c for c in _ud.normalize("NFD", name) if _ud.category(c) != "Mn")
    # Remove parenthetical qualifiers: (Múltipla), (Anual), etc.
    name = _re.sub(r"\(.*?\)", "", name)
    # Remove common qualifier words
    name = _re.sub(r"\b(anual|annual|booster|reforco|dose\s*\d+|\d+[a]\s*dose)\b", "", name)
    # Normalise separators and collapse whitespace
    name = _re.sub(r"[-\u2013\u2014]", " ", name)
    return _re.sub(r"\s+", " ", name).strip()


def _calculate_vaccine_alerts(vaccines: List[VaccineRecord], today: date) -> SnapshotAlerts:
    """Calculate vaccine alerts (overdue and upcoming).

    Uses only the most-recent record per vaccine name so that old booster
    reminders are not counted after a new dose has been administered.
    """
    # Deduplicate: keep only the latest (most recent applied_date) per vaccine group.
    # Groups are identified by vaccine_code (canonical) or normalised name as fallback.
    latest: dict = {}
    for v in vaccines:
        if v.deleted:
            continue
        key = _vaccine_group_key(v)
        prev = latest.get(key)
        if not prev or v.applied_date > prev.applied_date:
            latest[key] = v

    overdue_vaccines = []
    upcoming_count = 0
    alert_window_days = 30

    for v in latest.values():
        if not v.next_dose_date:
            continue

        next_due = v.next_dose_date.date()

        # Overdue check
        if next_due < today:
            overdue_vaccines.append(v.vaccine_name)
        # Upcoming check (within 30 days)
        elif (next_due - today).days <= alert_window_days:
            upcoming_count += 1
    
    return SnapshotAlerts(
        vaccine_overdue_count=len(overdue_vaccines),
        vaccine_overdue_names=overdue_vaccines,
        parasite_overdue_count=0,  # Not implemented yet
        parasite_overdue_names=[],
        upcoming_vaccines_count=upcoming_count,
        upcoming_vaccines_within_days=alert_window_days,
    )


# ============================================================================
# Vaccine Endpoints
# ============================================================================

@router.post("/pets/{pet_id}/vaccines/bulk-confirm", response_model=BulkConfirmResponse)
async def bulk_confirm_vaccines(
    pet_id: str,
    request: BulkConfirmRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Bulk confirm vaccines (e.g., from OCR card reading).

    Catalog enrichment logic per vaccine:
    1. Try to map display_name → vaccine_code via country+species aliases.
    2. If caller provides next_due_on → respect it, mark next_due_source="manual".
    3. If no next_due_on and the pet's age at applied_date puts it in the
       puppy/kitten core-vaccine window (WSAVA guidelines) → calculate,
       mark next_due_source="puppy_protocol".
    4. If no next_due_on and catalog entry has interval_days → calculate,
       mark next_due_source="protocol".
    5. If no mapping and no next_due_on → fallback 1 year,
       mark next_due_source="unknown".
    """
    # Validate pet belongs to user
    pet = _check_pet_ownership(pet_id, current_user, db)

    country = request.country_code.upper()
    species = request.species.lower()

    created_vaccines: List[VaccineRecord] = []

    for vac in request.vaccines:
        # --- Date parsing ---
        try:
            applied_date = datetime.strptime(vac.applied_on, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid date format for vaccine '{vac.display_name}'. Use YYYY-MM-DD",
            )

        next_due_date: Optional[datetime] = None
        next_due_source: str = "unknown"

        if vac.next_due_on:
            # Caller explicitly provided a next dose date → manual source
            try:
                next_due_date = datetime.strptime(vac.next_due_on, "%Y-%m-%d")
                next_due_source = "manual"
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid date format for next_due_on of '{vac.display_name}'. Use YYYY-MM-DD",
                )

        # --- Catalog lookup ---
        resolved_code: Optional[str] = lookup_vaccine_code(
            display_name=vac.display_name,
            country_code=country,
            species=species,
        )

        if not vac.next_due_on:
            # Puppy/kitten age-gated protocol takes priority over the adult
            # catalog interval — a flat annual (or any fixed) interval is
            # simply the wrong schedule for an animal still in its core
            # series. See _puppy_protocol_next_dose above.
            puppy_next_due = _puppy_protocol_next_dose(pet.birth_date, applied_date, vac.display_name)
            if puppy_next_due:
                next_due_date = puppy_next_due
                next_due_source = "puppy_protocol"
            # Try protocol interval if we found a match
            elif resolved_code and resolved_code in VACCINE_CATALOG:
                entry = VACCINE_CATALOG[resolved_code]
                if entry.interval_days:
                    next_due_date = applied_date + timedelta(days=entry.interval_days)
                    next_due_source = "protocol"
                else:
                    # Catalog match but no interval defined → 1-year safety fallback
                    next_due_date = applied_date.replace(year=applied_date.year + 1)
                    next_due_source = "unknown"
            else:
                # No catalog match → 1-year safety fallback
                next_due_date = applied_date.replace(year=applied_date.year + 1)
                next_due_source = "unknown"

        # Ensure next_due_date always has a value (safety net)
        if not next_due_date:
            next_due_date = applied_date.replace(year=applied_date.year + 1)
            next_due_source = "unknown"

        # --- Deduplication ---
        # Rule 1 (strongest): same vaccine_code within ±45 days → same vaccination event
        #   (OCR often misreads the day/month by a few weeks on the same card)
        # Rule 2: same normalized name on exact same date
        import re as _re
        existing = None
        # A janela de ±45 dias existe para a LEITURA POR FOTO (o OCR erra dia/mês por algumas semanas). No registro rápido a
        # data foi digitada pelo tutor e é exata — e a série do filhote tem doses 21 dias uma da outra: com 45 dias, a 2ª
        # dose era descartada como "duplicata" da 1ª e o app seguia mostrando a 1ª como atrasada. Aqui só vale a MESMA data.
        DEDUP_WINDOW_DAYS = 0 if (vac.source or "") == "quick_add" else 45

        if resolved_code:
            window_start = applied_date - timedelta(days=DEDUP_WINDOW_DAYS)
            window_end   = applied_date + timedelta(days=DEDUP_WINDOW_DAYS)
            existing = (
                db.query(VaccineRecord)
                .filter(
                    VaccineRecord.pet_id == pet_id,
                    VaccineRecord.vaccine_code == resolved_code,
                    VaccineRecord.applied_date >= window_start,
                    VaccineRecord.applied_date <= window_end,
                    VaccineRecord.deleted == False,
                )
                .order_by(VaccineRecord.applied_date)
                .first()
            )

        if not existing:
            normalized_input = _re.sub(r'[^A-Z0-9 ]', '', vac.display_name.upper().strip())
            same_date_records = db.query(VaccineRecord).filter(
                VaccineRecord.pet_id == pet_id,
                VaccineRecord.applied_date == applied_date,
                VaccineRecord.deleted == False,
            ).all()
            for rec in same_date_records:
                normalized_existing = _re.sub(r'[^A-Z0-9 ]', '', rec.vaccine_name.upper().strip())
                if normalized_input == normalized_existing:
                    existing = rec
                    break

        if existing:
            created_vaccines.append(existing)
            continue

        # --- Persist ---
        # Use canonical display name from catalog if resolved; fall back to user input
        canonical_vaccine_name = vac.display_name
        if resolved_code and resolved_code in VACCINE_CATALOG:
            catalog_entry = VACCINE_CATALOG[resolved_code]
            canonical_vaccine_name = (
                catalog_entry.display_name.get(country)
                or catalog_entry.display_name.get("BR")
                or vac.display_name
            )

        # A canonicalização acima troca "Vanguard Plus" por "Polivalente V8/V10".
        # A marca comercial lida do cartão é informação real — se sumiu do nome,
        # preserva nas observações para o tutor não perder.
        record_notes = vac.notes
        brand = (vac.brand or "").strip()
        if brand and _re.sub(r"[^a-z0-9]", "", brand.lower()) not in _re.sub(
            r"[^a-z0-9]", "", canonical_vaccine_name.lower()
        ):
            record_notes = f"Marca: {brand}." + (f" {vac.notes}" if vac.notes else "")

        vaccine_record = VaccineRecord(
            id=str(uuid4()),
            pet_id=pet_id,
            vaccine_name=canonical_vaccine_name,
            applied_date=applied_date,
            next_dose_date=next_due_date,
            dose_number=vac.dose_number,
            notes=record_notes,
            clinic_name=vac.clinic_name,
            veterinarian_name=vac.veterinarian,
            deleted=False,
            vaccine_code=resolved_code,
            country_code=country,
            next_due_source=next_due_source,
            record_type=vac.record_type,
            alert_days_before=vac.alert_days_before,
            reminder_date=_parse_optional_local_date(vac.reminder_date),
            reminder_time=vac.reminder_time,
            reminder_enabled=vac.reminder_enabled,
            # Leitura por IA → nasce "não conferido" até o tutor confirmar cada um.
            is_confirmed=not request.needs_review,
            source="ocr_card" if request.needs_review else (vac.source or None),
        )

        db.add(vaccine_record)
        created_vaccines.append(vaccine_record)
        _ensure_vaccine_reminders(
            db,
            user_id=str(current_user.id),
            pet_id=pet_id,
            vaccine_id=vaccine_record.id,
            vaccine_name=vaccine_record.vaccine_name,
            next_due_date=vaccine_record.next_dose_date,
            unverified=request.needs_review,
        )

    db.commit()

    for v in created_vaccines:
        db.refresh(v)

    vaccine_responses = [_vaccine_record_to_response(v) for v in created_vaccines]

    # Calculate alerts across all pet vaccines
    all_vaccines = db.query(VaccineRecord).filter(
        VaccineRecord.pet_id == pet_id,
        VaccineRecord.deleted == False,
    ).all()

    today = date.today()
    alerts_summary = AlertsSummary(
        overdue_count=sum(
            1 for v in all_vaccines
            if v.next_dose_date and v.next_dose_date.date() < today
        ),
        overdue_names=[
            v.vaccine_name for v in all_vaccines
            if v.next_dose_date and v.next_dose_date.date() < today
        ],
        upcoming_count=sum(
            1 for v in all_vaccines
            if v.next_dose_date and 0 <= (v.next_dose_date.date() - today).days <= 30
        ),
        upcoming_within_days=30,
    )

    return BulkConfirmResponse(
        status="ok",
        pet_id=pet_id,
        country_code=country,
        species=species,
        vaccines=vaccine_responses,
        alerts=alerts_summary,
    )


@router.get("/pets/{pet_id}/snapshot", response_model=HealthSnapshotResponse)
async def get_health_snapshot(
    pet_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Get complete health snapshot for a pet.
    
    Includes:
    - All vaccine records
    - Alerts (overdue/upcoming)
    - Feeding plan and estimates (if exists)
    """
    # Validate pet belongs to user
    pet = _check_pet_ownership(pet_id, current_user, db)
    
    # Get all vaccines
    vaccines = db.query(VaccineRecord).filter(
        VaccineRecord.pet_id == pet_id,
        VaccineRecord.deleted == False
    ).order_by(VaccineRecord.applied_date.desc()).all()
    
    vaccine_responses = [_vaccine_record_to_response(v) for v in vaccines]
    
    # Calculate alerts
    today = date.today()
    alerts = _calculate_vaccine_alerts(vaccines, today)
    
    # Get feeding plan if exists
    feeding_snapshot = None
    feeding_plan = _get_active_feeding_plan(db, pet_id)
    
    if feeding_plan:
        feeding_items = _parse_feeding_items_from_plan(feeding_plan)
        # Calculate estimates
        estimated_end, next_reminder, days_total = calculate_food_stock_estimates(
            package_size_kg=feeding_plan.package_size_kg,
            daily_amount_g=feeding_plan.daily_amount_g,
            last_refill_date=feeding_plan.last_refill_date,
            safety_buffer_days=feeding_plan.safety_buffer_days,
            enabled=feeding_plan.enabled,
            no_consumption_control=feeding_plan.no_consumption_control,
            duration_days=feeding_plan.duration_days,
        )
        
        days_left = calculate_days_until_out(estimated_end, today) if estimated_end else None
        low_stock = is_food_stock_low(estimated_end, next_reminder, today)
        
        feeding_snapshot = FeedingSnapshot(
            estimated_end_date=estimated_end.isoformat() if estimated_end else None,
            estimated_days_left=days_left,
            low_stock=low_stock,
            recommended_alert_date=next_reminder.isoformat() if next_reminder else None,
            food_brand=feeding_plan.food_brand,
            duration_days=feeding_plan.duration_days,
            reminder_time=feeding_plan.reminder_time,
            mode=feeding_plan.mode,
            enabled=feeding_plan.enabled,
            items=_build_feeding_item_data(feeding_items),
        )
    
    return HealthSnapshotResponse(
        status="ok",
        pet_id=pet_id,
        vaccines=vaccine_responses,
        alerts=alerts,
        feeding=feeding_snapshot,
        snapshot_at=datetime.now().isoformat(),
    )


# ============================================================================
# Feeding Plan Endpoints
# ============================================================================

@router.post("/pets/{pet_id}/feeding/plan", response_model=FeedingPlanResponse)
async def create_or_update_feeding_plan(
    pet_id: str,
    request: FeedingPlanCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Create or update feeding plan for a pet.
    
    Features:
    - Can save incomplete (missing food_brand, package_size_kg, etc.)
    - enabled=False: no calculations
    - no_consumption_control=True: user managing manually
    - safety_buffer_days=0 is respected (no forced minimum)
    """
    # Validate pet belongs to user
    pet = _check_pet_ownership(pet_id, current_user, db)
    
    items_payload = _normalize_feeding_items_from_request(db, request)
    primary_item = _get_primary_feeding_item(items_payload)
    last_refill_date_obj = _parse_feeding_date(primary_item.get("last_refill_date"), "last_refill_date")

    # Parse next_purchase_date if provided (manual mode)
    next_purchase_date_obj = _parse_feeding_date(request.next_purchase_date, "next_purchase_date") if request.next_purchase_date else None
    duration_days = (
        _coerce_duration_days(primary_item.get("duration_days"))
        or _coerce_duration_days(request.duration_days)
        or _derive_duration_days(last_refill_date_obj, next_purchase_date_obj)
    )
    primary_item["duration_days"] = duration_days
    
    # Calculate estimates if possible
    estimated_end, next_reminder, _ = calculate_food_stock_estimates(
        package_size_kg=primary_item.get("package_size_kg"),
        daily_amount_g=primary_item.get("daily_amount_g"),
        last_refill_date=last_refill_date_obj,
        safety_buffer_days=request.safety_buffer_days,
        enabled=request.enabled,
        no_consumption_control=request.no_consumption_control,
        duration_days=duration_days,
    )
    if duration_days and last_refill_date_obj:
        next_purchase_date_obj = estimated_end
    
    # Check if plan already exists
    active_plans = _list_active_feeding_plans(db, pet_id)
    existing_plan = active_plans[0] if active_plans else _get_any_feeding_plan(db, pet_id)
    
    if existing_plan:
        # Update existing plan
        new_reminder_time = (request.reminder_time or "")[:5] or None
        reminder_time_changed = existing_plan.reminder_time != new_reminder_time
        reminder_source = "manual" if request.next_purchase_date else "calculated"

        if (
            existing_plan.deleted_at is None
            and (existing_plan.food_brand or "").strip()
            and (primary_item.get("food_brand") or "").strip()
            and existing_plan.food_brand.strip().lower() != str(primary_item.get("food_brand")).strip().lower()
        ):
            _archive_feeding_cycle(db, existing_plan, ended_on=date.today(), reason="switched")
            _mark_repurchase_resolved(db, pet_id)

        existing_plan.deleted_at = None
        existing_plan.species = request.species or existing_plan.species or "dog"
        existing_plan.country_code = request.country_code or existing_plan.country_code or "BR"
        existing_plan.food_brand = primary_item.get("food_brand")
        existing_plan.package_size_kg = primary_item.get("package_size_kg")
        existing_plan.daily_amount_g = primary_item.get("daily_amount_g")
        existing_plan.duration_days = duration_days
        existing_plan.last_refill_date = last_refill_date_obj
        existing_plan.safety_buffer_days = request.safety_buffer_days
        existing_plan.meals_per_day = request.meals_per_day
        existing_plan.mode = str(primary_item.get("mode") or request.mode)
        existing_plan.notes = request.notes
        existing_plan.enabled = request.enabled
        existing_plan.no_consumption_control = request.no_consumption_control
        existing_plan.estimated_end_date = estimated_end
        existing_plan.next_reminder_date = next_reminder
        existing_plan.next_purchase_date = next_purchase_date_obj
        existing_plan.manual_reminder_days_before = request.manual_reminder_days_before
        existing_plan.reminder_time = new_reminder_time
        existing_plan.reminder_source = reminder_source
        existing_plan.items_json = _serialize_feeding_items(items_payload)

        # Se o tutor mudou o horário, liberar o dedup do dia atual para o push
        # disparar no novo horário ainda hoje (em vez de só amanhã).
        if reminder_time_changed:
            existing_plan.last_food_push_date = None
        
        plan = existing_plan
    else:
        # Create new plan
        plan = FeedingPlan(
            id=str(uuid4()),
            pet_id=pet_id,
            species=request.species,
            country_code=request.country_code,
            food_brand=primary_item.get("food_brand"),
            package_size_kg=primary_item.get("package_size_kg"),
            daily_amount_g=primary_item.get("daily_amount_g"),
            duration_days=duration_days,
            last_refill_date=last_refill_date_obj,
            safety_buffer_days=request.safety_buffer_days,
            meals_per_day=request.meals_per_day,
            mode=str(primary_item.get("mode") or request.mode),
            notes=request.notes,
            enabled=request.enabled,
            no_consumption_control=request.no_consumption_control,
            estimated_end_date=estimated_end,
            next_reminder_date=next_reminder,
            next_purchase_date=next_purchase_date_obj,
            manual_reminder_days_before=request.manual_reminder_days_before,
            reminder_time=(request.reminder_time or "")[:5] or None,
            reminder_source="manual" if request.next_purchase_date else "calculated",
            items_json=_serialize_feeding_items(items_payload),
        )
        db.add(plan)
    
    if active_plans and len(active_plans) > 1:
        _soft_delete_duplicate_feeding_plans(active_plans[1:], keep_id=plan.id)

    db.commit()
    db.refresh(plan)

    # Aviso ao dono/parceiros: 1ª alimentação do tutor (o aviso de cada tutor sai uma vez só)
    if not existing_plan:
        try:
            from ..admin_alerts import notify_first_feeding
            from ..pets.models import Pet as _Pet
            others = (
                db.query(FeedingPlan.id).join(_Pet, _Pet.id == FeedingPlan.pet_id)
                .filter(_Pet.user_id == str(current_user.id), FeedingPlan.id != plan.id,
                        FeedingPlan.deleted_at.is_(None)).first()
            )
            if others is None:
                notify_first_feeding(str(current_user.id), getattr(pet, "name", None))
        except Exception:
            pass

    plan_items = _parse_feeding_items_from_plan(plan)
    plan_data = _build_feeding_plan_data(plan, plan_items)
    
    # Build estimate whenever a complete plan can be calculated.
    estimate = None
    if plan.enabled and estimated_end:
        days_left = calculate_days_until_out(estimated_end, date.today())
        estimate = FeedingEstimate(
            estimated_end_date=estimated_end.isoformat(),
            estimated_days_left=days_left,
            low_stock=is_food_stock_low(estimated_end, next_reminder, date.today()),
            recommended_alert_date=next_reminder.isoformat() if next_reminder else None,
            calculated_at=datetime.now().isoformat(),
        )
    
    return FeedingPlanResponse(
        status="ok",
        pet_id=pet_id,
        plan=plan_data,
        estimate=estimate,
    )


@router.get("/pets/{pet_id}/feeding/plan", response_model=FeedingPlanResponse)
async def get_feeding_plan(
    pet_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get feeding plan for a pet.
    
    Logs all steps for debugging intermittent empty responses.
    """
    import logging
    logger = logging.getLogger(__name__)
    
    try:
        # Validate pet belongs to user
        pet = _check_pet_ownership(pet_id, current_user, db)
        logger.info(f"[FeedingPlan] GET start for pet {pet_id}")
        
        # Get plan
        plan = _get_active_feeding_plan(db, pet_id)
        
        if not plan:
            logger.warning(f"[FeedingPlan] No active plan found for pet {pet_id}")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Plano de alimentação não encontrado para este pet"
            )
        
        logger.info(f"[FeedingPlan] Plan found: {plan.id}, enabled={plan.enabled}, brand={plan.food_brand}")
        
        plan_items = _parse_feeding_items_from_plan(plan)
        plan_data = _build_feeding_plan_data(plan, plan_items)
        
        # Validate that plan_data has required fields
        if not plan_data.pet_id:
            logger.error(f"[FeedingPlan] Invalid plan_data: missing pet_id for pet {pet_id}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Erro ao processar plano de alimentação"
            )
        
        # Recalculate estimate with fresh data
        today = date.today()
        estimated_end, next_reminder, _ = calculate_food_stock_estimates(
            package_size_kg=plan.package_size_kg,
            daily_amount_g=plan.daily_amount_g,
            last_refill_date=plan.last_refill_date,
            safety_buffer_days=plan.safety_buffer_days,
            enabled=plan.enabled,
            no_consumption_control=plan.no_consumption_control,
            duration_days=plan.duration_days,
        )
        
        estimate = None
        if plan.enabled and estimated_end:
            days_left = calculate_days_until_out(estimated_end, today)
            estimate = FeedingEstimate(
                estimated_end_date=estimated_end.isoformat(),
                estimated_days_left=days_left,
                low_stock=is_food_stock_low(estimated_end, next_reminder, today),
                recommended_alert_date=next_reminder.isoformat() if next_reminder else None,
                calculated_at=datetime.now().isoformat(),
            )
        
        response = FeedingPlanResponse(
            status="ok",
            pet_id=pet_id,
            plan=plan_data,
            estimate=estimate,
        )
        
        logger.info(f"[FeedingPlan] GET success for pet {pet_id}, estimate={estimate is not None}")
        return response
        
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        logger.error(f"[FeedingPlan] Unexpected error for pet {pet_id}: {str(e)}")
        logger.error(f"[FeedingPlan] Traceback: {traceback.format_exc()}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erro ao carregar plano: {str(e)[:100]}"
        )


@router.delete("/pets/{pet_id}/feeding/plan", status_code=status.HTTP_204_NO_CONTENT)
async def delete_feeding_plan(
    pet_id: str,
    reason: Literal["deleted", "switched"] = "deleted",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Soft delete feeding plan for quick correction."""
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)
    if not plan:
      raise HTTPException(
          status_code=status.HTTP_404_NOT_FOUND,
          detail="Plano de alimentação não encontrado para este pet"
      )
    # Registra o ciclo que o tutor está encerrando (estoque não importa).
    # O histórico é "melhor esforço": se falhar, o tutor ainda consegue excluir.
    try:
        with db.begin_nested():
            _archive_feeding_cycle(db, plan, ended_on=date.today(), reason=reason)
            _mark_repurchase_resolved(db, pet_id)
    except Exception:
        logger.exception("[feeding] falha ao registrar histórico na exclusão (pet=%s)", pet_id)
    plan.deleted_at = datetime.utcnow()
    plan.updated_at = datetime.utcnow()
    db.commit()
    return None


class SnoozeFeedingPlanRequest(BaseModel):
    snooze_days: int = 7


class RestockFeedingPlanRequest(BaseModel):
    refill_date: Optional[str] = None  # YYYY-MM-DD; defaults to today
    purchase_channel: Optional[str] = None  # cobasi | petz | shopee | ... (opcional)


def _archive_feeding_cycle(
    db: Session,
    plan: FeedingPlan,
    *,
    ended_on: date,
    reason: str,
    purchase_channel: Optional[str] = None,
) -> None:
    """Guarda o ciclo que está terminando no histórico (sem commit)."""
    if not (plan.food_brand or "").strip() or not plan.last_refill_date:
        return
    observed = (ended_on - plan.last_refill_date).days
    if observed < 0:
        return
    db.add(FeedingHistory(
        id=str(uuid4()),
        pet_id=plan.pet_id,
        food_brand=plan.food_brand,
        package_size_kg=plan.package_size_kg,
        daily_amount_g=plan.daily_amount_g,
        planned_duration_days=plan.duration_days,
        started_on=plan.last_refill_date,
        ended_on=ended_on,
        observed_days=observed,
        reason=reason,
        purchase_channel=(purchase_channel or None) and purchase_channel[:32],
    ))


class SetFeedingReminderDateRequest(BaseModel):
    next_reminder_date: str  # YYYY-MM-DD


@router.post("/pets/{pet_id}/feeding/repurchase-intent", status_code=status.HTTP_204_NO_CONTENT)
async def mark_repurchase_intent(
    pet_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """O tutor tocou em "Comprar novamente": agenda 1 lembrete se ele não registrar o pacote."""
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)
    if not plan:
        return
    now = datetime.now(timezone.utc)
    row = db.query(FeedingRepurchaseIntent).filter(FeedingRepurchaseIntent.pet_id == pet_id).first()
    if row is None:
        row = FeedingRepurchaseIntent(id=str(uuid4()), pet_id=pet_id)
        db.add(row)
    row.food_brand = plan.food_brand
    row.clicked_at = now
    row.reminded_at = None
    row.resolved_at = None
    db.commit()


@router.post("/pets/{pet_id}/feeding/plan/restock")
async def restock_feeding_plan(
    pet_id: str,
    body: RestockFeedingPlanRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Registrar nova compra (reabastecimento). Reinicia ciclo de consumo.

    Atualiza last_refill_date e recalcula estimated_end_date / next_reminder_date.
    """
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)

    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Plano de alimentação não encontrado para este pet",
        )

    if body.refill_date:
        try:
            refill_date = datetime.strptime(body.refill_date, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Data inválida. Use YYYY-MM-DD",
            )
    else:
        refill_date = date.today()

    _archive_feeding_cycle(
        db, plan, ended_on=refill_date, reason="restock",
        purchase_channel=body.purchase_channel,
    )
    # Modo simples: a próxima compra anda o mesmo intervalo do ciclo anterior. Precisa ser lido
    # ANTES de trocar a data da última compra.
    manual_interval = None
    if plan.no_consumption_control and plan.next_purchase_date and plan.last_refill_date:
        manual_interval = (plan.next_purchase_date - plan.last_refill_date).days
    plan.last_refill_date = refill_date
    _mark_repurchase_resolved(db, pet_id)

    estimated_end, next_reminder, _ = calculate_food_stock_estimates(
        package_size_kg=plan.package_size_kg,
        daily_amount_g=plan.daily_amount_g,
        last_refill_date=refill_date,
        safety_buffer_days=plan.safety_buffer_days,
        enabled=plan.enabled,
        no_consumption_control=plan.no_consumption_control,
        duration_days=plan.duration_days,
    )

    if plan.no_consumption_control:
        if estimated_end:
            plan.next_purchase_date = estimated_end
        elif manual_interval and manual_interval > 0:
            plan.next_purchase_date = refill_date + timedelta(days=manual_interval)
            estimated_end = plan.next_purchase_date
            next_reminder = estimated_end - timedelta(days=plan.safety_buffer_days or 3)

    plan.estimated_end_date = estimated_end
    plan.next_reminder_date = next_reminder
    plan.reminder_source = "manual"
    plan.updated_at = datetime.utcnow()
    db.commit()

    return {
        "status": "ok",
        "last_refill_date": refill_date.isoformat(),
        "estimated_end_date": estimated_end.isoformat() if estimated_end else None,
        "next_reminder_date": next_reminder.isoformat() if next_reminder else None,
        "estimated_days_left": calculate_days_until_out(estimated_end, date.today()) if estimated_end else None,
    }


@router.patch("/pets/{pet_id}/feeding/plan/snooze")
async def snooze_feeding_plan(
    pet_id: str,
    body: SnoozeFeedingPlanRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Adiar lembrete de ração por N dias.

    Incrementa next_reminder_date pelo número de dias informado e persiste.
    Retorna a nova next_reminder_date para o frontend atualizar o estado.
    """
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)

    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Plano de alimentação não encontrado para este pet",
        )

    if not plan.next_reminder_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Plano não possui data de lembrete configurada",
        )

    plan.next_reminder_date = plan.next_reminder_date + timedelta(days=body.snooze_days)
    plan.updated_at = datetime.utcnow()
    db.commit()

    return {
        "status": "ok",
        "next_reminder_date": plan.next_reminder_date.isoformat(),
        "snooze_days": body.snooze_days,
    }


@router.patch("/pets/{pet_id}/feeding/plan/reminder-date")
async def set_feeding_reminder_date(
    pet_id: str,
    body: SetFeedingReminderDateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Define manualmente a próxima data de lembrete de ração (YYYY-MM-DD)."""
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)

    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Plano de alimentação não encontrado para este pet",
        )

    try:
        next_reminder = datetime.strptime(body.next_reminder_date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Data inválida. Use YYYY-MM-DD",
        )

    if next_reminder < date.today():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A data de lembrete não pode ser no passado",
        )

    plan.next_reminder_date = next_reminder
    plan.reminder_source = "manual"
    plan.updated_at = datetime.utcnow()
    db.commit()

    return {
        "status": "ok",
        "next_reminder_date": next_reminder.isoformat(),
        "reminder_source": plan.reminder_source,
    }


class AdjustFeedingCycleRequest(BaseModel):
    action: Literal[
        'finished_early', 'still_has', 'remind_earlier', 'remind_later', 'set_end_date',
        'set_duration',
    ]
    days: int = 3
    target_date: Optional[str] = None  # YYYY-MM-DD, obrigatório para set_end_date
    duration_days: Optional[int] = None  # action=set_duration: a duração que o TUTOR escolheu (e o desfazer)


_MIN_ELAPSED_FOR_LEARNING = 3   # dias de ciclo mínimos para aprender com um toque
_MAX_DURATION_DAYS = 365


def _apply_adjusted_duration(plan: FeedingPlan, new_days: int, today: date) -> int:
    """Põe `new_days` como duração do ciclo atual e recalcula tudo que depende dela
    (consumo diário, fim previsto, alerta, item principal). A escolha do tutor é
    respeitada: só não aceitamos menos do que já passou nem mais de um ano. Retorna o valor aplicado."""
    elapsed = (today - plan.last_refill_date).days if plan.last_refill_date else 0
    new_days = max(1, elapsed, min(int(new_days), _MAX_DURATION_DAYS))

    plan.duration_days = new_days
    if plan.package_size_kg and plan.package_size_kg > 0:
        plan.daily_amount_g = round((plan.package_size_kg * 1000) / new_days, 1)
    estimated_end, next_reminder, _ = calculate_food_stock_estimates(
        package_size_kg=plan.package_size_kg,
        daily_amount_g=plan.daily_amount_g,
        last_refill_date=plan.last_refill_date,
        safety_buffer_days=plan.safety_buffer_days,
        enabled=plan.enabled,
        no_consumption_control=plan.no_consumption_control,
        duration_days=new_days,
    )
    plan.estimated_end_date = estimated_end
    plan.next_reminder_date = next_reminder
    plan.reminder_source = "manual"
    # Controle manual ("sem controle de consumo") guarda a data de compra em next_purchase_date — é ela que o
    # app e a rotina de avisos usam. Sem isto, quem definia a duração DEPOIS (ex.: "Ainda não sei" no
    # cadastro rápido) ficava com a data de compra vazia/velha e nenhum aviso era criado.
    if plan.no_consumption_control and estimated_end:
        plan.next_purchase_date = estimated_end

    # Mantém o item principal (items_json) coerente com o plano.
    try:
        items = _parse_feeding_items_from_plan(plan)
        primary = _get_primary_feeding_item(items)
        primary["duration_days"] = new_days
        if plan.daily_amount_g is not None:
            primary["daily_amount_g"] = plan.daily_amount_g
        plan.items_json = _serialize_feeding_items(items)
    except Exception:  # o item é só espelho; o plano é a fonte
        logger.exception("[feeding] falha ao espelhar ajuste no items_json (pet=%s)", plan.pet_id)
    return new_days


@router.patch("/pets/{pet_id}/feeding/plan/adjust")
async def adjust_feeding_cycle(
    pet_id: str,
    body: AdjustFeedingCycleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Ajuste inteligente do ciclo de alimentação.

    - finished_early: ração acabou antes do previsto — zera estimativa e agenda lembrete imediato
    - still_has: ainda tem ração — adia next_reminder_date por `days` dias
    - remind_earlier: lembrar mais cedo nos próximos ciclos — aumenta safety_buffer_days
    - remind_later: lembrar mais tarde nos próximos ciclos — diminui safety_buffer_days
    """
    _check_pet_ownership(pet_id, current_user, db)
    plan = _get_active_feeding_plan(db, pet_id)

    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Plano de alimentação não encontrado para este pet",
        )

    today = date.today()
    previous_duration = plan.duration_days
    if not previous_duration and plan.last_refill_date and plan.estimated_end_date:
        previous_duration = (plan.estimated_end_date - plan.last_refill_date).days or None
    elapsed = (today - plan.last_refill_date).days if plan.last_refill_date else None
    adjusted_duration: Optional[int] = None

    if body.action == 'finished_early':
        plan.estimated_end_date = today
        plan.next_reminder_date = today
        # Aprende com o que aconteceu de verdade: o ciclo durou `elapsed` dias.
        if elapsed is not None and elapsed >= _MIN_ELAPSED_FOR_LEARNING:
            adjusted_duration = _apply_adjusted_duration(plan, elapsed, today)
            plan.estimated_end_date = today
            plan.next_reminder_date = today

    elif body.action == 'still_has':
        base = plan.next_reminder_date or today
        plan.next_reminder_date = base + timedelta(days=body.days)
        # Ainda tem ração: o fim real é depois do previsto — estende a duração também.
        if plan.last_refill_date and plan.estimated_end_date:
            new_end = max(plan.estimated_end_date, today) + timedelta(days=max(1, body.days))
            reminder_keep = plan.next_reminder_date
            adjusted_duration = _apply_adjusted_duration(plan, (new_end - plan.last_refill_date).days, today)
            plan.next_reminder_date = reminder_keep

    elif body.action == 'set_duration':
        if not body.duration_days or body.duration_days <= 0:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                                detail="duration_days é obrigatório para a ação set_duration")
        adjusted_duration = _apply_adjusted_duration(plan, body.duration_days, today)

    elif body.action == 'remind_earlier':
        plan.safety_buffer_days = (plan.safety_buffer_days or 3) + body.days
        if plan.estimated_end_date:
            plan.next_reminder_date = plan.estimated_end_date - timedelta(days=plan.safety_buffer_days)

    elif body.action == 'remind_later':
        plan.safety_buffer_days = max(0, (plan.safety_buffer_days or 3) - body.days)
        if plan.estimated_end_date:
            plan.next_reminder_date = plan.estimated_end_date - timedelta(days=plan.safety_buffer_days)

    elif body.action == 'set_end_date':
        if not body.target_date:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="target_date é obrigatório para a ação set_end_date",
            )
        try:
            target = datetime.strptime(body.target_date, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="target_date inválido. Use YYYY-MM-DD",
            )
        plan.estimated_end_date = target
        if plan.no_consumption_control:
            plan.next_purchase_date = target
        plan.next_reminder_date = target - timedelta(days=plan.safety_buffer_days or 3)
        # Recalculate daily consumption so future cycles learn the real rate
        start = plan.last_refill_date
        if start and plan.package_size_kg and start < target:
            days_real = (target - start).days
            if days_real > 0:
                plan.duration_days = days_real
                plan.daily_amount_g = round((plan.package_size_kg * 1000) / days_real, 1)
        elif start and start < target:
            plan.duration_days = (target - start).days

    plan.updated_at = datetime.utcnow()
    if adjusted_duration is not None:
        db.add(FeedingAdjustment(
            id=str(uuid4()), pet_id=pet_id, action=body.action,
            from_duration_days=previous_duration, to_duration_days=adjusted_duration,
            elapsed_days=elapsed,
        ))
    db.commit()

    return {
        "status": "ok",
        "action": body.action,
        "estimated_end_date": plan.estimated_end_date.isoformat() if plan.estimated_end_date else None,
        "next_reminder_date": plan.next_reminder_date.isoformat() if plan.next_reminder_date else None,
        "safety_buffer_days": plan.safety_buffer_days,
        "daily_amount_g": plan.daily_amount_g,
        "previous_duration_days": previous_duration,
        "duration_days": plan.duration_days,
        "duration_adjusted": adjusted_duration is not None,
        "estimated_days_left": calculate_days_until_out(plan.estimated_end_date, today) if plan.estimated_end_date else None,
    }


@router.get("/pets/{pet_id}/feeding/estimate", response_model=FeedingEstimate)
async def get_feeding_estimate(
    pet_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Get feeding stock estimate for a pet.
    
    Calculates fresh estimates based on current plan.
    Returns 404 if plan doesn't exist or cannot calculate.
    """
    # Validate pet belongs to user
    pet = _check_pet_ownership(pet_id, current_user, db)
    
    # Get plan
    plan = _get_active_feeding_plan(db, pet_id)
    
    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Plano de alimentação não encontrado para este pet"
        )
    
    # Calculate estimate
    today = date.today()
    estimated_end, next_reminder, _ = calculate_food_stock_estimates(
        package_size_kg=plan.package_size_kg,
        daily_amount_g=plan.daily_amount_g,
        last_refill_date=plan.last_refill_date,
        safety_buffer_days=plan.safety_buffer_days,
        enabled=plan.enabled,
        no_consumption_control=plan.no_consumption_control,
        duration_days=plan.duration_days,
    )
    
    if not estimated_end:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Não foi possível calcular estimativas. Verifique se enabled=true, no_consumption_control=false e todos os campos necessários estão preenchidos."
        )
    
    days_left = calculate_days_until_out(estimated_end, today)
    
    return FeedingEstimate(
        estimated_end_date=estimated_end.isoformat(),
        estimated_days_left=days_left,
        low_stock=is_food_stock_low(estimated_end, next_reminder, today),
        recommended_alert_date=next_reminder.isoformat() if next_reminder else None,
        calculated_at=datetime.now().isoformat(),
    )


# ============================================================================
# Test Endpoints (no authentication required for testing)
# ============================================================================

@router.get("/test-vaccine-calculation")
async def test_vaccine_calculation():
    """
    Test endpoint to verify vaccine calculation logic.
    Returns example vaccine schedule calculations.
    """
    from datetime import timedelta
    
    example_date = date.today() - timedelta(days=30)
    next_due = example_date + timedelta(days=365)  # Annual vaccine
    
    return {
        "status": "ok",
        "message": "Vaccine calculation logic available",
        "example": {
            "vaccine_name": "V10",
            "applied_on": example_date.isoformat(),
            "next_due_on": next_due.isoformat(),
            "interval_days": 365,
            "calculation_method": "protocol_based",
        },
        "supported_protocols": [
            "annual_vaccines",
            "puppy_series",
            "kitten_series",
            "rabies",
        ],
    }


@router.get("/test-parasite-calculation")
async def test_parasite_calculation():
    """
    Test endpoint to verify parasite control calculation logic.
    Returns example parasite control schedule.
    """
    from datetime import timedelta
    
    example_date = date.today() - timedelta(days=15)
    next_due = example_date + timedelta(days=30)  # Monthly control
    
    return {
        "status": "ok",
        "message": "Parasite calculation logic available",
        "example": {
            "product_name": "NexGard",
            "type": "external",  # internal | external | combined
            "last_applied": example_date.isoformat(),
            "next_due": next_due.isoformat(),
            "interval_days": 30,
            "calculation_method": "interval_based",
        },
        "supported_intervals": [30, 60, 90, 180],
    }


@router.get("/countries", response_model=CountriesResponse)
async def get_supported_countries():
    """
    Return supported countries and their core vaccine codes.

    Does not require authentication – used by the frontend to populate
    country selectors and inform the user which protocols are available.
    """
    country_list: List[CountryInfo] = []

    for code, cfg in COUNTRY_CONFIG.items():
        if not cfg.get("supported"):
            continue

        core_by_species: dict = {}
        for spc, codes in cfg.get("core_species", {}).items():
            entries: List[VaccineCodeInfo] = []
            for vcode in codes:
                entry = VACCINE_CATALOG.get(vcode)
                if entry:
                    entries.append(
                        VaccineCodeInfo(
                            vaccine_code=vcode,
                            display_name=entry.display_name.get(code, vcode),
                            category=entry.category,
                            interval_days=entry.interval_days,
                        )
                    )
            core_by_species[spc] = entries

        country_list.append(
            CountryInfo(
                country_code=code,
                label=cfg["label"],
                name_pt=cfg.get("name_pt", cfg["label"]),
                locale=cfg["locale"],
                supported=True,
                coverage_level=cfg.get("coverage_level", "BETA"),
                core_vaccines=core_by_species,
            )
        )

    return CountriesResponse(status="ok", countries=country_list)


@router.get("/pets/{pet_id}/feeding/plan/debug")
async def debug_feeding_plan(
    pet_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Debug endpoint to diagnose feeding plan loading issues.
    
    Returns detailed info about:
    - Plan existence and state
    - Database consistency
    - Plan items
    - Estimate calculations
    """
    import logging
    logger = logging.getLogger(__name__)
    
    try:
        pet = _check_pet_ownership(pet_id, current_user, db)
        
        # Get all plans for this pet (including deleted)
        all_plans = db.query(FeedingPlan).filter(
            FeedingPlan.pet_id == pet_id
        ).order_by(
            FeedingPlan.updated_at.desc(),
            FeedingPlan.created_at.desc(),
            FeedingPlan.id.desc(),
        ).all()
        
        # Get active plan
        active_plan = _get_active_feeding_plan(db, pet_id)
        
        debug_info = {
            "pet_id": pet_id,
            "total_plans": len(all_plans),
            "active_plan": None,
            "all_plans_summary": [],
            "issues": [],
        }
        
        if active_plan:
            plan_items = _parse_feeding_items_from_plan(active_plan)
            debug_info["active_plan"] = {
                "id": active_plan.id,
                "enabled": active_plan.enabled,
                "food_brand": active_plan.food_brand,
                "package_size_kg": active_plan.package_size_kg,
                "daily_amount_g": active_plan.daily_amount_g,
                "last_refill_date": active_plan.last_refill_date.isoformat() if active_plan.last_refill_date else None,
                "created_at": active_plan.created_at.isoformat(),
                "updated_at": active_plan.updated_at.isoformat(),
                "deleted_at": active_plan.deleted_at.isoformat() if active_plan.deleted_at else None,
                "items_count": len(plan_items),
                "items": plan_items[:3],  # First 3 items
            }
            
            # Validate plan data
            plan_data = _build_feeding_plan_data(active_plan, plan_items)
            if not plan_data.pet_id:
                debug_info["issues"].append("CRITICAL: plan_data.pet_id is missing")
            if not plan_data.food_brand and active_plan.food_brand:
                debug_info["issues"].append("WARNING: food_brand lost during flattenFeedingPlan")
        else:
            debug_info["issues"].append("No active plan found")
        
        # Summarize all plans
        for plan in all_plans:
            debug_info["all_plans_summary"].append({
                "id": plan.id,
                "enabled": plan.enabled,
                "deleted_at": plan.deleted_at.isoformat() if plan.deleted_at else None,
                "created_at": plan.created_at.isoformat(),
            })
        
        return {
            "status": "ok",
            "debug": debug_info,
        }
        
    except Exception as e:
        import traceback
        logger.error(f"[DebugFeedingPlan] Error for pet {pet_id}: {str(e)}")
        logger.error(f"[DebugFeedingPlan] Traceback: {traceback.format_exc()}")
        return {
            "status": "error",
            "error": str(e),
            "pet_id": pet_id,
        }
