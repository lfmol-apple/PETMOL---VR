'use client';

import { petSpeciesEmoji } from '@/lib/petTaxonomy';
import { useBackHandler } from '@/lib/backStack';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, ShoppingCart, X } from 'lucide-react';
import { FoodControlTab, type FoodControlTabFormRequest, type FoodControlTabState } from '@/components/FoodControlTab';
import type { PetHealthProfile } from '@/lib/petHealth';
import { SheetAvatar, SheetHeader, SheetIcon } from '@/components/ui/sheet';
import { careAssetSrc } from '@/lib/careAssets';
import { ModalPortal } from '@/components/ModalPortal';
import { ActivationAskSheet } from './ActivationAskSheet';
import { FoodDurationAdjustSheet, type FoodDurationAdjustResult } from './FoodDurationAdjustSheet';
import { usePushOneTimeAsk } from '@/features/interactions/usePushOneTimeAsk';
import { useNotificationPermissionController } from '@/features/interactions/useNotificationPermissionController';
import { trackV1Metric } from '@/lib/v1Metrics';
import { API_BACKEND_BASE } from '@/lib/api';
import { getToken } from '@/lib/auth-token';
import { localTodayISO } from '@/lib/localDate';
import { resolvePetPhotoUrl } from '@/lib/petPhoto';
import { petDo } from '@/lib/petGender';
import { clearFoodRepurchase, getPendingFoodRepurchase, markFoodRepurchaseIntent, snoozeFoodRepurchase } from '@/lib/foodRepurchase';
import { CoachMark } from '@/components/CoachMark';
import { ProductBarcodeScanner } from '@/components/ProductBarcodeScanner';
import { guessFoodKind, type ScannedProduct } from '@/lib/productScanner';
import { resolveFoodCommerceSnapshot } from '@/features/commerce/homeContextualCommerce';
import { MonetizedOffersList } from '@/features/commerce/MonetizedOffersList';
import { AffiliateCatalogSearch } from '@/features/commerce/AffiliateCatalogSearch';
import { requestUserDecision } from '@/features/interactions/userPromptChannel';

import type { FeedingPlanEntry } from '@/lib/types/homeForms';

export interface FoodItemSheetProps {
  pet: PetHealthProfile;
  onClose: () => void;
  onSaved?: () => void;
  onGoHome?: () => void;
  initialMode?: 'view' | 'buy';
  petPhotoUrl?: string | null;
  racaoEventId?: string | null;
  /** Plano já carregado pela Home — evita abrir vazio enquanto o fetch volta. */
  initialPlan?: FeedingPlanEntry | null;
  /** Vem do card "Já dá pra saber quanto a ração dura?": abre direto o "Editar duração" (uma vez, quando o início do pacote é conhecido). */
  openAdjustOnMount?: boolean;
}

// Sheet-level navigation (page swaps)
type SheetMode = 'view' | 'edit' | 'buy';

// Internal submodes within view — no router.push, no sheet close
type FoodSubMode = 'main' | 'finished' | 'channel';

type PurchaseChannel = 'cobasi' | 'petz' | 'mercadolivre' | 'shopee' | 'loja_fisica' | 'outro';

type FeedingPlanApiItem = {
  id?: string | null;
  label?: string | null;
  food_brand?: string | null;
  package_size_kg?: number | null;
  daily_amount_g?: number | null;
  duration_days?: number | null;
  last_refill_date?: string | null;
  mode?: string | null;
  is_primary?: boolean;
  barcode?: string | null;
  category?: string | null;
  notes?: string | null;
};

type FeedingPlanApiResponse = {
  status: string;
  pet_id: string;
  plan: {
    pet_id?: string | null;
    species?: string | null;
    country_code?: string | null;
    enabled?: boolean | null;
    no_consumption_control?: boolean | null;
    mode?: string | null;
    food_brand?: string | null;
    package_size_kg?: number | null;
    daily_amount_g?: number | null;
    duration_days?: number | null;
    last_refill_date?: string | null;
    safety_buffer_days?: number | null;
    manual_reminder_days_before?: number | null;
    reminder_time?: string | null;
    next_purchase_date?: string | null;
    notes?: string | null;
    items?: FeedingPlanApiItem[];
  } | null;
  estimate?: {
    estimated_end_date?: string | null;
    estimated_days_left?: number | null;
    recommended_alert_date?: string | null;
  } | null;
};

// ── utils ─────────────────────────────────────────────────────────────────────

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][m - 1]}`;
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [, m, d] = iso.split('-').map(Number);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

function parseLocalDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const [y, m, d] = iso.split('T')[0].split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function addDaysLocal(iso: string, days: number): string {
  const start = parseLocalDate(iso);
  if (!start) return iso;
  start.setDate(start.getDate() + days);
  return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
}

function diffFromLocalToday(iso: string): number | null {
  const target = parseLocalDate(iso);
  const today = parseLocalDate(localTodayISO());
  if (!target || !today) return null;
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function normalizeFoodName(raw: string): string {
  const value = (raw || '').trim().replace(/\s+/g, ' ');
  if (!value) return '';
  const words = value.split(' ');
  if (words.length >= 4) {
    const firstTwo = words.slice(0, 2).join(' ').toLowerCase();
    const nextTwo = words.slice(2, 4).join(' ').toLowerCase();
    if (firstTwo === nextTwo) {
      return [...words.slice(0, 2), ...words.slice(4)].join(' ').trim();
    }
  }
  return value;
}

function clearPendingScannedProduct(): void {
  try {
    sessionStorage.removeItem('petmol_pending_scanned_product');
  } catch {
    // non-blocking
  }
}

// ── component ─────────────────────────────────────────────────────────────────

export function FoodItemSheet({ pet, onClose, onSaved, onGoHome, initialMode, petPhotoUrl, initialPlan, openAdjustOnMount }: FoodItemSheetProps) {
  const { permission: pushPermission, requestPermission: requestPushPermission, subscribeToPush, isSubscribed } = useNotificationPermissionController();
  const pushAsk = usePushOneTimeAsk('petmol_food_push_ask_v1', pushPermission === 'default');
  // Pedido logo após o tutor programar a ração — momento em que o benefício
  // ("avisar quando acabar") está mais claro. Ignora a flag global do pedido
  // único: quem dispensou antes é perguntado de novo AQUI, de propósito.
  const [saveAskOpen, setSaveAskOpen] = useState(false);

  // Navigation
  const [mode, setMode]           = useState<SheetMode>(initialMode === 'buy' ? 'buy' : 'view');
  const [subMode, setSubMode]     = useState<FoodSubMode>('main');

  // Food data (populated by hidden FoodControlTab)
  const [foodBrand, setFoodBrand] = useState('');
  const [foodState, setFoodState] = useState<FoodControlTabState>({
    showForm: false, commerceStatus: null, foodBrand: '',
    daysLeft: null, restockDate: null, packageSizeKg: null,
    dailyConsumptionG: null, durationDays: null, startDate: null,
    gtin: null, secondaryItems: [],
  });

  // Partner / commerce
  const [formRequest, setFormRequest]       = useState<FoodControlTabFormRequest | null>(null);

  // UI state
  const [, setBusy]                               = useState(false);
  const [feedback, setFeedback]                   = useState<{ msg: string; tone: 'green' | 'blue' | 'red' } | null>(null);
  const [successMessage, setSuccessMessage]       = useState<string | null>(null);
  const [justSaved, setJustSaved]                 = useState(false);
  const [hasFoodConfigured, setHasFoodConfigured] = useState(false);
  // Declaração explícita "não uso ração" (mode !== 'kibble' + no_consumption_control) —
  // não confundir com "ainda não configurou": aqui o tutor já disse que não quer
  // rastreamento, então a tela não deve insistir em pedir marca/peso/consumo.
  const [isNonKibbleDeclared, setIsNonKibbleDeclared] = useState(false);
  const [declaringNonKibble, setDeclaringNonKibble] = useState(false);
  // "Mudei de ideia" a partir da tela de alimentação caseira: mostra de novo
  // as 3 opções (foto/manual/caseira), igual primeira vez — não pula direto
  // pro formulário manual. Reseta sozinho sempre que o plano é recarregado
  // do servidor (refreshFoodPlan), já que nesse ponto vamos mostrar o estado
  // real de novo, não mais a escolha "finge que está vazio".
  const [showFreshChoice, setShowFreshChoice] = useState(false);
  // "Trocar ração": a antiga só é encerrada DEPOIS que a nova é escolhida — desistir não perde o controle.
  const [replacingFood, setReplacingFood] = useState(false);
  // "Editar duração": o tutor escolhe os dias; aviso do que mudou (com "Desfazer").
  const [showAdjust, setShowAdjust] = useState(false);
  const adjustAutoOpened = useRef(false);
  useEffect(() => {
    if (!openAdjustOnMount || adjustAutoOpened.current || !foodState.startDate) return;
    adjustAutoOpened.current = true;
    setShowAdjust(true);
  }, [openAdjustOnMount, foodState.startDate]);
  const [adjustNotice, setAdjustNotice] = useState<{ from: number | null; to: number } | null>(null);
  const [nextReminderDate, setNextReminderDate]   = useState<string | null>(null);
  const [reminderTime, setReminderTime]           = useState<string | null>(null);
  // Produto recém-escaneado aguardando a escolha "ração principal" vs
  // "petisco/outro alimento" — só usado quando já existe uma ração
  // configurada (ver handleFoodProductConfirmed).
  const [pendingClassifyProduct, setPendingClassifyProduct] = useState<ScannedProduct | null>(null);
  const [foodScanIntent, setFoodScanIntent] = useState<'ask' | 'secondary'>('ask');
  // Quando definido, a tela "Comprar" usa a busca/GTIN desse item
  // secundário (petisco) em vez do item primário (ração) — ver botão
  // "🛒 Comprar" na seção "Outros alimentos".
  const [buyTargetItem, setBuyTargetItem] = useState<{ label: string; query: string; gtin: string | null; packageSizeKg: number | null } | null>(null);
  const [deletingSecondaryId, setDeletingSecondaryId] = useState<string | null>(null);
  // Alterna qual seção a tela principal mostra — ração (controle de peso/
  // tempo) ou petiscos (compra esporádica, sem contagem). Pedido do tutor:
  // as duas seções empilhadas numa rolagem só ficavam confusas pra um
  // usuário com dificuldade; abas simples resolvem sem esconder nada.
  const [viewSection, setViewSection] = useState<'racao' | 'petiscos'>('racao');
  const successMessageTimerRef                    = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollBodyRef                               = useRef<HTMLDivElement>(null);

  const overlayRef = useRef<HTMLDivElement>(null);
  const photoSource = petPhotoUrl
    ?? (pet as { photo_url?: string | null; photo?: string | null }).photo_url
    ?? pet.photo;
  const petPhotoSrc = resolvePetPhotoUrl(photoSource);

  const hasFood  = hasFoodConfigured;
  const estEnd   = foodState.restockDate;

  // Mesma régua de 3 níveis que já colore o pontinho de alerta do card
  // Alimentação da Home (useHomeInteractionCenter: overdue/hoje = critical,
  // até 7 dias = warning, resto = ok) — reaplicada aqui (11/10/2026, pedido
  // do dono) pra caixa "X dias restantes" e o botão "Comprar novamente"
  // também reagirem ao estado real, não ficarem num azul neutro sempre
  // igual. Cor só na borda/leve tingimento, nunca a superfície toda
  // (mesma regra já usada em ParasiteItemSheet: "evite grande superfície
  // rosa/vermelha se uma indicação menor comunica o estado com clareza").
  const foodTone: 'neutral' | 'critical' | 'warning' | 'ok' =
    foodState.daysLeft === null ? 'neutral'
    : foodState.daysLeft <= 0 ? 'critical'
    : foodState.daysLeft <= 7 ? 'warning'
    : 'ok';

  // Chute (não decisão) pra pré-destacar a opção provável na tela de
  // classificação ração x petisco — baseado no nome do produto escaneado
  // (ver guessFoodKind). O tutor sempre confirma; um falso positivo aqui só
  // custa um toque a mais, nunca decide sozinho sem chance de correção.
  const suggestedFoodKind = pendingClassifyProduct
    ? guessFoodKind(`${pendingClassifyProduct.name || ''} ${pendingClassifyProduct.brand || ''}`)
    : null;

  const handleFoodControlStateChange = useCallback((nextState: FoodControlTabState) => {
    setFoodState((previous) => {
      if (
        previous.showForm === nextState.showForm &&
        previous.commerceStatus === nextState.commerceStatus &&
        previous.foodBrand === nextState.foodBrand &&
        previous.daysLeft === nextState.daysLeft &&
        previous.restockDate === nextState.restockDate &&
        previous.packageSizeKg === nextState.packageSizeKg &&
        previous.dailyConsumptionG === nextState.dailyConsumptionG &&
        previous.durationDays === nextState.durationDays &&
        previous.startDate === nextState.startDate
      ) {
        return previous;
      }
      return nextState;
    });
    setFoodBrand((previous) => (previous === nextState.foodBrand ? previous : nextState.foodBrand));
  }, []);

  const clearSuccessMessageTimer = () => {
    if (successMessageTimerRef.current) {
      clearTimeout(successMessageTimerRef.current);
      successMessageTimerRef.current = null;
    }
  };

  const dispatchFoodPlanUpdated = () => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('petmol:feeding-plan-updated', { detail: { petId: pet.pet_id } }));
  };

  const showSuccessAndReturnToMain = (message: string) => {
    clearSuccessMessageTimer();
    setMode('view');
    setSubMode('main');
    setJustSaved(true);

    setFeedback(null);
    setSuccessMessage(`✅ ${message}`);
    successMessageTimerRef.current = setTimeout(() => {
      setSuccessMessage(null);
      successMessageTimerRef.current = null;
    }, 3000);
  };

  const handleEditBackToView = () => {
    clearPendingScannedProduct();
    clearSuccessMessageTimer();
    setFormRequest(null);
    setFeedback(null);

    setSubMode('main');
    setMode('view');
  };

  const handleSubModeBackToMain = () => {
    clearPendingScannedProduct();
    setSubMode('main');

    setFeedback(null);
  };

  // Código de barras é a via principal (leitura exata, sem ambiguidade).
  // Em todos os pontos de alimentação o tutor pode escanear ou digitar o
  // EAN/GTIN; foto da embalagem e busca por nome ficam dentro do detector
  // compartilhado como fallback quando a leitura/código não resolvem.
  //
  // `intent` decide o que acontece depois de confirmar o produto:
  //  - 'ask'       (padrão) — pergunta "ração principal ou petisco?"
  //                 quando já existe uma ração configurada.
  //  - 'secondary' — pula a pergunta, vai direto pra petisco/outro
  //                 alimento (usado pelo botão "+ Adicionar outro
  //                 alimento", onde a intenção já é explícita).
  // Grava o produto escaneado como item primário (ração do dia a dia) ou
  // secundário (petisco/outro alimento) do plano — ambos cabem no mesmo
  // items_json (ver FoodControlTab.tsx), só o secundário não exige peso/
  // duração e não entra no ciclo de "dias restantes"/alerta de reposição.
  // Petisco escolhido como primeiro alimento do pet (nenhuma ração
  // cadastrada ainda) nunca deve abrir o formulário completo de ração —
  // isso obrigava o tutor a ver/preencher um card de "ração principal"
  // vazio só pra conseguir salvar um petisco (bug real reportado: "se
  // escolher petisco tem que abrir petisco e deixar ração pra depois ou
  // nunca"). Salva direto pelo endpoint, sem passar pelo FoodControlTab —
  // a ração fica como item vazio/pendente (o backend sempre exige um
  // primário em items_json), mas o tutor nunca vê essa exigência, só o
  // petisco aparecendo na aba certa.
  const persistFirstPetiscoDirect = async (product: ScannedProduct) => {
    setBusy(true);
    const brand = normalizeFoodName(product.name || product.brand || '') || 'Petisco';
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify({
          mode: 'kibble',
          enabled: true,
          items: [
            { is_primary: true },
            { is_primary: false, food_brand: brand, barcode: product.barcode || null, category: 'food' },
          ],
        }),
      });
      if (!res.ok) throw new Error('save failed');
      dispatchFoodPlanUpdated();
      onSaved?.();
      await refreshFoodPlan();
      setViewSection('petiscos');
      clearSuccessMessageTimer();
      setFeedback(null);
      setSuccessMessage(`✅ ${brand} adicionado aos petiscos`);
      successMessageTimerRef.current = setTimeout(() => {
        setSuccessMessage(null);
        successMessageTimerRef.current = null;
      }, 3000);
    } catch {
      setFeedback({ msg: 'Não deu pra salvar agora. Tente de novo.', tone: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const serializeFeedingItemForSave = (item: FeedingPlanApiItem) => ({
    id: item.id ?? undefined,
    label: item.label ?? undefined,
    food_brand: item.food_brand ?? undefined,
    package_size_kg: item.package_size_kg ?? undefined,
    daily_amount_g: item.daily_amount_g ?? undefined,
    duration_days: item.duration_days ?? undefined,
    last_refill_date: item.last_refill_date ?? undefined,
    mode: item.mode || 'kibble',
    barcode: item.barcode ?? undefined,
    category: item.category ?? undefined,
    notes: item.notes ?? undefined,
    is_primary: Boolean(item.is_primary),
  });

  const buildFeedingPlanSaveBody = (plan: NonNullable<FeedingPlanApiResponse['plan']>, items: FeedingPlanApiItem[]) => ({
    species: plan.species || pet.species || 'dog',
    country_code: plan.country_code || 'BR',
    safety_buffer_days: plan.safety_buffer_days ?? 3,
    manual_reminder_days_before: plan.manual_reminder_days_before ?? null,
    reminder_time: plan.reminder_time ?? null,
    mode: plan.mode || 'kibble',
    enabled: plan.enabled ?? true,
    no_consumption_control: plan.no_consumption_control ?? false,
    next_purchase_date: plan.next_purchase_date ?? null,
    notes: plan.notes ?? null,
    items: items.map(serializeFeedingItemForSave),
  });

  const persistSecondaryFoodDirect = async (product: ScannedProduct) => {
    const brand = normalizeFoodName(product.name || product.brand || '') || 'Petisco';
    const barcode = (product.barcode || '').trim() || null;
    if (!hasFood) {
      void persistFirstPetiscoDirect(product);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        headers: authH(),
        credentials: 'include',
      });
      if (res.status === 404) {
        await persistFirstPetiscoDirect(product);
        return;
      }
      if (!res.ok) throw new Error('fetch failed');
      const payload: FeedingPlanApiResponse = await res.json();
      const plan = payload.plan;
      if (!plan) {
        await persistFirstPetiscoDirect(product);
        return;
      }

      const existingItems = Array.isArray(plan.items) ? plan.items : [];
      const normalizedBrand = brand.trim().toLowerCase();
      const alreadyExists = existingItems.some((item) => {
        if (item?.is_primary) return false;
        const itemBarcode = (item.barcode || '').trim();
        const itemBrand = (item.food_brand || '').trim().toLowerCase();
        return Boolean((barcode && itemBarcode === barcode) || (normalizedBrand && itemBrand === normalizedBrand));
      });

      if (!alreadyExists) {
        const saveRes = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authH() },
          credentials: 'include',
          body: JSON.stringify(buildFeedingPlanSaveBody(plan, [
            ...existingItems,
            {
              food_brand: brand,
              barcode,
              category: 'food',
              mode: 'kibble',
              is_primary: false,
            },
          ])),
        });
        if (!saveRes.ok) throw new Error('save failed');
      }

      dispatchFoodPlanUpdated();
      onSaved?.();
      await refreshFoodPlan();
      setViewSection('petiscos');
      clearSuccessMessageTimer();
      setFeedback(null);
      setSuccessMessage(alreadyExists ? `✅ ${brand} já estava nos petiscos` : `✅ ${brand} adicionado aos petiscos`);
      successMessageTimerRef.current = setTimeout(() => {
        setSuccessMessage(null);
        successMessageTimerRef.current = null;
      }, 3000);
    } catch {
      setFeedback({ msg: 'Não deu pra salvar agora. Tente de novo.', tone: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const persistScannedFoodProduct = (product: ScannedProduct, asPrimary: boolean) => {
    if (!asPrimary) {
      void persistSecondaryFoodDirect(product);
      return;
    }
    try {
      sessionStorage.setItem(
        'petmol_pending_scanned_product',
        JSON.stringify({
          petId: pet.pet_id,
          asPrimary,
          product: {
            ...product,
            category: 'food',
          },
        }),
      );
    } catch {
      // non-blocking
    }
    setFormRequest({ id: Date.now(), mode: 'edit' });
    setMode('edit');
  };

  const replaceFoodWithProduct = async (product: ScannedProduct) => {
    setBusy(true);
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan?reason=switched`, {
        method: 'DELETE',
        headers: authH(),
        credentials: 'include',
      });
      if (!res.ok && res.status !== 404) throw new Error('delete failed');
      trackV1Metric('food_replace_confirmed', { pet_id: pet.pet_id });
      setReplacingFood(false);
      setShowFreshChoice(false);
      // Daqui em diante é o mesmo fluxo da 1ª ração (ciclo novo, começando hoje).
      persistScannedFoodProduct(product, true);
    } catch {
      setFeedback({ msg: 'Não deu pra trocar agora. A ração atual foi mantida.', tone: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const handleFoodProductConfirmed = (product: ScannedProduct, intent: 'ask' | 'secondary' = foodScanIntent) => {
    if (replacingFood) {
      void replaceFoodWithProduct(product);
      return;
    }
    if (!hasFood) {
      // Primeiro cadastro NÃO é garantia de ração principal — o tutor pode
      // muito bem escanear um petisco primeiro (bug real reportado: um
      // produto claramente petisco, ex. contendo "biscoito"/"snack" no
      // nome, virava ração automaticamente sem nunca perguntar). Só pula a
      // pergunta quando o nome não bate com nenhuma palavra de petisco —
      // no caso ambíguo/petisco, mostra a mesma tela de classificação.
      if (guessFoodKind(`${product.name || ''} ${product.brand || ''}`) === 'petisco') {
        setPendingClassifyProduct(product);
        return;
      }
      persistScannedFoodProduct(product, true);
      return;
    }
    if (intent === 'secondary') {
      persistScannedFoodProduct(product, false);
      return;
    }
    setPendingClassifyProduct(product);
  };

  const handleClose = useCallback(() => {
    clearPendingScannedProduct();
    onClose();
  }, [onClose]);
  useBackHandler(true, handleClose);
  useBackHandler(Boolean(pendingClassifyProduct), () => setPendingClassifyProduct(null));

  // ── Recompra: "Comprou?" ao voltar da loja ────────────────────────────────
  const [repurchasePending, setRepurchasePending] = useState(false);
  const [repurchaseBusy, setRepurchaseBusy] = useState(false);

  useEffect(() => {
    const check = () => setRepurchasePending(getPendingFoodRepurchase(pet.pet_id) !== null);
    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
    };
  }, [pet.pet_id]);

  const elapsedCycleDays = (() => {
    if (!foodState.startDate) return 0;
    const start = new Date(`${foodState.startDate}T00:00:00`).getTime();
    const today = new Date(`${localTodayISO()}T00:00:00`).getTime();
    return Number.isFinite(start) ? Math.max(0, Math.round((today - start) / 86_400_000)) : 0;
  })();

  const handleDurationAdjusted = async (result: FoodDurationAdjustResult) => {
    setShowAdjust(false);
    trackV1Metric('food_duration_adjusted', { pet_id: pet.pet_id, from: result.previousDurationDays, to: result.durationDays });
    await refreshFoodPlan();
    dispatchFoodPlanUpdated();
    setAdjustNotice({ from: result.previousDurationDays, to: result.durationDays });
  };

  const handleUndoAdjust = async () => {
    const previous = adjustNotice?.from;
    if (!previous) return;
    setAdjustNotice(null);
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan/adjust`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify({ action: 'set_duration', duration_days: previous }),
      });
      if (!res.ok) throw new Error('undo failed');
      await refreshFoodPlan();
      dispatchFoodPlanUpdated();
    } catch {
      setFeedback({ msg: 'Não deu pra desfazer agora. Tente de novo.', tone: 'red' });
    }
  };

  const handleRepurchaseYes = async () => {
    if (repurchaseBusy) return;
    setRepurchaseBusy(true);
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify({ refill_date: localTodayISO() }),
      });
      if (!res.ok) throw new Error('restock failed');
      trackV1Metric('food_purchase_confirmed', { pet_id: pet.pet_id, source: 'return_from_store' });
      clearFoodRepurchase();
      setRepurchasePending(false);
      await refreshFoodPlan();
      dispatchFoodPlanUpdated();
      showSuccessAndReturnToMain('Novo ciclo iniciado');
    } catch {
      setFeedback({ msg: 'Não deu pra registrar agora. Tente de novo.', tone: 'red' });
    } finally {
      setRepurchaseBusy(false);
    }
  };

  // "Ainda tenho": sem compra ainda, só empurra o fim do ciclo em uma semana.
  const handleStillHasFood = async () => {
    if (repurchaseBusy) return;
    setRepurchaseBusy(true);
    try {
      const target = new Date(`${localTodayISO()}T12:00:00`);
      target.setDate(target.getDate() + 7);
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan/adjust`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify({ action: 'set_end_date', days: 0, target_date: target.toISOString().slice(0, 10) }),
      });
      if (!res.ok) throw new Error('adjust failed');
      trackV1Metric('food_still_has_food', { pet_id: pet.pet_id, source: 'due_card' });
      await refreshFoodPlan();
      dispatchFoodPlanUpdated();
      showSuccessAndReturnToMain('Combinado, avisamos mais pra frente');
    } catch {
      setFeedback({ msg: 'Não deu pra registrar agora. Tente de novo.', tone: 'red' });
    } finally {
      setRepurchaseBusy(false);
    }
  };

  const cycleDue = foodState.daysLeft !== null && foodState.daysLeft <= 3;

  const handleRepurchaseSwitched = () => {
    trackV1Metric('food_repurchase_switched', { pet_id: pet.pet_id });
    clearFoodRepurchase();
    setRepurchasePending(false);
    setFormRequest({ id: Date.now(), mode: 'edit' });
    setMode('edit');
  };

  const handleRepurchaseNotYet = () => {
    trackV1Metric('food_repurchase_not_yet', { pet_id: pet.pet_id });
    snoozeFoodRepurchase();
    setRepurchasePending(false);
  };

  type RefreshedPlanAlert = { recommendedAlertDate: string | null; reminderTime: string | null; brand: string } | null;

  const refreshFoodPlan = async (): Promise<RefreshedPlanAlert> => {
    setShowFreshChoice(false);
    try {
      const response = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        headers: authH(),
        credentials: 'include',
      });

      if (response.status === 404) {
        setHasFoodConfigured(false);
        setIsNonKibbleDeclared(false);
        setNextReminderDate(null);
        setReminderTime(null);
        setFoodBrand('');
        setFoodState({
          showForm: false,
          commerceStatus: null,
          foodBrand: '',
          daysLeft: null,
          restockDate: null,
          packageSizeKg: null,
          dailyConsumptionG: null,
          durationDays: null,
          startDate: null,
          gtin: null,
          secondaryItems: [],
        });
        return null;
      }

      if (!response.ok) return null;
      const payload: FeedingPlanApiResponse = await response.json();
      return applyFeedingPayload(payload);
    } catch {
      // Preserve current view state on transient failures
      return null;
    }
  };

  const applyFeedingPayload = (payload: FeedingPlanApiResponse): RefreshedPlanAlert => {
    {
      const plan = payload.plan;
      const estimate = payload.estimate;

      const items = Array.isArray(plan?.items) ? plan.items : [];
      const primary = items.find((item) => item?.is_primary) ?? items[0] ?? null;

      const brand = normalizeFoodName((primary?.food_brand ?? plan?.food_brand ?? '').trim());
      const packageSizeKg = primary?.package_size_kg ?? plan?.package_size_kg ?? null;
      const dailyConsumptionG = primary?.daily_amount_g ?? plan?.daily_amount_g ?? null;
      const durationDays = primary?.duration_days ?? plan?.duration_days ?? null;
      const startDate = (primary?.last_refill_date ?? plan?.last_refill_date ?? null);
      const gtin = (primary?.barcode || '').trim() || null;
      const secondaryItems = items
        .filter((item) => !item?.is_primary && (item?.food_brand || '').trim())
        .map((item, index) => ({
          id: item.id || `secondary-${index}`,
          brand: (item.food_brand || '').trim(),
          barcode: (item.barcode || '').trim() || null,
          packageSizeKg: item.package_size_kg ?? null,
        }));
      const manualReminderDays = plan?.manual_reminder_days_before ?? null;
      const safetyBufferDays = plan?.safety_buffer_days ?? null;
      const resolvedReminderDays = manualReminderDays ?? safetyBufferDays;
      const startDateOnly = startDate ? startDate.split('T')[0] : null;
      const durationEndDate = startDateOnly && durationDays ? addDaysLocal(startDateOnly, durationDays) : null;
      const estimatedEndDate = estimate?.estimated_end_date ?? durationEndDate ?? plan?.next_purchase_date ?? null;
      const daysLeft = estimate?.estimated_days_left ?? (estimatedEndDate ? diffFromLocalToday(estimatedEndDate) : null);
      const nextReminder = estimate?.recommended_alert_date
        ?? (estimatedEndDate && resolvedReminderDays != null ? addDaysLocal(estimatedEndDate, -resolvedReminderDays) : null);
      const hasPersistedPlan = Boolean(plan && plan.enabled !== false);
      const nonKibbleDeclared = Boolean(
        plan?.no_consumption_control && plan?.mode && plan.mode !== 'kibble' && !brand,
      );
      setIsNonKibbleDeclared(nonKibbleDeclared);

      const hasConfiguredData = Boolean(
        hasPersistedPlan ||
        brand ||
        packageSizeKg != null ||
        dailyConsumptionG != null ||
        durationDays != null ||
        startDate ||
        plan?.next_purchase_date ||
        items.some((item) => Boolean(item?.food_brand || item?.package_size_kg != null || item?.daily_amount_g != null || item?.duration_days != null || item?.last_refill_date)),
      );

      const commerce = resolveFoodCommerceSnapshot({
        brand,
        packageSizeKg: packageSizeKg != null ? String(packageSizeKg) : null,
        daysLeft,
        estimatedEndDate: estimatedEndDate ? fmtDate(estimatedEndDate) : null,
      });

      setHasFoodConfigured(hasConfiguredData);
      setNextReminderDate(nextReminder);
      setReminderTime(plan?.reminder_time ?? null);
      setFoodBrand(brand);
      setFoodState({
        showForm: false,
        commerceStatus: commerce?.status ?? null,
        foodBrand: brand,
        daysLeft,
        restockDate: estimatedEndDate,
        packageSizeKg: packageSizeKg ?? null,
        dailyConsumptionG: dailyConsumptionG ?? null,
        durationDays: durationDays ?? null,
        startDate: startDateOnly,
        gtin,
        secondaryItems,
      });

      return { recommendedAlertDate: nextReminder, reminderTime: plan?.reminder_time ?? null, brand };
    }
  };

  // ── API ────────────────────────────────────────────────────────────────────

  const authH = (): Record<string, string> => {
    const t = getToken();
    return t ? { Authorization: `Bearer ${t}` } : {};
  };

  // "Não uso ração" — declaração explícita e mínima (sem marca, peso, consumo).
  // Feedback do usuário: pra quem dá comida natural/caseira, o card da home
  // deve ficar calmo ("não rastreado"), não insistir em pedir dados que não
  // existem. O backend já suporta isso (mode + no_consumption_control, todo
  // o resto opcional) — só faltava um jeito de declarar isso em 1 toque.
  //
  // POST /feeding/plan é REPLACE, não PATCH — manda só {mode,
  // no_consumption_control, enabled} apagava food_brand/package_size_kg/
  // daily_amount_g de quem já tinha ração cadastrada e clicou aqui por
  // engano (ou pra só declarar "não controlo mais estoque", sem querer
  // perder o histórico). Busca o plano atual primeiro e reenvia os campos
  // dele — só quando NÃO existe plano nenhum ainda é que cai no caso
  // original (declaração do zero, sem marca/peso mesmo).
  const handleDeclareNonKibble = async () => {
    setDeclaringNonKibble(true);
    try {
      let body: Record<string, unknown> = { mode: 'homemade', no_consumption_control: true, enabled: true };
      try {
        const currentRes = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
          headers: authH(),
          credentials: 'include',
        });
        if (currentRes.ok) {
          const currentPayload: FeedingPlanApiResponse = await currentRes.json();
          if (currentPayload.plan) {
            const existingItems = Array.isArray(currentPayload.plan.items) ? currentPayload.plan.items : [];
            body = { ...buildFeedingPlanSaveBody(currentPayload.plan, existingItems), no_consumption_control: true };
          }
        }
      } catch {
        // Sem plano prévio pra preservar (ou falha ao buscar) — segue com a
        // declaração mínima original.
      }
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setFeedback({ msg: 'Não deu pra salvar agora. Tente de novo.', tone: 'red' });
        return;
      }
      await refreshFoodPlan();
      dispatchFoodPlanUpdated();
      onSaved?.();
      showSuccessAndReturnToMain('Combinado — não vamos controlar estoque para esta alimentação.');
    } catch {
      setFeedback({ msg: 'Não deu pra salvar agora. Tente de novo.', tone: 'red' });
    } finally {
      setDeclaringNonKibble(false);
    }
  };

  // "🗑️" por item na aba Petiscos — o backend substitui items_json inteiro
  // a cada save (create_or_update_feeding_plan nunca faz merge), então
  // excluir um item significa: buscar o plano atual, tirar só esse item da
  // lista, e regravar o resto exatamente como veio (nenhum campo novo,
  // nenhum default assumido) pra não corromper a ração principal nem
  // resetar lembrete/duração dela.
  const handleDeleteSecondaryItem = async (itemId: string, itemBrand: string) => {
    const accepted = await requestUserDecision(
      `Excluir "${itemBrand}" da lista de petiscos?`,
      { title: 'Excluir item', tone: 'danger', confirmLabel: 'Excluir' },
    );
    if (!accepted) return;
    setDeletingSecondaryId(itemId);
    try {
      const res = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        headers: authH(),
        credentials: 'include',
      });
      if (!res.ok) throw new Error('fetch failed');
      const payload: FeedingPlanApiResponse = await res.json();
      const plan = payload.plan;
      if (!plan) return;
      const remaining = (plan.items || []).filter((item) => (item.id || '') !== itemId);
      const saveRes = await fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authH() },
        credentials: 'include',
        body: JSON.stringify(buildFeedingPlanSaveBody(plan, remaining)),
      });
      if (!saveRes.ok) throw new Error('save failed');
      dispatchFoodPlanUpdated();
      onSaved?.();
      await refreshFoodPlan();
    } catch {
      setFeedback({ msg: 'Não deu pra excluir agora. Tente de novo.', tone: 'red' });
    } finally {
      setDeletingSecondaryId(null);
    }
  };

  // ── Action handlers ────────────────────────────────────────────────────────

  const handleChannelSelect = (channel: PurchaseChannel) => {
    trackV1Metric('purchase_channel_selected', {
      pet_id: pet.pet_id,
      channel,
      channel_type: channel === 'loja_fisica' || channel === 'outro' ? 'physical' : 'online',
      source: 'food_sheet',
    });
    trackV1Metric('food_purchase_confirmed', { pet_id: pet.pet_id, channel, source: 'channel_picker' });
    void refreshFoodPlan().finally(() => {
      dispatchFoodPlanUpdated();
      showSuccessAndReturnToMain('Novo ciclo iniciado');
    });
  };

  // ── Effects ────────────────────────────────────────────────────────────────

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [handleClose]);

  // Pinta o plano que a Home já tem em memória ANTES do primeiro frame, pra
  // o sheet não abrir no estado "sem ração" enquanto o fetch abaixo volta.
  // O fetch segue rodando e sobrescreve com o dado fresco.
  useLayoutEffect(() => {
    if (!initialPlan) return;
    applyFeedingPayload({
      plan: initialPlan as FeedingPlanApiResponse['plan'],
      estimate: {
        estimated_end_date: initialPlan.estimated_end_date ?? null,
        estimated_days_left: initialPlan.estimated_days_left ?? null,
        recommended_alert_date: initialPlan.next_reminder_date ?? null,
      },
    } as FeedingPlanApiResponse);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pet.pet_id]);

  useEffect(() => {
    void refreshFoodPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pet.pet_id]);

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ petId?: string }>;
      if (custom.detail?.petId && custom.detail.petId !== pet.pet_id) return;
      void refreshFoodPlan();
    };
    window.addEventListener('petmol:feeding-plan-updated', handler as EventListener);
    return () => window.removeEventListener('petmol:feeding-plan-updated', handler as EventListener);
  }, [pet.pet_id]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      clearSuccessMessageTimer();
    };
  }, []);

  useEffect(() => {
    trackV1Metric('food_alert_opened', {
      source: initialMode === 'buy' ? 'food_push' : 'food_sheet',
      pet_id: pet.pet_id,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // Reset submode when switching to view
  useEffect(() => { if (mode === 'view') { setSubMode('main'); setViewSection('racao'); } }, [mode]);

  // Scroll to top when subMode changes so new content is visible from the beginning
  useEffect(() => {
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [subMode]);

  // ── Feedback banner ────────────────────────────────────────────────────────

  const FeedbackBanner = () => {
    if (!feedback) return null;
    const cls = feedback.tone === 'green' ? 'border-green-200 bg-green-50 text-green-900'
              : feedback.tone === 'red'   ? 'border-red-200 bg-red-50 text-red-900'
              :                             'border-blue-200 bg-blue-50 text-blue-900';
    const icon = feedback.tone === 'green' ? '✅' : feedback.tone === 'red' ? '⚠️' : 'ℹ️';
    return (
      <div className={`rounded-xl border px-4 py-3 text-sm flex items-start gap-2 ${cls}`}>
        <span className="flex-shrink-0 mt-0.5">{icon}</span>
        <span>{feedback.msg}</span>
      </div>
    );
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <>
    <FoodDurationAdjustSheet
      open={showAdjust}
      petId={pet.pet_id}
      petLabel={`${petDo(pet)} ${pet.pet_name}`}
      startDate={foodState.startDate}
      elapsedDays={elapsedCycleDays}
      currentDurationDays={foodState.durationDays ?? (foodState.daysLeft != null ? elapsedCycleDays + Math.max(0, foodState.daysLeft) : null)}
      onClose={() => setShowAdjust(false)}
      onAdjusted={(r) => { void handleDurationAdjusted(r); }}
    />
    <ActivationAskSheet
      open={pushAsk.open}
      icon={<Bell className="h-5 w-5" strokeWidth={2.2} />}
      title="Ative as notificações"
      body="Pra você não perder a hora de comprar ração de novo — o PETMOL avisa sozinho quando o estoque estiver acabando."
      ctaLabel="Ativar notificações"
      onActivate={async () => {
        const granted = await requestPushPermission();
        if (granted) await subscribeToPush();
      }}
      onDismiss={pushAsk.dismiss}
    />
    <ActivationAskSheet
      open={saveAskOpen}
      icon={<Bell className="h-5 w-5" strokeWidth={2.2} />}
      title="Ração salva! Ative os avisos"
      body={pushPermission === 'denied'
        ? 'Para o PETMOL avisar quando a ração estiver acabando, permita as notificações do PETMOL nas configurações do aparelho.'
        : 'Agora o PETMOL pode te avisar sozinho quando a ração estiver acabando, antes de faltar.'}
      ctaLabel={pushPermission === 'denied' ? 'Entendi' : 'Ativar notificações'}
      onActivate={async () => {
        if (pushPermission === 'denied') return;
        const granted = pushPermission === 'granted' ? true : await requestPushPermission();
        if (granted) await subscribeToPush();
      }}
      onDismiss={() => setSaveAskOpen(false)}
    />
    <ModalPortal>
      <div ref={overlayRef}
        className="fixed inset-0 z-50 flex items-center justify-center overflow-x-hidden overscroll-x-none touch-pan-y p-4"
        onClick={(e) => { if (e.target === overlayRef.current) handleClose(); }}
      >
        <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-2xl" onClick={handleClose} />

        <div
          className="relative isolate flex w-full max-w-md flex-col overflow-hidden rounded-[26px] bg-white shadow-[0_-8px_50px_-8px_rgba(15,23,42,0.35)] ring-1 ring-black/5 animate-scaleIn touch-manipulation"
          style={{ maxHeight: 'min(92dvh, 760px)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Success overlay */}
          {justSaved && (
            <div className="absolute inset-0 bg-white z-20 flex flex-col items-center justify-center gap-6 text-center p-8 rounded-[28px]">
              {/* Esta tela cobre o cabeçalho (onde fica o X do sheet), então precisa do próprio X. */}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Fechar"
                className="absolute right-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200 active:scale-95"
              >
                <X className="h-5 w-5" strokeWidth={2.3} />
              </button>
              <div className="text-6xl">✅</div>
              <div>
                <h3 className="text-xl font-bold text-gray-900 mb-1">Ração registrada!</h3>
                <p className="text-sm text-gray-500">O prontuário do pet foi atualizado.</p>
              </div>
              <button
                onClick={() => onGoHome?.()}
                className="w-full rounded-2xl bg-[#0056D2] py-3.5 text-[15px] font-black text-white shadow-md shadow-blue-500/20 active:scale-[0.97] transition-all hover:bg-[#004ab8] flex items-center justify-center gap-2"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" />
                </svg>
                Ir para a home
              </button>
              <button onClick={() => setJustSaved(false)} className="text-sm text-gray-400 underline">
                Ver prontuário
              </button>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════
              EDIT / REPLACE MODE
          ═══════════════════════════════════════════════════════════════ */}
          {mode === 'edit' && (
            <>
              <SheetHeader
                tone="petmol"
                title="Editar plano"
                subtitle={pet.pet_name}
                media={<SheetAvatar src={petPhotoSrc} alt={pet.pet_name} fallback={petSpeciesEmoji(pet.species)} />}
                onBack={handleEditBackToView}
              />
              <div className="px-4 pt-3 flex-shrink-0">
                <FeedbackBanner />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <FoodControlTab
                  petId={pet.pet_id} petName={pet.pet_name}
                  species={(pet.species as 'dog' | 'cat') || 'dog'}
                  formRequest={formRequest}
                  embedded
                  hideInternalHeader
                  onRequestBack={handleEditBackToView}
                  onStateChange={handleFoodControlStateChange}
                  onSaved={async (info) => {
                    onSaved?.();
                    await refreshFoodPlan();
                    dispatchFoodPlanUpdated();
                    const isQuickSetup = formRequest?.mode === 'quick_setup';
                    showSuccessAndReturnToMain(
                      info?.deleted ? 'Controle excluído — fica no histórico' : isQuickSetup ? 'Ração salva' : 'Plano atualizado',
                    );
                    if (!info?.deleted && !isSubscribed) setSaveAskOpen(true);
                  }}
                />
              </div>
            </>
          )}

          {/* ═══════════════════════════════════════════════════════════════
              BUY MODE
          ═══════════════════════════════════════════════════════════════ */}
          {mode === 'buy' && (
            <>
              <SheetHeader
                tone="petmol"
                title={buyTargetItem ? `Comprar ${buyTargetItem.label}` : (foodBrand ? `Comprar ${foodBrand}` : 'Comprar ração')}
                subtitle={pet.pet_name}
                media={<SheetIcon tone="onPetmol"><ShoppingCart className="h-5 w-5" strokeWidth={2.2} /></SheetIcon>}
                onBack={() => { setMode('view'); setBuyTargetItem(null); }}
              />
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="p-5 pb-8 space-y-4">
                  {buyTargetItem || foodBrand || foodState.gtin ? (
                    <MonetizedOffersList
                      query={buyTargetItem ? buyTargetItem.query : (foodBrand ? `${foodBrand} ração` : 'ração pet')}
                      packageSizeKg={buyTargetItem ? buyTargetItem.packageSizeKg : foodState.packageSizeKg}
                      gtin={buyTargetItem ? buyTargetItem.gtin : foodState.gtin}
                      petId={pet.pet_id}
                      productLabel={buyTargetItem ? buyTargetItem.label : (foodBrand || 'Ração')}
                      icon={buyTargetItem ? '🦴' : '🥣'}
                      source="food_sheet"
                      ctaType="food_buy_direct"
                      controlType="food"
                    />
                  ) : (
                    <>
                      <AffiliateCatalogSearch
                        petId={pet.pet_id}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setFormRequest({ id: Date.now(), mode: 'quick_setup' });
                          setMode('edit');
                        }}
                        className="w-full py-3 rounded-2xl border border-emerald-200 bg-emerald-50 text-[14px] font-black text-emerald-800 active:scale-[0.98] transition-all"
                      >
                        Já tenho a ração — registrar aqui
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ═══════════════════════════════════════════════════════════════
              VIEW MODE
          ═══════════════════════════════════════════════════════════════ */}
          {mode === 'view' && (
            <>
              <SheetHeader
                tone="petmol"
                title={`Alimentação ${petDo(pet)} ${pet.pet_name}`}
                media={<SheetAvatar src={petPhotoSrc} alt={pet.pet_name} fallback={petSpeciesEmoji(pet.species)} />}
                onClose={subMode === 'main' ? handleClose : undefined}
                onBack={subMode !== 'main' ? handleSubModeBackToMain : undefined}
              />

              {/* Abas Ração / Petiscos — troca qual seção aparece, em vez de
                  empilhar as duas numa rolagem só (pedido do tutor: mais
                  simples e direto pra quem tem dificuldade com o app). */}
              {hasFood && !isNonKibbleDeclared && !showFreshChoice && subMode === 'main' && (
                <div className="px-4 pb-3 flex-shrink-0">
                  <div className="flex rounded-full bg-gray-100 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setViewSection('racao')}
                      className={`flex-1 rounded-full py-2 text-[13px] font-bold transition-all ${viewSection === 'racao' ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-400'}`}
                    >
                      🥣 Ração
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewSection('petiscos')}
                      className={`flex-1 rounded-full py-2 text-[13px] font-bold transition-all ${viewSection === 'petiscos' ? 'bg-white text-amber-700 shadow-sm' : 'text-gray-400'}`}
                    >
                      🦴 Petiscos{foodState.secondaryItems.length > 0 ? ` (${foodState.secondaryItems.length})` : ''}
                    </button>
                  </div>
                </div>
              )}

              {/* Fixed success toast — outside scroll area */}
              {successMessage && (
                <div className="flex-shrink-0 px-4 pb-2">
                  <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
                    {successMessage}
                  </div>
                </div>
              )}

              {/* Scrollable body */}
              <div ref={scrollBodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="px-4 pb-8 space-y-4">
                  {(!hasFood || showFreshChoice) && (
                    <CoachMark id="food-intro">
                      Sabendo o que {pet.pet_name} come, o PETMOL estima quando a ração vai acabar
                      e já facilita a recompra — sem você ficar de olho no saco.
                    </CoachMark>
                  )}
                  {/* ── SEM RAÇÃO ──────────────────────────────────────────── */}
                  {/* Redesenho (18/09/2026, pedido do dono — "principal canal
                      de monetização, está muito mal feita"): a versão antiga
                      usava bg-amber-50 como preenchimento do cartão inteiro,
                      contrariando a própria regra já documentada em
                      lib/careAreaTheme.ts ("Modelo C" — a cor da área aparece
                      só em ícone/eyebrow/detalhe, nunca em superfície grande
                      saturada). Base branca + borda/sombra âmbar sutis,
                      mesmo tratamento já usado em MedicationItemSheet.tsx. */}
                  {(!hasFood || showFreshChoice) && (
                    <div className="rounded-2xl border border-amber-200 bg-white/95 p-5 space-y-4 shadow-sm shadow-amber-100">
                      <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-amber-50 p-2">
                          <img src={careAssetSrc('food')} alt="" className="h-full w-full object-contain" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-[18px] font-black text-gray-900 leading-tight">Como {pet.pet_name} se alimenta?</h3>
                          <p className="text-[12.5px] text-gray-500 mt-0.5">Busque pelo nome ou marca — sem código de barras à mão também dá.</p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <ProductBarcodeScanner
                          label="Escanear código de barras"
                          expectedCategory="food"
                          defaultMode="scan"
                          petId={pet.pet_id}
                          petName={pet.pet_name}
                          allowScanning
                          uniform
                          onProductConfirmed={(product) => {
                            setFoodScanIntent('ask');
                            handleFoodProductConfirmed(product, 'ask');
                          }}
                        />



                        {/* Não usa ração de saco */}
                        <button
                          type="button"
                          onClick={handleDeclareNonKibble}
                          disabled={declaringNonKibble}
                          className="w-full flex items-center justify-center gap-2.5 min-h-[52px] rounded-2xl border border-gray-200 bg-white px-4 text-[14px] font-bold text-gray-700 hover:bg-gray-50 active:scale-[0.98] disabled:opacity-50 transition-all"
                        >
                          <span className="text-lg">🍲</span>
                          {declaringNonKibble ? 'Salvando...' : 'Alimentação Caseira'}
                        </button>

                        {/* Comprar por último (pedido do dono, 19/09/2026): mesmos
                            tamanho/proporção dos outros botões, ação de compra embaixo. */}
                        <button
                          type="button"
                          onClick={() => {
                            trackV1Metric('food_buy_clicked', { pet_id: pet.pet_id, days_left: null });
                            setMode('buy');
                          }}
                          className="w-full flex items-center justify-center gap-2.5 min-h-[52px] rounded-2xl bg-emerald-500 hover:bg-emerald-600 px-4 text-[14px] font-bold text-white shadow-md shadow-emerald-500/25 active:scale-[0.98] transition-all"
                        >
                          <span className="text-lg">🛒</span>
                          Comprar ração
                        </button>

                        <button
                          type="button"
                          onClick={() => { if (showFreshChoice) { setShowFreshChoice(false); setReplacingFood(false); } else handleClose(); }}
                          className="w-full py-2 text-[12px] font-medium text-gray-300 hover:text-gray-500 transition-colors"
                        >
                          {showFreshChoice ? 'Cancelar' : 'Fazer depois'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ── ALIMENTAÇÃO NÃO-RAÇÃO DECLARADA ─────────────────────── */}
                  {hasFood && isNonKibbleDeclared && !showFreshChoice && (
                    <div className="rounded-2xl border border-gray-200 bg-gray-50 p-5 space-y-4">
                      <div>
                        <h3 className="text-[17px] font-bold text-gray-900 leading-tight">Alimentação de {pet.pet_name}</h3>
                        <p className="text-[13px] text-gray-500 mt-1">Você disse que não usa ração de saco — não vamos controlar estoque nem avisar antes de acabar.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowFreshChoice(true)}
                        className="w-full py-3 min-h-[44px] rounded-2xl border border-gray-200 bg-white text-[13px] font-semibold text-gray-600 hover:bg-gray-50 active:scale-95 transition-all"
                      >
                        Na verdade, mudei de ideia
                      </button>
                    </div>
                  )}

                  {/* ── COM RAÇÃO ──────────────────────────────────────────── */}
                  {hasFood && !isNonKibbleDeclared && !showFreshChoice && (
                    <>
                      {/* ─── SUBMODE: main ─────────────────────────────────── */}
                      {subMode === 'main' && (
                        <>
                        {/* ─── SEÇÃO A: RAÇÃO PRINCIPAL ──────────────────────────
                            Só aparece na aba "🥣 Ração" — controle de peso/
                            duração/dias restantes, nunca mistura com os itens
                            esporádicos da aba "🦴 Petiscos". */}
                        {viewSection === 'racao' && (
                        <>
                          {/* 0. Voltou da loja? Reinicia o controle em um toque */}
                          {(cycleDue || (repurchasePending && foodBrand)) && (
                            <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
                              <div>
                                <p className="text-[16px] font-black text-gray-900 leading-tight">Comprou a ração {petDo(pet)} {pet.pet_name}?</p>
                                <p className="text-[13px] text-gray-600 mt-0.5 leading-snug">
                                  Se for a mesma{foodBrand ? ` (${foodBrand})` : ''}, a gente reinicia o controle a partir de hoje.
                                </p>
                              </div>
                              <button type="button" onClick={() => { void handleRepurchaseYes(); }} disabled={repurchaseBusy}
                                className="w-full min-h-[48px] rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-[15px] font-black text-white active:scale-[0.98] transition-all disabled:opacity-60">
                                {repurchaseBusy ? 'Registrando…' : 'Sim, comprei'}
                              </button>
                              <div className="grid grid-cols-2 gap-2">
                                <button type="button" onClick={handleRepurchaseSwitched}
                                  className="min-h-[44px] rounded-2xl border border-gray-200 bg-white text-[13px] font-bold text-gray-700 active:scale-[0.98] transition-all">
                                  Mudei de ração
                                </button>
                                <button type="button" disabled={repurchaseBusy}
                                  onClick={() => { if (cycleDue) void handleStillHasFood(); else handleRepurchaseNotYet(); }}
                                  className="min-h-[44px] rounded-2xl border border-gray-200 bg-white text-[13px] font-bold text-gray-500 active:scale-[0.98] transition-all">
                                  {cycleDue ? 'Ainda tenho' : 'Ainda não'}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* 1. Status principal */}
                          <div className={`rounded-3xl border p-4 ${
                            foodTone === 'critical' ? 'border-red-200 bg-red-50/70'
                            : foodTone === 'warning' ? 'border-amber-200 bg-amber-50/70'
                            : foodTone === 'ok' ? 'border-green-200 bg-green-50/70'
                            : 'border-[#D9E6F7] bg-[#F2F6FC]/70'
                          }`}>
                            {foodState.daysLeft !== null ? (
                              <>
                                <div className="flex items-end gap-3">
                                  <p className="text-[52px] font-black text-gray-900 leading-none tracking-tight">
                                    {Math.max(0, foodState.daysLeft)}
                                  </p>
                                  <div className="pb-1">
                                    <p className="text-[16px] font-bold text-gray-800">
                                      {foodState.daysLeft <= 0 ? 'Ração acabou' : foodState.daysLeft === 1 ? 'dia restante' : 'dias restantes'}
                                    </p>
                                    {estEnd && (
                                      <p className="text-[13px] text-gray-600">
                                        Previsão: <span className="font-semibold text-gray-800">{fmtDateShort(estEnd)}</span>
                                      </p>
                                    )}
                                    {nextReminderDate && (
                                      <p className="text-[13px] text-gray-600">
                                        Próximo alerta: <span className="font-semibold text-gray-800">{fmtDateShort(nextReminderDate)} às {reminderTime ?? '09:00'}</span>
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <p className="mt-3 text-[13px] text-gray-600 leading-snug">
                                  {foodState.daysLeft <= 0
                                    ? 'Está na hora de repor a ração e registrar o novo ciclo.'
                                    : 'Acompanhe a previsão e compre com calma antes de acabar.'}
                                </p>
                                {adjustNotice ? (
                                  <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-white/80 px-3 py-2.5 text-[13px] text-gray-800" role="status">
                                    <span>
                                      {adjustNotice.from && adjustNotice.from !== adjustNotice.to
                                        ? <>Duração alterada de <b>{adjustNotice.from}</b> para <b>{adjustNotice.to} dias</b>.</>
                                        : <>Duração definida em <b>{adjustNotice.to} dias</b>.</>}
                                    </span>
                                    {adjustNotice.from && adjustNotice.from !== adjustNotice.to && (
                                      <button type="button" onClick={() => { void handleUndoAdjust(); }}
                                        className="flex-shrink-0 text-[13px] font-black text-emerald-700 underline underline-offset-2">
                                        Desfazer
                                      </button>
                                    )}
                                  </div>
                                ) : null}
                                {foodState.startDate && (
                                  <button type="button" onClick={() => setShowAdjust(true)}
                                    className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3.5 py-2 text-[13px] font-extrabold text-emerald-700 active:scale-[0.98] transition-all">
                                    Editar duração
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                <p className="text-[15px] text-gray-500 py-1">Ainda não sabemos quando a ração acaba.</p>
                                {foodState.startDate && (
                                  <button type="button" onClick={() => setShowAdjust(true)}
                                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3.5 py-2 text-[13px] font-extrabold text-emerald-700 active:scale-[0.98] transition-all">
                                    Definir quanto dura
                                  </button>
                                )}
                              </>
                            )}
                          </div>

                          {/* 2. Produto atual */}
                          {foodBrand && (
                            <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3 flex items-center gap-3">
                              <span className="text-2xl flex-shrink-0">🥣</span>
                              <div className="flex-1 min-w-0">
                                <p className="text-[15px] font-bold text-gray-900 line-clamp-2 break-words leading-tight">{foodBrand}</p>
                                <p className="text-[12px] text-gray-400">
                                  {[
                                    foodState.packageSizeKg != null
                                      ? `Pacote: ${foodState.packageSizeKg % 1 === 0 ? foodState.packageSizeKg : foodState.packageSizeKg.toFixed(1)} kg`
                                      : null,
                                    foodState.startDate ? `Início: ${fmtDate(foodState.startDate)}` : null,
                                  ].filter(Boolean).join(' · ')}
                                </p>
                              </div>
                            </div>
                          )}

                          {/* 3. Editar plano — logo abaixo do produto, ação
                              principal e única em destaque durante o uso
                              normal (pedido do dono, 12/10/2026: tela
                              carregada demais; "Registrar reposição" e
                              "Comprar novamente" saem daqui por ora —
                              Comprar volta sozinho quando a ração estiver
                              realmente perto de acabar, abaixo). O painel
                              "⋯" (Não uso mais / Excluir plano) saiu — dois
                              caminhos de exclusão (aqui + "Excluir
                              controle" dentro de Editar plano) confundiam;
                              fica só um, lá dentro. */}
                          <button type="button"
                            onClick={() => { setFormRequest({ id: Date.now(), mode: 'edit' }); setMode('edit'); }}
                            className="w-full flex items-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3.5 text-left shadow-sm hover:bg-gray-50 active:scale-[0.98] transition-all"
                          >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 text-gray-500 flex-shrink-0" aria-hidden="true">
                              <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3z" />
                              <path d="M14.5 7.5l3 3" />
                            </svg>
                            <span className="flex-1 min-w-0">
                              <span className="block text-[15px] font-bold text-gray-900">Editar plano</span>
                              <span className="block text-[12px] font-medium text-gray-500">Produto, peso, duração, datas ou fim da ração</span>
                            </span>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-gray-400 flex-shrink-0" aria-hidden="true">
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>

                          {/* Trocar ração (ex.: o veterinário mandou trocar): escolhe a nova
                              pelo mesmo fluxo da 1ª ração; a atual só sai quando a nova é
                              escolhida e fica guardada no histórico. */}
                          <button type="button"
                            onClick={() => {
                              trackV1Metric('food_replace_started', { pet_id: pet.pet_id });
                              setReplacingFood(true);
                              setShowFreshChoice(true);
                            }}
                            className="w-full flex items-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3.5 text-left shadow-sm hover:bg-gray-50 active:scale-[0.98] transition-all"
                          >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 text-gray-500 flex-shrink-0" aria-hidden="true">
                              <path d="M17 3l4 4-4 4" /><path d="M3 11V9a2 2 0 0 1 2-2h16" />
                              <path d="M7 21l-4-4 4-4" /><path d="M21 13v2a2 2 0 0 1-2 2H3" />
                            </svg>
                            <span className="flex-1 min-w-0">
                              <span className="block text-[15px] font-bold text-gray-900">Trocar ração</span>
                              <span className="block text-[12px] font-medium text-gray-500">Mudou de ração? A atual fica guardada no histórico</span>
                            </span>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-gray-400 flex-shrink-0" aria-hidden="true">
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>

                          {/* Feedback banner */}
                          <FeedbackBanner />

                          {/* "Comprar novamente" sempre visível (pedido do dono,
                              12/10/2026): dá pra comprar agora, sem esperar a
                              ração acabar. Verde no estado normal; âmbar/vermelho
                              quando está perto de acabar (foodTone). */}
                          <button type="button"
                            onClick={() => {
                              trackV1Metric('food_buy_clicked', { pet_id: pet.pet_id, days_left: foodState.daysLeft });
                              if (foodBrand) markFoodRepurchaseIntent(pet.pet_id, foodBrand);
                              if (foodBrand) {
                                // Avisa o servidor: se ele não registrar o pacote, chega 1 lembrete no dia seguinte.
                                void fetch(`${API_BACKEND_BASE}/health/pets/${pet.pet_id}/feeding/repurchase-intent`, {
                                  method: 'POST', headers: authH(), credentials: 'include', keepalive: true,
                                }).catch(() => {});
                              }
                              setMode('buy');
                            }}
                            className={`w-full py-3.5 rounded-2xl active:scale-[0.97] transition-all text-[15px] font-black text-white flex items-center justify-center gap-2.5 ${
                              foodTone === 'critical' ? 'bg-red-600 hover:bg-red-700 shadow-lg shadow-red-900/20'
                              : foodTone === 'warning' ? 'bg-amber-500 hover:bg-amber-600 shadow-lg shadow-amber-900/20'
                              : 'bg-emerald-500 hover:bg-emerald-600 shadow-md shadow-emerald-500/25'
                            }`}
                          >
                            <span className="text-lg">🛒</span>
                            Comprar novamente
                          </button>
                        </>
                        )}

                        {/* ─── SEÇÃO B: PETISCOS E OUTROS ────────────────────────
                            Só aparece na aba "🦴 Petiscos" — compra esporádica,
                            sem controle de peso/duração/dias restantes. */}
                        {viewSection === 'petiscos' && (
                        <>
                          <p className="px-1 text-[12px] text-gray-400">Sem controle de dias — compre quando precisar.</p>

                          {foodState.secondaryItems.length > 0 && (
                            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 px-4 py-3 space-y-2.5">
                              {foodState.secondaryItems.map((item) => (
                                <div key={item.id} className="rounded-xl bg-white border border-amber-100 px-3 py-3 space-y-3">
                                  <div className="flex items-center gap-3">
                                    <span className="text-xl flex-shrink-0">🦴</span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-[14px] font-bold text-gray-900 line-clamp-2 break-words leading-tight">{item.brand}</p>
                                      {item.packageSizeKg != null && (
                                        <p className="text-[11px] text-gray-400">
                                          {item.packageSizeKg % 1 === 0 ? item.packageSizeKg : item.packageSizeKg.toFixed(1)} kg
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBuyTargetItem({
                                        label: item.brand,
                                        query: item.brand,
                                        gtin: item.barcode,
                                        packageSizeKg: item.packageSizeKg,
                                      });
                                      setMode('buy');
                                    }}
                                    className="w-full rounded-2xl bg-emerald-500 hover:bg-emerald-600 px-4 py-3 min-h-[48px] text-[14px] font-black text-white active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                                  >
                                    <span>🛒</span>
                                    Comprar novamente
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { void handleDeleteSecondaryItem(item.id, item.brand); }}
                                    disabled={deletingSecondaryId === item.id}
                                    className="w-full py-1 text-[11px] font-semibold text-gray-400 hover:text-red-500 active:scale-[0.98] transition-all disabled:opacity-50"
                                  >
                                    {deletingSecondaryId === item.id ? 'Removendo...' : 'Remover petisco'}
                                  </button>
                                </div>
                              ))}
                              <div className="pt-1">
                                <ProductBarcodeScanner
                                  label="Adicionar outro alimento"
                                  expectedCategory="food"
                                  defaultMode="scan"
                                  petId={pet.pet_id}
                                  petName={pet.pet_name}
                                  allowScanning
                                  onProductConfirmed={(product) => {
                                    setFoodScanIntent('secondary');
                                    handleFoodProductConfirmed(product, 'secondary');
                                  }}
                                />
                              </div>
                            </div>
                          )}
                          {foodState.secondaryItems.length === 0 && (
                            <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/40 p-3">
                              <ProductBarcodeScanner
                                label="Adicionar petisco ou outro alimento"
                                expectedCategory="food"
                                defaultMode="scan"
                                petId={pet.pet_id}
                                petName={pet.pet_name}
                                allowScanning
                                onProductConfirmed={(product) => {
                                  setFoodScanIntent('secondary');
                                  handleFoodProductConfirmed(product, 'secondary');
                                }}
                              />
                            </div>
                          )}
                        </>
                        )}
                        </>
                      )}

                      {/* ─── SUBMODE: channel ───────────────────────────────── */}
                      {subMode === 'channel' && (
                        <div className="space-y-4 pt-1">
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Compra registrada ✅</p>
                            <h3 className="text-[20px] font-black text-gray-900 leading-tight mt-1">Onde você comprou?</h3>
                            <p className="text-[13px] text-gray-400 mt-0.5">Opcional — nos ajuda a melhorar.</p>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            {(
                              [
                                ['cobasi', 'Cobasi'],
                                ['petz', 'Petz'],
                                ['mercadolivre', 'Mercado Livre'],
                                ['shopee', 'Shopee'],
                                ['loja_fisica', 'Loja física'],
                                ['outro', 'Outro'],
                              ] as [PurchaseChannel, string][]
                            ).map(([id, label]) => (
                              <button type="button" key={id} onClick={() => handleChannelSelect(id)}
                                className="py-3.5 rounded-2xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 active:scale-95 transition-all">
                                {label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => { void refreshFoodPlan().finally(() => { dispatchFoodPlanUpdated(); showSuccessAndReturnToMain('Novo ciclo iniciado'); }); }}
                            className="w-full text-center text-sm text-gray-400 hover:text-gray-600 min-h-[44px] py-3 transition-colors">
                            Pular
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      {/* Passo de classificação ração x petisco — tela cheia dedicada em vez
          de modal pequeno em cima da tela principal (já lotada). Pedido do
          tutor: precisa ser óbvio até pra quem tem dificuldade com apps,
          então cada opção já explica o que ela significa (mesmo texto das
          seções "Ração principal"/"Petiscos e outros" da tela principal,
          pra reforçar o mesmo modelo mental em vez de introduzir termos
          novos aqui). */}
      {pendingClassifyProduct && (
        <ModalPortal>
          <div className="fixed inset-0 z-[210] flex flex-col bg-white">
            <div className="flex items-center px-4 pt-4 pb-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setPendingClassifyProduct(null)}
                className="w-11 h-11 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 hover:bg-gray-200 active:scale-90 transition-all"
                aria-label="Cancelar"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-4 h-4">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 pb-10 flex flex-col items-center justify-center gap-7 text-center">
              <div>
                <p className="text-[44px] leading-none mb-3">🛒</p>
                <h3 className="text-[22px] font-black text-gray-900 leading-tight">
                  {pendingClassifyProduct.name ? `O que é "${pendingClassifyProduct.name}"?` : 'O que é esse produto?'}
                </h3>
                <p className="text-[14px] text-gray-500 mt-2 max-w-[280px] mx-auto">
                  Toque na opção certa para {pet.pet_name}
                </p>
              </div>

              <div className="w-full max-w-sm space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    const product = pendingClassifyProduct;
                    setPendingClassifyProduct(null);
                    if (product) persistScannedFoodProduct(product, true);
                  }}
                  className={`w-full flex items-center gap-4 p-5 rounded-3xl border-2 border-blue-500 bg-blue-50 hover:bg-blue-100 active:scale-[0.98] transition-all text-left ${suggestedFoodKind === 'racao' ? 'ring-2 ring-blue-300 ring-offset-2' : ''}`}
                >
                  <span className="text-4xl flex-shrink-0">🥣</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[17px] font-black text-blue-950">Ração de todo dia</p>
                      {suggestedFoodKind === 'racao' && (
                        <span className="rounded-full bg-blue-600 text-white text-[10px] font-bold uppercase tracking-wide px-2 py-0.5">Achamos que é isso</span>
                      )}
                    </div>
                    <p className="text-[13px] text-blue-900/70 mt-0.5">Controla peso e avisa quando for acabar</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const product = pendingClassifyProduct;
                    setPendingClassifyProduct(null);
                    if (product) persistScannedFoodProduct(product, false);
                  }}
                  className={`w-full flex items-center gap-4 p-5 rounded-3xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 active:scale-[0.98] transition-all text-left ${suggestedFoodKind === 'petisco' ? 'ring-2 ring-amber-300 ring-offset-2' : ''}`}
                >
                  <span className="text-4xl flex-shrink-0">🦴</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[17px] font-black text-amber-950">Petisco ou extra</p>
                      {suggestedFoodKind === 'petisco' && (
                        <span className="rounded-full bg-amber-600 text-white text-[10px] font-bold uppercase tracking-wide px-2 py-0.5">Achamos que é isso</span>
                      )}
                    </div>
                    <p className="text-[13px] text-amber-900/70 mt-0.5">Compra ocasional, sem contar os dias</p>
                  </div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setPendingClassifyProduct(null)}
                className="text-[13px] font-semibold text-gray-400 hover:text-gray-600 transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </ModalPortal>
    </>
  );
}
