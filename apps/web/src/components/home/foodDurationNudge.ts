/**
 * "Quanto dura?" — lembrete dentro do app para quem cadastrou a ração SEM prazo ("Ainda não sei" ou em branco,
 * cadastro rápido). Nesse caso o plano fica sem data de fim e sem aviso; depois de alguns dias de uso o tutor já
 * tem uma ideia do consumo, então a Home pergunta de novo — no máximo 3 vezes, com 7 dias de pausa, e só enquanto
 * o plano continuar sem prazo. Função pura + localStorage, no mesmo molde da "segunda chance" da ração.
 */
import type { FeedingPlanEntry } from '@/lib/types/homeForms';

export const DURATION_NUDGE_MIN_DAYS_IN_USE = 5;
export const DURATION_NUDGE_MAX = 3;
export const DURATION_NUDGE_GAP_DAYS = 7;
const key = (petId: string) => `petmol_food_duration_nudge:${petId}`;
const DAY_MS = 86400000;

export interface DurationNudgeState { count: number; lastAt: number | null }

export function readDurationNudge(petId: string): DurationNudgeState {
  try {
    const raw = window.localStorage.getItem(key(petId));
    if (!raw) return { count: 0, lastAt: null };
    const parsed = JSON.parse(raw) as Partial<DurationNudgeState>;
    return { count: Number(parsed.count) || 0, lastAt: parsed.lastAt ? Number(parsed.lastAt) : null };
  } catch {
    return { count: 0, lastAt: null };
  }
}

/** Registra que o card foi usado/dispensado agora: conta mais 1 e começa a pausa de 7 dias. */
export function recordDurationNudge(petId: string, now: number = Date.now()): DurationNudgeState {
  const next = { count: readDurationNudge(petId).count + 1, lastAt: now };
  try { window.localStorage.setItem(key(petId), JSON.stringify(next)); } catch { /* sem storage: só não lembra */ }
  return next;
}

/** Dias desde o início do pacote (YYYY-MM-DD, calendário local); null se a data não existir/for inválida. */
export function daysInUse(lastRefillDate: string | null | undefined, now: number = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(lastRefillDate ?? '');
  if (!m) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const today = new Date(now);
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.round((todayMid - start) / DAY_MS);
}

/** O plano tem ração cadastrada mas nenhum prazo (nem duração, nem data de fim prevista). */
export function planHasFoodButNoDuration(plan: FeedingPlanEntry | null | undefined): boolean {
  if (!plan) return false;
  const brand = String(plan.food_brand ?? plan.brand ?? '').trim();
  const hasProduct = Boolean(brand) || Boolean(plan.items?.some((i) => String(i?.food_brand ?? '').trim()));
  if (!hasProduct) return false;
  const hasDuration = typeof plan.duration_days === 'number' && plan.duration_days > 0;
  const hasEnd = Boolean(plan.estimated_end_date);
  return !hasDuration && !hasEnd;
}

export function shouldShowDurationNudge(args: {
  plan: FeedingPlanEntry | null | undefined;
  state: DurationNudgeState;
  now?: number;
}): boolean {
  const { plan, state, now = Date.now() } = args;
  if (!planHasFoodButNoDuration(plan)) return false;
  const used = daysInUse(plan?.last_refill_date, now);
  if (used == null || used < DURATION_NUDGE_MIN_DAYS_IN_USE) return false;
  if (state.count >= DURATION_NUDGE_MAX) return false;
  if (state.lastAt == null) return true;
  return now - state.lastAt >= DURATION_NUDGE_GAP_DAYS * DAY_MS;
}
