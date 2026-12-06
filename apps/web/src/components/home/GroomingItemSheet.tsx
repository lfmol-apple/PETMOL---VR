'use client';

import { petSpeciesEmoji } from '@/lib/petTaxonomy';
import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api';
import { getToken } from '@/lib/auth-token';
import type { GroomingRecord, GroomingType } from '@/lib/types/home';
import { Bell, Check, Home, Trash2, X } from 'lucide-react';
import { ActivationAskSheet } from './ActivationAskSheet';
import { usePushOneTimeAsk } from '@/features/interactions/usePushOneTimeAsk';
import { useNotificationPermissionController } from '@/features/interactions/useNotificationPermissionController';
import { SheetAvatar, SheetHeader, SheetShell, SHEET_Z } from '@/components/ui/sheet';
import { ReminderPicker } from '@/components/ReminderPicker';
import { dateToLocalISO, localTodayISO } from '@/lib/localDate';
import { resolvePetPhotoUrl } from '@/lib/petPhoto';
import { careAssetSrc } from '@/lib/careAssets';
import { CARE_STATE, careStateFromDaysUntilDue } from '@/lib/careState';
import { scheduleUniqueReminder, buildRemindAt, subtractDays } from '@/features/notifications/pushService';
import { DateField } from '@/components/ui/DateField';
import { groomingInsights, suggestedInterval } from '@/lib/groomingInsights';
import { groomingSchedules } from '@/lib/groomingSchedules';
import { DEFAULT_GROOMING_ROUTINE, effectiveGroomingRecords, saveGroomingRoutine, type GroomingRoutineConfig } from '@/lib/groomingRoutine';

const PRIMARY_BTN = 'bg-[#0056D2] hover:bg-[#004ab8] active:bg-[#003f9e] text-white shadow-lg shadow-blue-500/25';

// ── Helpers ──────────────────────────────────────────────────────────────────
function groomingLabel(type: string): { icon: string; label: string } {
  if (type === 'bath') return { icon: '🛁', label: 'Banho' };
  if (type === 'grooming') return { icon: '✂️', label: 'Tosa' };
  return { icon: '🛁✂️', label: 'Banho e Tosa' };
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return dateToLocalISO(dt);
}

/** "2026-10-19" → "Segunda-feira" (ajuda a fixar a data na cabeça). */
function weekdayLabel(iso: string): string {
  const [y, m, d] = (iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  const w = new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long' });
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function parseRescheduleHistory(v: unknown): Array<{ from: string | null; to: string; at: string }> {
  if (Array.isArray(v)) return v as Array<{ from: string | null; to: string; at: string }>;
  if (typeof v === 'string' && v.trim()) {
    try { const j = JSON.parse(v); return Array.isArray(j) ? j : []; } catch { return []; }
  }
  return [];
}

function diffDays(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const clean = dateStr.split('T')[0];
  const [y, m, d] = clean.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / 86400000);
}

function fmtDate(s?: string | null): string {
  if (!s) return '—';
  const clean = s.split('T')[0];
  const [y, m, d] = clean.split('-').map(Number);
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const TYPE_LABELS: Record<GroomingType, string> = {
  bath: 'Banho',
  grooming: 'Tosa',
  bath_grooming: 'Banho + Tosa',
};

const FREQ_DEFAULTS: Record<GroomingType, number> = {
  bath: 21,
  grooming: 45,
  bath_grooming: 30,
};

function buildWhatsAppUrl(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.startsWith('55') ? digits : `55${digits}`;
  return `https://wa.me/${normalized}`;
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

function resolveRemindAt(nextDateStr: string, daysBefore: number, time: string): string | null {
  const now = new Date();
  for (const d of [daysBefore, 3, 1, 0]) {
    const candidate = buildRemindAt(d > 0 ? subtractDays(nextDateStr, d) : nextDateStr, time);
    if (new Date(candidate) > now) return candidate;
  }
  return null;
}

function computeStatus(nextDate?: string | null) {
  const diff = diffDays(nextDate);
  const key = careStateFromDaysUntilDue(diff);
  const s = CARE_STATE[key];
  let label = diff === null ? 'Sem agendamento' : s.label;
  // Passou da data: o app não sabe se o banho não aconteceu ou só não foi registrado,
  // então o topo não acusa ("Atrasado há N dias", em vermelho) — diz a data prevista, em âmbar.
  const overdue = diff != null && diff < 0;
  if (overdue) label = `Previsto para ${fmtDate(nextDate)}`;
  else if (diff === 0) label = 'Hoje';
  else if (diff != null && diff > 0) label = `Em ${diff} dia${diff !== 1 ? 's' : ''}`;
  return { key, label, bg: s.chip, text: overdue ? 'text-amber-700' : s.chipText, dot: s.dot, overdue };
}

// ── Types ────────────────────────────────────────────────────────────────────
interface GroomingItemSheetProps {
  petId: string;
  petName?: string;
  petSpecies?: string;
  petPhotoUrl?: string | null;
  groomingRecords: GroomingRecord[];
  /** Lembretes de banho/tosa do pet (ativo por padrão). Desativado: nada é lembrado e a banheirinha fica com o risquinho. */
  routine?: GroomingRoutineConfig;
  onRoutineChange?: (cfg: GroomingRoutineConfig) => void;
  /** 'quick' (padrão): tela curta com uma ação só; 'full': histórico e ajustes completos. */
  initialPanel?: 'quick' | 'full';
  onClose: () => void;
  onGoHome?: () => void;
  onRefresh: () => Promise<void>;
}

type ViewMode = 'view' | 'add' | 'edit';

// ── Component ────────────────────────────────────────────────────────────────
export function GroomingItemSheet({
  petId,
  petName,
  petSpecies,
  petPhotoUrl,
  groomingRecords,
  routine = DEFAULT_GROOMING_ROUTINE,
  onRoutineChange,
  initialPanel = 'quick',
  onClose,
  onRefresh,
  onGoHome,
}: GroomingItemSheetProps) {
  const petPhotoSrc = resolvePetPhotoUrl(petPhotoUrl);
  const [mode, setMode] = useState<ViewMode>('view');
  const [panel, setPanel] = useState<'quick' | 'full'>(initialPanel);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const { permission: pushPermission, requestPermission: requestPushPermission, subscribeToPush } = useNotificationPermissionController();
  const pushAsk = usePushOneTimeAsk('petmol_grooming_push_ask_v1', pushPermission === 'default');

  useEffect(() => {
    void onRefresh();
    // onRefresh is intentionally excluded to avoid effect loops when parent recreates callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [petId]);

  const sorted = [...groomingRecords].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  const last = sorted[0] ?? null;
  const nextEditableRecord = sorted.find((r) => !!r.next_recommended_date) ?? last;
  // Agendamento (atraso/"Já deu?"): só conta o que vale — desativado = nada; retomado = só registros novos.
  const paused = routine.active === false;
  const effective = effectiveGroomingRecords(sorted, routine);
  const schedLast = effective[0] ?? null;
  // Rotinas por TIPO (banho a cada 10 dias, banho e tosa a cada 30…), só para MOSTRAR cada uma; nada é recalculado.
  const schedules = groomingSchedules(effective);
  const nextDate = schedLast?.next_recommended_date?.split('T')[0] ?? null;
  const status = computeStatus(nextDate);

  // ── Add form ──────────────────────────────────────────────────────────────
  const [addForm, setAddForm] = useState({
    date: localTodayISO(),
    type: 'bath_grooming' as GroomingType,
    location: '',
    location_phone: '',
    frequency_days: String(FREQ_DEFAULTS['bath_grooming']),
    reminder_days: '3',
    reminder_time: '09:00',
  });

  // ── Edit form ─────────────────────────────────────────────────────────────
  const [editRecord, setEditRecord] = useState<GroomingRecord | null>(null);
  const [editForm, setEditForm] = useState({
    date: '',
    type: 'bath_grooming' as GroomingType,
    location: '',
    location_phone: '',
    frequency_days: String(FREQ_DEFAULTS['bath_grooming']),
    reminder_days: '3',
    reminder_time: '09:00',
  });
  const [justSavedPhone, setJustSavedPhone] = useState<string | null>(null);

  // ── Start add (pre-fill from last record) ────────────────────────────────
  function startAdd() {
    const lastWithContact = sorted.find(r => r.location || r.location_phone);
    setAddForm(f => ({
      ...f,
      date: localTodayISO(),
      location: lastWithContact?.location || '',
      location_phone: lastWithContact?.location_phone || '',
    }));
    setMode('add');
  }

  // ── "Já deu?" / mudar a data do próximo ───────────────────────────────────
  // quick: 'did' = já fez (registra com a data escolhida) · 'when' = quando vai ser (só muda a data do próximo)
  const [quick, setQuick] = useState<null | 'did' | 'when'>(null);
  const [quickDate, setQuickDate] = useState<string>(localTodayISO());
  // Formulário "Registrar banho": tipo, repetir a cada (dias), lembrete e petshop — tudo pré-preenchido.
  const [quickType, setQuickType] = useState<GroomingType>('bath_grooming');
  const [quickFreq, setQuickFreq] = useState('15');
  const [quickDaysBefore, setQuickDaysBefore] = useState('3');
  const [quickTime, setQuickTime] = useState('09:00');
  const [quickPlace, setQuickPlace] = useState('');
  const [quickPhone, setQuickPhone] = useState('');
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  function openQuick(kind: 'did' | 'when', from?: GroomingRecord) {
    setQuick(kind);
    // 'did': hoje; 'when': a data que já está programada (se ainda não passou) ou amanhã
    const programada = nextDate && nextDate >= localTodayISO() ? nextDate : addDays(localTodayISO(), 1);
    setQuickDate(kind === 'did' ? localTodayISO() : programada);
    if (kind === 'did') {
      // Tocou numa rotina da lista: usa o que o TUTOR já definiu naquela rotina (tipo, intervalo, hora, petshop).
      const base = from ?? last;
      setQuickType(from ? from.type : last?.type === 'bath' ? 'bath' : 'bath_grooming');   // quase ninguém faz só tosa
      setQuickFreq(String(base?.frequency_days ?? 15));        // padrão 15; o tutor muda para quantos quiser
      setQuickTime(base?.scheduled_time || '09:00');
      setQuickDaysBefore(String(base?.alert_days_before ?? 3));
      setQuickPlace(base?.location || '');
      setQuickPhone(base?.location_phone || '');
    }
    scrollBodyRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }
  function closeQuick() { setQuick(null); }

  // "Já dei": registra o serviço com a data escolhida, repetindo tipo, local e rotina do último registro.
  async function handleQuickDid() {
    const freq = parseInt(quickFreq, 10);
    if (!Number.isFinite(freq) || freq < 1 || freq > 365) { showToast('⚠️ Informe de quantos em quantos dias repetir (1 a 365).'); return; }
    const before = parseInt(quickDaysBefore, 10);
    const ok = await submitAdd({
      date: quickDate,
      type: quickType,
      location: quickPlace.trim(),
      location_phone: quickPhone.trim(),
      frequency_days: String(freq),
      reminder_days: String(Number.isFinite(before) && before >= 0 ? before : 3),
      reminder_time: quickTime || '09:00',
    });
    if (ok) closeQuick();
  }

  // "Quando vai ser": só muda a data do PRÓXIMO (o histórico não é tocado) e guarda o reagendamento.
  async function handleQuickWhen() {
    if (!schedLast) return;
    setSaving(true);
    try {
      const token = getToken();
      if (!token) { showToast('⚠️ Sessão expirada. Faça login novamente.'); return; }
      const history = [
        ...parseRescheduleHistory(schedLast.reschedule_history),
        { from: schedLast.next_recommended_date ? schedLast.next_recommended_date.split('T')[0] : null, to: quickDate, at: new Date().toISOString() },
      ];
      const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming/${schedLast.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          next_recommended_date: quickDate,
          reminder_enabled: true,
          rescheduled_count: (schedLast.rescheduled_count ?? 0) + 1,
          reschedule_history: history,
        }),
      });
      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        showToast(`❌ Erro ao agendar (${res.status}). ${errorText || 'Tente novamente.'}`);
        return;
      }
      try {
        const remindAt = resolveRemindAt(quickDate, schedLast.alert_days_before ?? 3, schedLast.scheduled_time || '09:00');
        const t = getToken();
        if (remindAt && t) {
          const { icon, label } = groomingLabel(schedLast.type);
          const petshopName = schedLast.location?.trim();
          void scheduleUniqueReminder({
            pet_id: petId,
            type: 'grooming',
            title: `${icon} ${label}: ${petName || 'seu pet'}`,
            body: petshopName
              ? `Agendar ${label.toLowerCase()} do ${petName || 'seu pet'} · Toque para falar com ${petshopName} 🐾`
              : `Hora de agendar o ${label.toLowerCase()} do ${petName || 'seu pet'} no petshop 🐾`,
            remind_at: remindAt,
          }, t);
        }
      } catch { /* push é best-effort */ }
      closeQuick();
      showToast(`📅 Combinado! Próximo: ${fmtDate(quickDate)}`);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  // ── Histórico mais rico + intervalo sugerido ────────────────────────────────
  const refType: GroomingType = last?.type ?? 'bath_grooming';
  // Médias e sugestões POR TIPO: banho semanal e banho e tosa mensal não podem se misturar numa média só.
  const typeKey = schedLast?.type ?? last?.type;
  const insightsAll = groomingInsights(sorted);
  const insightsType = groomingInsights(sorted.filter((r) => r.type === typeKey));
  const insights = { ...insightsAll, typicalDays: insightsType.typicalDays, averageDays: insightsType.averageDays };
  // Intervalo entre um serviço e o anterior DO MESMO TIPO (é o que o tutor entende como "a cada X dias").
  const gapById = new Map<string, number | null>();
  for (const t of new Set(sorted.map((r) => r.type))) {
    const subset = sorted.filter((r) => r.type === t);
    groomingInsights(subset).gapsDays.forEach((g, i) => gapById.set(subset[i].id, g));
  }
  const [showAllHistory, setShowAllHistory] = useState(false);
  // Tela simples: histórico e lembretes ficam FECHADOS (uma linha cada) até o tutor tocar.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const HISTORY_PREVIEW = 3;
  const visibleHistory = showAllHistory ? sorted : sorted.slice(0, HISTORY_PREVIEW);
  const suggestionKey = `petmol_groom_interval_dismissed_${petId}`;
  const [dismissedSuggestion, setDismissedSuggestion] = useState<number | null>(() => {
    try { const v = window.localStorage.getItem(suggestionKey); return v ? Number(v) : null; } catch { return null; }
  });
  const suggested = !paused && schedLast ? suggestedInterval(insights.typicalDays, schedLast.frequency_days) : null;
  const showSuggestion = suggested != null && suggested !== dismissedSuggestion;

  function dismissSuggestion() {
    if (suggested == null) return;
    setDismissedSuggestion(suggested);
    try { window.localStorage.setItem(suggestionKey, String(suggested)); } catch { /* melhor esforço */ }
  }

  // "Usar N dias": troca só o intervalo do lembrete (e a data do próximo a partir do último serviço).
  async function handleUseSuggested() {
    if (!schedLast || suggested == null) return;
    setSaving(true);
    try {
      const token = getToken();
      if (!token) { showToast('⚠️ Sessão expirada. Faça login novamente.'); return; }
      const next = addDays(schedLast.date.slice(0, 10), suggested);
      const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming/${schedLast.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ frequency_days: suggested, next_recommended_date: next, reminder_enabled: true }),
      });
      if (!res.ok) { showToast(`❌ Erro ao atualizar (${res.status}).`); return; }
      try {
        const remindAt = resolveRemindAt(next, schedLast.alert_days_before ?? 3, schedLast.scheduled_time || '09:00');
        const t = getToken();
        if (remindAt && t) {
          const { icon, label } = groomingLabel(schedLast.type);
          void scheduleUniqueReminder({
            pet_id: petId, type: 'grooming', title: `${icon} ${label}: ${petName || 'seu pet'}`,
            body: `Hora de agendar o ${label.toLowerCase()} do ${petName || 'seu pet'} no petshop 🐾`, remind_at: remindAt,
          }, t);
        }
      } catch { /* push é best-effort */ }
      showToast(`✅ Pronto! Avisos a cada ${suggested} dias.`);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  // ── Desativar / retomar os lembretes de banho e tosa ───────────────────────
  const [routineBusy, setRoutineBusy] = useState(false);
  const [resumePromptHidden, setResumePromptHidden] = useState(false);
  async function toggleRoutine(nextActive: boolean) {
    if (routineBusy) return;
    setRoutineBusy(true);
    try {
      const saved = await saveGroomingRoutine(petId, nextActive);
      if (!saved) { showToast('❌ Não deu pra salvar agora. Tente de novo.'); return; }
      onRoutineChange?.(saved);
      closeQuick();
      setResumePromptHidden(false);
      // O interruptor fica no fim do sheet; o aviso ("Reativar lembretes" / convite do último banho)
      // aparece no topo — leva o tutor até lá para ele ver o resultado e o botão.
      scrollBodyRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
      showToast(nextActive ? '✅ Lembretes reativados.' : 'Lembretes desativados. Seu histórico fica guardado.');
    } finally {
      setRoutineBusy(false);
    }
  }

  // ── Petshop (nome + WhatsApp) editável direto na tela rápida ────────────────
  const [editingPetshop, setEditingPetshop] = useState(false);
  const [psName, setPsName] = useState('');
  const [psPhone, setPsPhone] = useState('');
  function startEditPetshop() {
    setPsName(last?.location || '');
    setPsPhone(last?.location_phone || '');
    setEditingPetshop(true);
  }
  async function savePetshop() {
    if (!last) return;
    setSaving(true);
    try {
      const token = getToken();
      if (!token) { showToast('⚠️ Sessão expirada. Faça login novamente.'); return; }
      const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming/${last.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ location: psName.trim() || null, location_phone: psPhone.trim() || null }),
      });
      if (!res.ok) { showToast(`❌ Erro ao salvar (${res.status}).`); return; }
      setEditingPetshop(false);
      showToast('✅ Petshop atualizado.');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  // ── Toast ─────────────────────────────────────────────────────────────────
  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  }

  // ── Add handler ───────────────────────────────────────────────────────────
  async function submitAdd(form: typeof addForm): Promise<boolean> {
    if (!form.date) return false;
    let ok = false;
    setSaving(true);
    try {
      const token = getToken();
      if (!token) { showToast('⚠️ Sessão expirada. Faça login novamente.'); return false; }

      const freq = parseInt(form.frequency_days, 10) || FREQ_DEFAULTS[form.type];
      const nextRec = addDays(form.date, freq);

      const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          type: form.type,
          date: form.date,
          location: form.location || null,
          location_phone: form.location_phone || null,
          cost: null,
          notes: null,
          next_recommended_date: nextRec,
          frequency_days: freq,
          reminder_enabled: true,
          alert_days_before: parseInt(form.reminder_days) || 3,
          scheduled_time: form.reminder_time || '09:00',
        }),
      });

      if (res.ok) {
        // Agendar lembrete de push para próximo serviço
        try {
          const freq = parseInt(form.frequency_days, 10) || FREQ_DEFAULTS[form.type];
          const nextDate = addDays(form.date, freq);
          const daysBefore = parseInt(form.reminder_days, 10) || 3;
          const remindAt = resolveRemindAt(nextDate, daysBefore, form.reminder_time || '09:00');
          if (remindAt) {
            const t = getToken();
            if (t) {
              const { icon, label } = groomingLabel(form.type);
              const petshopName = form.location?.trim();
              void scheduleUniqueReminder({
                pet_id: petId,
                type: 'grooming',
                title: `${icon} ${label}: ${petName || 'seu pet'}`,
                body: petshopName
                  ? `Agendar ${label.toLowerCase()} do ${petName || 'seu pet'} · Toque para falar com ${petshopName} 🐾`
                  : `Hora de agendar o ${label.toLowerCase()} do ${petName || 'seu pet'} no petshop 🐾`,
                remind_at: remindAt,
              }, t);
            }
          }
        } catch { /* push é best-effort */ }

        setMode('view');
        setJustSavedPhone(form.location_phone || null);
        setAddForm(f => ({ ...f, date: localTodayISO() }));
        ok = true;
        await onRefresh();
        setJustSaved(true);
      } else {
        const errorText = await res.text().catch(() => '');
        showToast(`❌ Erro ao salvar (${res.status}). ${errorText || 'Tente novamente.'}`);
      }
    } finally {
      setSaving(false);
    }
    return ok;
  }

  async function handleAdd() { await submitAdd(addForm); }

  // ── Edit handlers ─────────────────────────────────────────────────────────
  function startEdit(rec: GroomingRecord) {
    setEditRecord(rec);
    setEditForm({
      date: rec.date,
      type: rec.type,
      location: rec.location || '',
      location_phone: rec.location_phone || '',
      frequency_days: String(rec.frequency_days ?? FREQ_DEFAULTS[rec.type]),
      reminder_days: String((rec as unknown as Record<string, unknown>).alert_days_before ?? 3),
      reminder_time: String((rec as unknown as Record<string, unknown>).scheduled_time ?? '09:00'),
    });
    setMode('edit');
  }

  async function handleSaveEdit() {
    if (!editRecord || !editForm.date) return;
    setSaving(true);
    try {
      const token = getToken();
      if (!token) {
        showToast('⚠️ Sessão expirada. Faça login novamente.');
        return;
      }

      const editFreq = parseInt(editForm.frequency_days, 10) || FREQ_DEFAULTS[editForm.type];

      const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming/${editRecord.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          date: editForm.date,
          type: editForm.type,
          location: editForm.location || null,
          location_phone: editForm.location_phone || null,
          // cost/notes were only ever set via the fields removed from this
          // form (Produto utilizado, Valor R$) — pass the record's existing
          // values through unchanged instead of silently wiping them.
          cost: editRecord.cost ?? null,
          notes: editRecord.notes ?? null,
          next_recommended_date: addDays(editForm.date, editFreq),
          frequency_days: editFreq,
          reminder_enabled: true,
          alert_days_before: parseInt(editForm.reminder_days) || 3,
          scheduled_time: editForm.reminder_time || '09:00',
        }),
      });

      if (res.ok) {
        // Agendar lembrete de push para próximo serviço
        try {
          const editFreq2 = parseInt(editForm.frequency_days, 10) || FREQ_DEFAULTS[editForm.type];
          const nextDate2 = addDays(editForm.date, editFreq2);
          const daysBefore2 = parseInt(editForm.reminder_days, 10) || 3;
          const remindAt2 = resolveRemindAt(nextDate2, daysBefore2, editForm.reminder_time || '09:00');
          if (remindAt2) {
            const t = getToken();
            if (t) {
              const { icon, label } = groomingLabel(editForm.type);
              const petshopName2 = editForm.location?.trim();
              void scheduleUniqueReminder({
                pet_id: petId,
                type: 'grooming',
                title: `${icon} ${label}: ${petName || 'seu pet'}`,
                body: petshopName2
                  ? `Agendar ${label.toLowerCase()} do ${petName || 'seu pet'} · Toque para falar com ${petshopName2} 🐾`
                  : `Hora de agendar o ${label.toLowerCase()} do ${petName || 'seu pet'} no petshop 🐾`,
                remind_at: remindAt2,
              }, t);
            }
          }
        } catch { /* push é best-effort */ }

        showToast('✅ Registro atualizado!');
        setMode('view');
        setJustSavedPhone(editForm.location_phone || null);
        setEditRecord(null);
        await onRefresh();
        setJustSaved(true);
      } else {
        const errorText = await res.text().catch(() => '');
        showToast(`❌ Erro ao atualizar (${res.status}). ${errorText || 'Tente novamente.'}`);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setConfirmDeleteId(null);
    const token = getToken();
    if (!token) {
      showToast('⚠️ Sessão expirada. Faça login novamente.');
      return;
    }
    const res = await fetch(`${API_BASE_URL}/pets/${petId}/grooming/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      showToast('🗑️ Registro removido');
      setMode('view');
      setEditRecord(null);
      await onRefresh();
    } else {
      const errorText = await res.text().catch(() => '');
      showToast(`❌ Erro ao remover (${res.status}). ${errorText || 'Tente novamente.'}`);
    }
  }

  // ── CSS helpers ───────────────────────────────────────────────────────────
  const inputCls = 'w-full min-w-0 border border-[#E5E5EA] rounded-xl px-3 py-3 text-[15px] text-[#1C1C1E] bg-white focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30 placeholder:text-[#C7C7CC]';
  const labelCls = 'block text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider mb-1.5';

  // ── Render ────────────────────────────────────────────────────────────────
  // Interruptor único dos lembretes (ativar / desativar): logo abaixo do cartão principal, compacto, nas duas telas.
  const remindersSwitch = last ? (
                <div data-testid="lembretes-topo" className="flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-2.5 shadow-sm">
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-[#1C1C1E]">Lembretes de banho e tosa</p>
                    <p className="text-[12px] text-[#8E8E93]">{paused ? 'Desativados' : 'Ativos'}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!paused}
                    aria-label="Lembretes de banho e tosa"
                    disabled={routineBusy}
                    onClick={() => void toggleRoutine(paused)}
                    className={`relative !h-[29px] !min-h-[29px] !w-[48px] !min-w-[48px] shrink-0 rounded-full p-0 transition-colors disabled:opacity-60 ${paused ? 'bg-slate-300' : 'bg-emerald-500'}`}
                  >
                    <span className={`absolute left-[3px] top-[3px] h-[23px] w-[23px] rounded-full bg-white shadow transition-transform ${paused ? '' : 'translate-x-[19px]'}`} />
                  </button>
                </div>
  ) : null;

  return (
    <>
    <ActivationAskSheet
      open={pushAsk.open}
      icon={<Bell className="h-5 w-5" strokeWidth={2.2} />}
      title="Ative as notificações"
      body="Pra você não perder a data do próximo banho e tosa — o PETMOL avisa sozinho quando estiver chegando perto."
      ctaLabel="Ativar notificações"
      onActivate={async () => {
        const granted = await requestPushPermission();
        if (granted) await subscribeToPush();
      }}
      onDismiss={pushAsk.dismiss}
    />
    <SheetShell open onClose={onClose} hideHandle tone="grey" z={SHEET_Z.base}>
        {/* Success overlay */}
        {justSaved && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-5 bg-[#f2f2f7] p-8 text-center">
            {/* Esta tela cobre o cabeçalho (onde fica o X do sheet), então precisa do próprio X. */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="absolute right-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200 active:scale-95"
            >
              <X className="h-5 w-5" strokeWidth={2.3} />
            </button>
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
              <Check className="h-8 w-8" strokeWidth={2.5} />
            </div>
            <div>
              <h3 className="mb-1 text-[19px] font-bold text-slate-900">Higiene registrada</h3>
              <p className="text-[14px] text-slate-400">Prontuário do pet atualizado.</p>
            </div>
            {justSavedPhone && (
              <a
                href={buildWhatsAppUrl(justSavedPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full bg-white rounded-2xl px-4 py-4 flex items-center gap-3 shadow-sm active:opacity-70 transition-opacity text-left"
              >
                <div className="w-11 h-11 rounded-[12px] bg-[#25D366] flex items-center justify-center flex-shrink-0 shadow-sm">
                  <WhatsAppIcon className="w-6 h-6 text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-semibold text-[#1C1C1E]">Agendar via WhatsApp</p>
                  <p className="text-[13px] text-[#8E8E93] truncate">Toque para abrir a conversa</p>
                </div>
                <svg viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 flex-shrink-0">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </a>
            )}
            <button
              onClick={() => onGoHome?.()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3.5 text-[15px] font-bold text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.4)] transition-transform active:scale-[0.97]"
            >
              <Home className="h-[18px] w-[18px]" strokeWidth={2.3} />
              Ir para a home
            </button>
            <button onClick={() => setJustSaved(false)} className="text-[14px] text-slate-400 underline">
              Ver prontuário
            </button>
          </div>
        )}

        <SheetHeader
          tone="petmol"
          withHandle
          title="Higiene e Petshop"
          subtitle={petName || undefined}
          status={{
            label: paused ? 'Lembretes desativados' : nextDate ? status.label.charAt(0).toUpperCase() + status.label.slice(1) : 'Sem agendamento',
            tone: paused ? "neutral" : status.overdue ? "warn" : status.key === "critical" ? "danger" : status.key === "attention" ? "warn" : status.key === "ok" ? "good" : "neutral",
          }}
          media={<SheetAvatar src={petPhotoSrc} alt={petName || 'Pet'} fallback={petSpeciesEmoji(petSpecies)} />}
          onClose={onClose}
          onBack={mode !== 'view' ? () => { setMode('view'); setEditRecord(null); } : panel === 'full' ? () => setPanel('quick') : undefined}
          action={mode === 'edit' && editRecord ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(editRecord.id)}
              disabled={saving}
              aria-label="Excluir"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-rose-50 text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-[15px] w-[15px]" strokeWidth={2.3} />
            </button>
          ) : undefined}
        />

        {/* Scrollable body */}
        <div ref={scrollBodyRef} className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">

          {/* ── VIEW MODE ─────────────────────────────────────────────────── */}
          {mode === 'view' && (
            <div className="px-4 pt-3 pb-5 space-y-2.5">

              {/* Lembretes desativados: aviso claro e um toque para reativar. */}
              {paused && (
                <div data-testid="lembretes-desativados" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[15px] font-black text-[#1C1C1E]">Lembretes de banho e tosa desativados</p>
                  <p className="mt-1 text-[13px] leading-snug text-slate-500">Não vamos mais avisar. Seu histórico fica guardado. Para voltar a ser lembrado, ligue o interruptor abaixo.</p>
                </div>
              )}

              {/* Reativou e ainda não há registro novo: a contagem recomeça no próximo registro. */}
              {!paused && routine.resumed_on && !schedLast && last && !quick && !resumePromptHidden && (
                <div data-testid="recomecar" className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
                  <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">Lembretes reativados. Quando foi o último {groomingLabel(last.type).label.toLowerCase()}{petName ? ` de ${petName}` : ''}?</p>
                  <p className="mt-1 text-[12.5px] leading-snug text-slate-500">O histórico continua aqui. O próximo aviso passa a contar do novo registro.</p>
                  <div className="mt-3 space-y-2">
                    <button type="button" onClick={() => openQuick('did')}
                      className="w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white active:scale-[0.98]">✅ Registrar banho</button>
                    <button type="button" onClick={() => setResumePromptHidden(true)}
                      className="block w-full pt-1 text-center text-[13px] font-semibold text-slate-500">Agora não</button>
                  </div>
                </div>
              )}

              {/* Passou da data (ou o tutor quer mudar a data do próximo): pergunta em vez de acusar. */}
              {!paused && ((schedLast && (status.overdue || quick === 'when')) || quick === 'did') && (
                <div data-testid="ja-deu" className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
                  {quick === null && (
                    <>
                      <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">
                        O {groomingLabel(refType).label.toLowerCase()} {petName ? `de ${petName} ` : ''}estava previsto para {fmtDate(nextDate)}. Já deu?
                      </p>
                      <div className="mt-3 space-y-2">
                        <button type="button" onClick={() => openQuick('did')}
                          className="w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white active:scale-[0.98]">✅ Já dei</button>
                        <button type="button" onClick={() => openQuick('when')}
                          className="w-full rounded-xl border border-slate-200 bg-white py-3 text-[15px] font-bold text-slate-700 active:scale-[0.98]">📅 Ainda não</button>
                        <button type="button" onClick={() => nextEditableRecord && startEdit(nextEditableRecord)}
                          className="block w-full pt-1 text-center text-[13px] font-semibold text-[#0056D2]">Mudou a rotina?</button>
                      </div>
                    </>
                  )}
                  {quick === 'did' && (
                    <div data-testid="form-registrar">
                      <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">
                        Registrar {groomingLabel(quickType).label.toLowerCase()}{petName ? ` de ${petName}` : ''}
                      </p>

                      {/* Tipo: controle segmentado (quase ninguém faz só tosa) */}
                      <div className="mt-3 flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Tipo do serviço">
                        {([['bath', 'Banho'], ['bath_grooming', 'Banho e Tosa']] as Array<[GroomingType, string]>).map(([t, label]) => (
                          <button key={t} type="button" aria-pressed={quickType === t} onClick={() => setQuickType(t)}
                            className={`flex-1 rounded-lg py-2 text-[14px] font-bold transition-all ${quickType === t ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-500'}`}>{label}</button>
                        ))}
                      </div>

                      {/* Data digitável (hoje por padrão) + dia da semana na frente */}
                      <p className="mb-1 mt-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">Quando foi</p>
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <DateField value={quickDate} onChange={(iso) => setQuickDate(iso)}
                            inputClassName="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white px-3 py-2.5 pr-11 text-[15px] font-semibold tabular-nums text-[#1C1C1E] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                        </div>
                        {quickDate && <span data-testid="dia-da-semana" className="shrink-0 text-[14px] font-bold text-slate-700">{weekdayLabel(quickDate)}</span>}
                      </div>

                      {/* Repetir a cada */}
                      <div className="mt-3">
                        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Repetir a cada</p>
                        <div className="flex items-center gap-1.5">
                          <input type="number" inputMode="numeric" min={1} max={365} aria-label="Repetir a cada (dias)" value={quickFreq}
                            onChange={(e) => setQuickFreq(e.target.value)}
                            className="w-24 min-w-0 rounded-xl border border-[#E5E5EA] bg-white px-2 py-2.5 text-center text-[15px] font-bold tabular-nums text-[#1C1C1E] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                          <span className="text-[12px] font-semibold text-slate-400">dias</span>
                        </div>
                      </div>
                      {/* Lembrar X dias antes, às HH:MM — roleta no estilo do iPhone */}
                      <div className="mt-3">
                        <ReminderPicker
                          label="Lembrar"
                          days={quickDaysBefore}
                          time={quickTime}
                          max={60}
                          onDaysChange={setQuickDaysBefore}
                          onTimeChange={setQuickTime}
                        />
                      </div>

                      {/* Petshop: nome + WhatsApp (sempre ao alcance, já preenchidos se existirem) */}
                      <div className="mt-3" data-testid="petshop-campos">
                        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Petshop (opcional)</p>
                        <div className="grid grid-cols-2 gap-2">
                          <input type="text" aria-label="Nome do petshop" placeholder="Nome" maxLength={200} value={quickPlace}
                            onChange={(e) => setQuickPlace(e.target.value)}
                            className="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white px-3 py-2.5 text-[14px] text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                          <div className="relative">
                            <WhatsAppIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#25D366]" />
                            <input type="tel" inputMode="tel" aria-label="WhatsApp do petshop" placeholder="WhatsApp" maxLength={40} value={quickPhone}
                              onChange={(e) => setQuickPhone(e.target.value)}
                              className="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white py-2.5 pl-8 pr-2 text-[14px] text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                          </div>
                        </div>
                      </div>

                      <p className="mt-3 text-[12.5px] leading-snug text-slate-500">
                        {quickDate
                          ? <>Próximo aviso: <b className="text-slate-700">{fmtDate(addDays(quickDate, parseInt(quickFreq, 10) > 0 ? parseInt(quickFreq, 10) : 15))}</b> · {weekdayLabel(addDays(quickDate, parseInt(quickFreq, 10) > 0 ? parseInt(quickFreq, 10) : 15))}</>
                          : <>Informe a data do serviço.</>}
                      </p>
                      <button type="button" disabled={saving || !quickDate} onClick={() => void handleQuickDid()}
                        className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white shadow-[0_8px_20px_-8px_rgba(16,185,129,0.55)] active:scale-[0.98] disabled:opacity-60">
                        Registrar {groomingLabel(quickType).label.toLowerCase()}
                      </button>
                      <button type="button" onClick={closeQuick}
                        className="block w-full pt-2 text-center text-[13px] font-semibold text-slate-500">Voltar</button>
                    </div>
                  )}

                  {quick === 'when' && (
                    <>
                      <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">Quando vai ser o próximo{petName ? ` de ${petName}` : ''}?</p>
                      <p className="mb-1 mt-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">Data</p>
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <DateField value={quickDate} onChange={(iso) => setQuickDate(iso)}
                            inputClassName="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white px-3 py-2.5 pr-11 text-[15px] font-semibold tabular-nums text-[#1C1C1E] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                        </div>
                        {quickDate && <span data-testid="dia-da-semana" className="shrink-0 text-[14px] font-bold text-slate-700">{weekdayLabel(quickDate)}</span>}
                      </div>
                      <p className="mt-3 text-[12.5px] leading-snug text-slate-500">O histórico não muda: só a data do próximo.</p>
                      <button type="button" disabled={saving || !quickDate} onClick={() => void handleQuickWhen()}
                        className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60">
                        Agendar para {fmtDate(quickDate)}
                      </button>
                      <button type="button" onClick={closeQuick}
                        className="block w-full pt-2 text-center text-[13px] font-semibold text-slate-500">Voltar</button>
                    </>
                  )}
                </div>
              )}

              {/* ── TELA RÁPIDA: uma coisa só, conforme a situação ───────────────── */}
              {panel === 'quick' && (
                <>
                  {/* Duas ou mais rotinas (ex.: banho a cada 10 dias + banho e tosa a cada 30): uma linha para cada. */}
                  {!paused && schedules.length >= 2 && quick === null && (
                    <div data-testid="rotinas" className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                      <p className="mb-1.5 text-[12px] font-bold uppercase tracking-wide text-slate-500">Suas rotinas <span className="font-medium normal-case tracking-normal">· toque para registrar</span></p>
                      <ul className="divide-y divide-slate-100">
                        {schedules.map((r) => {
                          const d = r.next_recommended_date!.split('T')[0];
                          const st = computeStatus(d);
                          const { icon, label } = groomingLabel(r.type);
                          return (
                            <li key={r.id} data-testid={`rotina-${r.type}`}>
                              <button type="button" onClick={() => openQuick('did', r)}
                                className="flex w-full items-center justify-between gap-3 py-2 text-left active:opacity-70">
                                <span className="min-w-0 text-[14px] font-semibold text-[#1C1C1E]">
                                  {icon} {label}
                                  {r.frequency_days ? <span className="font-normal text-slate-500"> · a cada {r.frequency_days} dias</span> : null}
                                </span>
                                <span className={`flex-shrink-0 text-[13px] font-bold ${st.overdue ? 'text-amber-700' : 'text-emerald-700'}`}>{fmtDate(d)}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {!paused && schedLast && !status.overdue && quick === null && (
                    <div data-testid="em-dia" className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
                      <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">
                        Próximo {groomingLabel(schedLast.type).label.toLowerCase()}{petName ? ` de ${petName}` : ''}: {fmtDate(nextDate)}
                      </p>
                      <p className="mt-0.5 text-[13px] text-slate-500">{status.label}</p>
                      <button type="button" onClick={() => openQuick('did')}
                        className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white active:scale-[0.98]">✅ Dei banho hoje</button>
                      {/* Editar o banho programado aqui mesmo: muda só a data do próximo. */}
                      <button type="button" onClick={() => openQuick('when')}
                        className="mt-2 w-full rounded-xl border border-slate-200 bg-white py-2.5 text-[14px] font-bold text-slate-700 active:scale-[0.98]">✏️ Mudar a data</button>
                    </div>
                  )}

                  {!paused && !schedLast && quick === null && !(routine.resumed_on && last && !resumePromptHidden) && (
                    <div data-testid="primeiro-banho" className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
                      <p className="text-[16px] font-black leading-tight text-[#1C1C1E]">
                        {last ? 'Sem banho agendado. ' : ''}Quando foi o último banho{petName ? ` de ${petName}` : ''}?
                      </p>
                      <p className="mt-1 text-[12.5px] leading-snug text-slate-500">Você escolhe a data e a gente avisa quando for a hora do próximo.</p>
                      <button type="button" onClick={() => openQuick('did')}
                        className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-[15px] font-extrabold text-white active:scale-[0.98]">✅ Informar o último banho</button>
                    </div>
                  )}

                  {remindersSwitch}

                  {last?.location_phone && (
                    <a
                      href={buildWhatsAppUrl(last.location_phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 bg-white rounded-2xl px-4 py-3.5 shadow-sm active:opacity-70 transition-opacity"
                    >
                      <div className="w-11 h-11 rounded-[12px] bg-[#25D366] flex items-center justify-center flex-shrink-0 shadow-sm">
                        <WhatsAppIcon className="w-6 h-6 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[15px] font-semibold text-[#1C1C1E]">Agendar via WhatsApp</p>
                        {last.location && <p className="text-[13px] text-[#8E8E93] truncate">{last.location}</p>}
                      </div>
                      <svg viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 flex-shrink-0">
                        <path d="M9 18l6-6-6-6" />
                      </svg>
                    </a>
                  )}

                  {last && !editingPetshop && (
                    <button type="button" onClick={startEditPetshop}
                      className="block w-full py-0.5 text-center text-[13px] font-semibold text-[#0056D2] active:opacity-60">
                      {last.location_phone ? 'Alterar o WhatsApp do petshop' : 'Adicionar o WhatsApp do petshop'}
                    </button>
                  )}
                  {last && editingPetshop && (
                    <div data-testid="editar-petshop" className="rounded-2xl bg-white p-4 shadow-sm">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Petshop</p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <input type="text" aria-label="Nome do petshop (editar)" placeholder="Nome" maxLength={200} value={psName}
                          onChange={(e) => setPsName(e.target.value)}
                          className="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white px-3 py-2.5 text-[14px] text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                        <div className="relative">
                          <WhatsAppIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#25D366]" />
                          <input type="tel" inputMode="tel" aria-label="WhatsApp do petshop (editar)" placeholder="WhatsApp" maxLength={40} value={psPhone}
                            onChange={(e) => setPsPhone(e.target.value)}
                            className="w-full min-w-0 rounded-xl border border-[#E5E5EA] bg-white py-2.5 pl-8 pr-2 text-[14px] text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none focus:ring-2 focus:ring-[#0056D2]/30" />
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2">
                        <button type="button" disabled={saving} onClick={() => void savePetshop()}
                          className="flex-1 rounded-xl bg-emerald-500 py-2.5 text-[14px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60">Salvar</button>
                        <button type="button" onClick={() => setEditingPetshop(false)}
                          className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[14px] font-bold text-slate-600 active:scale-[0.98]">Cancelar</button>
                      </div>
                    </div>
                  )}

                  <button type="button" onClick={() => setPanel('full')}
                    className="flex w-full items-center justify-between rounded-2xl bg-white px-4 py-3.5 text-left shadow-sm active:opacity-70">
                    <span className="text-[14px] font-semibold text-[#1C1C1E]">Histórico e ajustes</span>
                    <span className="flex items-center gap-2 text-[12px] font-semibold text-[#8E8E93]">{sorted.length > 0 ? `${sorted.length} serviço${sorted.length === 1 ? '' : 's'}` : ''}<span className="text-[#C7C7CC]">›</span></span>
                  </button>
                  <button type="button" onClick={startAdd}
                    className="block w-full py-1 text-center text-[13px] font-semibold text-slate-500 active:opacity-60">Registrar com mais detalhes</button>
                </>
              )}

              {panel === 'full' && (
              <>
              {remindersSwitch}

              {/* Last service card — iOS grouped table */}
              {last ? (
                <div className="bg-white rounded-2xl overflow-hidden shadow-sm">
                  <div className="px-4 pt-3 pb-2">
                    <p className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider">Último serviço</p>
                    <p className="text-[16px] font-semibold text-[#1C1C1E] mt-0.5">{TYPE_LABELS[last.type]}</p>
                  </div>
                  <div className="divide-y divide-[#F2F2F7]">
                    <div className="flex items-center justify-between px-4 py-2.5">
                      <span className="text-[14px] text-[#8E8E93]">Data</span>
                      <span className="text-[14px] font-medium text-[#1C1C1E]">{fmtDate(last.date)}</span>
                    </div>
                    {nextDate && (
                      <div className="flex items-center justify-between px-4 py-2.5">
                        <span className="text-[14px] text-[#8E8E93]">Próximo</span>
                        <span className={`text-[14px] font-semibold ${status.text}`}>{fmtDate(nextDate)}</span>
                      </div>
                    )}
                    {last.location && (
                      <div className="flex items-center justify-between px-4 py-2.5">
                        <span className="text-[14px] text-[#8E8E93]">Local</span>
                        <span className="text-[14px] font-medium text-[#1C1C1E] truncate max-w-[55%] text-right">{last.location}</span>
                      </div>
                    )}
                    {last.cost != null && (
                      <div className="flex items-center justify-between px-4 py-2.5">
                        <span className="text-[14px] text-[#8E8E93]">Valor</span>
                        <span className="text-[14px] font-medium text-[#1C1C1E]">R$ {last.cost.toFixed(2).replace('.', ',')}</span>
                      </div>
                    )}
                    {last.notes && (() => {
                      const productMatch = last.notes.match(/^Produto:\s*([^\n(]+)/);
                      const productName = productMatch ? productMatch[1].trim() : null;
                      const restNotes = last.notes.replace(/^Produto:[^\n]*(\n)?/, '').trim();
                      return (
                        <>
                          {productName && (
                            <div className="flex items-center justify-between px-4 py-3">
                              <span className="text-[14px] text-[#8E8E93]">Produto</span>
                              <a
                                href={`https://www.google.com/search?tbm=shop&q=${encodeURIComponent(productName + ' pet')}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[14px] font-medium text-[#0056D2] truncate max-w-[55%] text-right"
                              >
                                {productName}
                              </a>
                            </div>
                          )}
                          {restNotes && (
                            <div className="px-4 py-3">
                              <p className="text-[13px] text-[#8E8E93] italic">{restNotes}</p>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                <div className="bg-white rounded-2xl p-8 text-center shadow-sm">
                  <img src={careAssetSrc('grooming')} alt="" className="mx-auto mb-3 h-16 w-16 object-contain" />
                  <p className="text-[15px] font-semibold text-[#1C1C1E]">Nenhum serviço registrado</p>
                  <p className="text-[13px] text-[#8E8E93] mt-1">Registre o primeiro serviço abaixo</p>
                </div>
              )}

              {/* WhatsApp — iOS action row */}
              {last?.location_phone && (
                <a
                  href={buildWhatsAppUrl(last.location_phone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 bg-white rounded-2xl px-4 py-3.5 shadow-sm active:opacity-70 transition-opacity"
                >
                  <div className="w-11 h-11 rounded-[12px] bg-[#25D366] flex items-center justify-center flex-shrink-0 shadow-sm">
                    <WhatsAppIcon className="w-6 h-6 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-semibold text-[#1C1C1E]">Agendar via WhatsApp</p>
                    {last.location && (
                      <p className="text-[13px] text-[#8E8E93] truncate">{last.location}</p>
                    )}
                  </div>
                  <svg viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 flex-shrink-0">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </a>
              )}

              {/* History */}
              {sorted.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((v) => !v)}
                    aria-expanded={historyOpen}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 text-left shadow-sm active:opacity-70"
                  >
                    <span className="text-[14px] font-semibold text-[#1C1C1E]">Histórico ({sorted.length})</span>
                    <span className="flex min-w-0 items-center gap-2">
                      {(insights.averageDays != null || insights.totalCost != null) && (
                        <span data-testid="historico-resumo" className="truncate text-right text-[12px] font-semibold text-[#8E8E93]">
                          {insights.averageDays != null && <>média a cada <b className="text-[#1C1C1E]">{insights.averageDays} dias</b></>}
                          {insights.averageDays != null && insights.totalCost != null && ' · '}
                          {insights.totalCost != null && <>R$ {insights.totalCost.toFixed(2).replace('.', ',')}</>}
                        </span>
                      )}
                      <span className={`text-[#C7C7CC] transition-transform ${historyOpen ? 'rotate-90' : ''}`}>›</span>
                    </span>
                  </button>
                  {historyOpen && (
                  <div className="mt-2 bg-white rounded-2xl overflow-hidden shadow-sm divide-y divide-[#F2F2F7]">
                    {!paused && nextDate && schedLast && (
                      <div data-testid="historico-proximo" className="px-4 py-3 bg-emerald-50/60">
                        <p className={`text-[14px] font-semibold ${status.overdue ? 'text-amber-700' : 'text-emerald-800'}`}>📅 Próximo: {fmtDate(nextDate)}</p>
                        {(() => {
                          const hist = parseRescheduleHistory(schedLast.reschedule_history);
                          const from = hist.length ? hist[hist.length - 1].from : null;
                          return from ? <p className="text-[12px] text-emerald-700/80">Reagendado de {fmtDate(from)}</p> : null;
                        })()}
                      </div>
                    )}
                    {visibleHistory.map((rec, idx) => {
                      const gap = gapById.get(rec.id) ?? null;
                      return (
                        <div key={rec.id}>
                          <div className="flex items-center gap-3 px-4 py-3">
                            <div className="flex-1 min-w-0">
                              <p className="text-[14px] font-medium text-[#1C1C1E]">{TYPE_LABELS[rec.type]}</p>
                              <p className="text-[12px] text-[#8E8E93]">
                                {fmtDate(rec.date)}
                                {rec.cost != null ? ` · R$ ${rec.cost.toFixed(2).replace('.', ',')}` : ''}
                                {rec.location ? ` · ${rec.location}` : ''}
                              </p>
                            </div>
                            <div className="flex gap-2 flex-shrink-0">
                              <button
                                onClick={() => startEdit(rec)}
                                className="w-8 h-8 rounded-full bg-[#F2F2F7] flex items-center justify-center active:opacity-60"
                                aria-label="Editar"
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="#8E8E93" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                                </svg>
                              </button>
                              <button
                                onClick={() => setConfirmDeleteId(rec.id)}
                                className="w-8 h-8 rounded-full bg-[#FFF1F0] flex items-center justify-center active:opacity-60"
                                aria-label="Remover"
                              >
                                <svg viewBox="0 0 24 24" fill="none" stroke="#FF3B30" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                  <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                                </svg>
                              </button>
                            </div>
                          </div>
                          {gap != null && idx < visibleHistory.length - 1 && (
                            <p data-testid="historico-intervalo" className="bg-[#F9F9FB] px-4 py-1 text-[11.5px] text-[#8E8E93]">
                              ⏱ {visibleHistory[idx + 1]?.type === rec.type ? `${gap} dias entre os dois` : `${gap} dias desde o ${TYPE_LABELS[rec.type].toLowerCase()} anterior`}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {sorted.length > HISTORY_PREVIEW && (
                      <button type="button" onClick={() => setShowAllHistory((v) => !v)}
                        className="w-full px-4 py-3 text-center text-[13px] font-semibold text-[#0056D2]">
                        {showAllHistory ? 'Mostrar menos' : `Ver os ${sorted.length} serviços`}
                      </button>
                    )}
                  </div>
                  )}
                </div>
              )}

              {/* Lembretes: uma linha; ao tocar abre o interruptor, "Mudar a data" e a sugestão de intervalo. */}
              {last && (
                <div>
                  <button
                    type="button"
                    onClick={() => setRemindersOpen((v) => !v)}
                    aria-expanded={remindersOpen}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 text-left shadow-sm active:opacity-70"
                  >
                    <span className="text-[14px] font-semibold text-[#1C1C1E]">Lembretes</span>
                    <span className="flex items-center gap-2 text-[12px] font-semibold text-[#8E8E93]">
                      {paused ? 'Desativados' : 'Ativos'}
                      <span className={`text-[#C7C7CC] transition-transform ${remindersOpen ? 'rotate-90' : ''}`}>›</span>
                    </span>
                  </button>
                  {remindersOpen && (
                    <div data-testid="lembretes-painel" className="mt-2 space-y-3 rounded-2xl bg-white p-4 shadow-sm">
                      {schedLast && !paused && (
                        <button
                          type="button"
                          onClick={() => { setRemindersOpen(false); openQuick('when'); }}
                          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-[14px] font-bold text-slate-700 active:scale-[0.98]"
                        >Mudar a data do próximo banho</button>
                      )}
                      {showSuggestion && (
                        <div data-testid="intervalo-sugerido" className="rounded-xl bg-slate-50 p-3">
                          <p className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">
                            {petName ? `${petName} costuma` : 'Costuma'} tomar banho a cada <b>{suggested} dias</b>. O lembrete está em {schedLast?.frequency_days ?? '—'}.
                          </p>
                          <div className="mt-2.5 flex gap-2">
                            <button type="button" disabled={saving} onClick={() => void handleUseSuggested()}
                              className="flex-1 rounded-xl bg-emerald-500 py-2.5 text-[14px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60">Usar {suggested} dias</button>
                            <button type="button" onClick={dismissSuggestion}
                              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[14px] font-bold text-slate-600 active:scale-[0.98]">Agora não</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              </>
              )}
            </div>
          )}

          {/* ── ADD FORM ──────────────────────────────────────────────────── */}
          {mode === 'add' && (
            <div className="px-4 pb-8 space-y-4 pt-2">
              <h3 className="text-[17px] font-bold text-[#1C1C1E]">Registrar serviço</h3>

              <div>
                <label className={labelCls}>Data *</label>
                <DateField
                  inputClassName={`${inputCls} pr-11 tabular-nums`}
                  value={addForm.date}
                  onChange={(iso) => setAddForm(f => ({
                    ...f,
                    date: iso,
                  }))}
                />
              </div>

              <div>
                <label className={labelCls}>Tipo *</label>
                <select
                  className={inputCls}
                  value={addForm.type}
                  onChange={e => setAddForm(f => ({
                    ...f,
                    type: e.target.value as GroomingType,
                    frequency_days: String(FREQ_DEFAULTS[e.target.value as GroomingType]),
                  }))}
                >
                  <option value="bath">Somente Banho</option>
                  <option value="grooming">Somente Tosa</option>
                  <option value="bath_grooming">Banho + Tosa</option>
                </select>
              </div>

              <div className="bg-white rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 pt-3 pb-1">
                  <p className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider">Petshop</p>
                </div>
                <datalist id={`grooming-loc-${petId}`}>
                  {[...new Set(groomingRecords.filter(r => r.location).map(r => r.location!))].map(loc => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
                <div className="px-4 pb-3 space-y-3 pt-2">
                  <div>
                    <label className={labelCls}>Nome do local</label>
                    <input
                      type="text"
                      list={`grooming-loc-${petId}`}
                      className={inputCls}
                      placeholder="Ex: Banho & Tosa da Ana, Cobasi..."
                      value={addForm.location}
                      onChange={e => setAddForm(f => ({ ...f, location: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>WhatsApp para agendamento</label>
                    <div className="relative">
                      <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                        <WhatsAppIcon className="w-4 h-4 text-[#25D366]" />
                      </div>
                      <input
                        type="tel"
                        className={`${inputCls} pl-9`}
                        placeholder="(11) 99999-9999"
                        value={addForm.location_phone}
                        onChange={e => setAddForm(f => ({ ...f, location_phone: e.target.value }))}
                      />
                    </div>
                    {addForm.location_phone && (
                      <a
                        href={buildWhatsAppUrl(addForm.location_phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-[#25D366]"
                      >
                        Testar este número ›
                      </a>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className={labelCls}>Repetir a cada (dias)</label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  className={inputCls}
                  value={addForm.frequency_days}
                  onChange={e => setAddForm(f => ({ ...f, frequency_days: e.target.value }))}
                />
                <p className="text-xs text-gray-400 mt-1">Recomendado: {FREQ_DEFAULTS[addForm.type]} dias</p>
              </div>

              <ReminderPicker
                days={addForm.reminder_days}
                time={addForm.reminder_time}
                onDaysChange={v => setAddForm(f => ({ ...f, reminder_days: v }))}
                onTimeChange={v => setAddForm(f => ({ ...f, reminder_time: v }))}
              />
            </div>
          )}

          {/* ── EDIT FORM ─────────────────────────────────────────────────── */}
          {mode === 'edit' && editRecord && (
            <div className="space-y-3 px-5 pb-4 pt-3">
              <h3 className="text-[17px] font-bold text-[#1C1C1E]">Editar registro</h3>

              <div className="rounded-2xl border border-[#D9E6F7] bg-[#F2F6FC] p-3.5 space-y-3">
                {/* O date input nativo do iOS ignora larguras estreitas — Data
                    fica sozinha na própria linha (nunca dividindo coluna).
                    A cada/Tipo não têm esse problema (number/select
                    encolhem normalmente), então esses dois ficam lado a lado
                    pra reduzir rolagem (18/09/2026). */}
                <div>
                  <label className={labelCls}>Data *</label>
                  <DateField
                    inputClassName={`${inputCls} w-full pr-11 tabular-nums`}
                    value={editForm.date}
                    onChange={(iso) => setEditForm(f => ({ ...f, date: iso }))}
                  />
                </div>

                <div className="grid grid-cols-[100px_1fr] gap-2.5 items-start">
                  <div className="min-w-0">
                    <label className={`${labelCls} whitespace-nowrap`}>A cada (dias)</label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="365"
                      className={`${inputCls} w-full text-center`}
                      value={editForm.frequency_days}
                      onChange={e => setEditForm(f => ({ ...f, frequency_days: e.target.value }))}
                    />
                  </div>
                  <div className="min-w-0">
                    <label className={labelCls}>Tipo</label>
                    <select
                      className={`${inputCls} px-2`}
                      value={editForm.type}
                      onChange={e => setEditForm(f => ({ ...f, type: e.target.value as GroomingType }))}
                    >
                      <option value="bath">Somente Banho</option>
                      <option value="grooming">Somente Tosa</option>
                      <option value="bath_grooming">Banho + Tosa</option>
                    </select>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-black/5 overflow-hidden shadow-sm">
                  <div className="px-4 pt-3 pb-1">
                    <p className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider">Petshop</p>
                  </div>
                  <datalist id={`grooming-loc-edit-${petId}`}>
                    {[...new Set(groomingRecords.filter(r => r.location).map(r => r.location!))].map(loc => (
                      <option key={loc} value={loc} />
                    ))}
                  </datalist>
                  <div className="px-4 pb-3 space-y-3 pt-2">
                    <div>
                      <label className={labelCls}>Nome do local</label>
                      <input
                        type="text"
                        list={`grooming-loc-edit-${petId}`}
                        className={inputCls}
                        placeholder="Ex: Banho & Tosa da Ana, Cobasi..."
                        value={editForm.location}
                        onChange={e => setEditForm(f => ({ ...f, location: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>WhatsApp para agendamento</label>
                      <div className="relative">
                        <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                          <WhatsAppIcon className="w-4 h-4 text-[#25D366]" />
                        </div>
                        <input
                          type="tel"
                          className={`${inputCls} pl-9`}
                          placeholder="(11) 99999-9999"
                          value={editForm.location_phone}
                          onChange={e => setEditForm(f => ({ ...f, location_phone: e.target.value }))}
                        />
                      </div>
                      {editForm.location_phone && (
                        <a
                          href={buildWhatsAppUrl(editForm.location_phone)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-[#25D366]"
                        >
                          Testar este número ›
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                <ReminderPicker
                  days={editForm.reminder_days}
                  time={editForm.reminder_time}
                  onDaysChange={v => setEditForm(f => ({ ...f, reminder_days: v }))}
                  onTimeChange={v => setEditForm(f => ({ ...f, reminder_time: v }))}
                />
              </div>

            </div>
          )}

        </div>
        {/* End scrollable body */}

        {/* Fora do scroll — o botão principal de cada modo nunca fica
            escondido abaixo da rolagem */}
        {mode === 'view' && panel === 'full' && (
          <div className="flex-shrink-0 px-4 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))] border-t border-[#E5E5EA] bg-white space-y-2">
            <button
              onClick={startAdd}
              className={`w-full py-3.5 rounded-2xl text-[15px] font-black active:scale-[0.98] transition-all ${PRIMARY_BTN}`}
            >
              Registrar banho/tosa
            </button>
          </div>
        )}
        {mode === 'add' && (
          <div className="flex-shrink-0 px-4 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))] border-t border-[#E5E5EA] bg-white">
            <button
              onClick={handleAdd}
              disabled={saving || !addForm.date}
              className={`w-full py-3.5 rounded-2xl text-[15px] font-black active:scale-[0.98] transition-all disabled:opacity-40 ${PRIMARY_BTN}`}
            >
              {saving ? 'Salvando...' : 'Confirmar serviço'}
            </button>
          </div>
        )}
        {mode === 'edit' && editRecord && (
          <div className="flex-shrink-0 px-4 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))] border-t border-[#E5E5EA] bg-white">
            <button
              onClick={handleSaveEdit}
              disabled={saving}
              className={`w-full py-3.5 rounded-2xl text-[15px] font-black active:scale-[0.98] transition-all disabled:opacity-40 ${PRIMARY_BTN}`}
            >
              {saving ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </div>
        )}

        {/* ── Delete confirm ────────────────────────────────────────────────── */}
        {confirmDeleteId && (
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm flex items-end justify-center p-4 z-10 rounded-[28px]">
            <div className="w-full max-w-sm bg-[#F2F2F7] rounded-[20px] overflow-hidden shadow-2xl">
              <div className="px-4 pt-4 pb-3 text-center border-b border-[#E5E5EA]">
                <p className="text-[13px] font-semibold text-[#1C1C1E]">Remover registro?</p>
                <p className="text-[12px] text-[#8E8E93] mt-0.5">Essa ação não pode ser desfeita.</p>
              </div>
              <button
                onClick={() => handleDelete(confirmDeleteId)}
                className="w-full py-3.5 text-[16px] font-semibold text-[#FF3B30] border-b border-[#E5E5EA] active:opacity-60 transition-opacity"
              >
                Remover
              </button>
              <button
                onClick={() => setConfirmDeleteId(null)}
                className="w-full py-3.5 text-[16px] font-semibold text-slate-500 active:opacity-60 transition-opacity"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* ── Toast ─────────────────────────────────────────────────────────── */}
        {toast && (
          <div className="pointer-events-none absolute bottom-8 left-1/2 z-30 max-w-[calc(100%-2rem)] -translate-x-1/2 break-words rounded-2xl bg-slate-900 px-5 py-3 text-center text-sm font-medium text-white shadow-xl">
            {toast}
          </div>
        )}
    </SheetShell>
    </>
  );
}
