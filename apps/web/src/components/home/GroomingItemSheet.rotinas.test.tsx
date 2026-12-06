import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/lib/auth-token', () => ({ getToken: () => 'tok' }));
vi.mock('@/lib/backStack', () => ({ useBackHandler: () => undefined }));
vi.mock('@/hooks/useKeyboardSheet', () => ({ useKeyboardSheet: () => ({ current: null }) }));
vi.mock('@/components/ModalPortal', () => ({ ModalPortal: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/features/interactions/usePushOneTimeAsk', () => ({ usePushOneTimeAsk: () => ({ shouldAsk: false, markAsked: vi.fn() }) }));
vi.mock('@/features/interactions/useNotificationPermissionController', () => ({
  useNotificationPermissionController: () => ({ permission: 'granted', requestPermission: vi.fn(), subscribeToPush: vi.fn() }),
}));
vi.mock('@/features/notifications/pushService', () => ({
  scheduleUniqueReminder: vi.fn(), buildRemindAt: vi.fn(() => '2999-01-01T12:00:00.000Z'), subtractDays: (d: string) => d,
}));

import { GroomingItemSheet } from './GroomingItemSheet';

const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const d = (off: number) => { const t = new Date(); t.setDate(t.getDate() + off); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const br = (off: number) => { const t = new Date(); t.setDate(t.getDate() + off); return `${String(t.getDate()).padStart(2, '0')}/${String(t.getMonth() + 1).padStart(2, '0')}/${t.getFullYear()}`; };
const rec = (over: Record<string, unknown> = {}) => ({
  id: 'g1', type: 'bath_grooming', date: d(-10), location: 'Mundo dos Bichos', location_phone: '11999998888',
  next_recommended_date: d(35), frequency_days: 45, ...over,
}) as never;

function open(records: unknown[], routine = { active: true as boolean, resumed_on: null as string | null }) {
  render(<GroomingItemSheet petId="p1" petName="Baby" groomingRecords={records as never} routine={routine}
    onRoutineChange={vi.fn()} onClose={vi.fn()} onRefresh={async () => undefined} />);
}


const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const curta = (off: number) => { const t = new Date(); t.setDate(t.getDate() + off); return `${t.getDate()} ${MES[t.getMonth()]} ${t.getFullYear()}`; };
const banho = (over: Record<string, unknown> = {}) => rec({ id: 'b1', type: 'bath', date: d(-3), next_recommended_date: d(7), frequency_days: 10, location: '', location_phone: '', ...over });
const tosa = (over: Record<string, unknown> = {}) => rec({ id: 't1', type: 'bath_grooming', date: d(-12), next_recommended_date: d(18), frequency_days: 30, ...over });

describe('GroomingItemSheet — duas rotinas ao mesmo tempo (banho a cada 10 dias + banho e tosa a cada 30)', () => {
  it('mostra uma linha para cada rotina, com o intervalo próprio de cada uma', () => {
    open([banho(), tosa()]);
    const lista = screen.getByTestId('rotinas');
    expect(lista.textContent).toContain('a cada 10 dias');
    expect(lista.textContent).toContain('a cada 30 dias');
    expect(screen.getByTestId('rotina-bath').textContent).toContain(curta(7));
    expect(screen.getByTestId('rotina-bath_grooming').textContent).toContain(curta(18));
  });

  it('com uma rotina só, a lista não aparece (nada muda para quem já usa assim)', () => {
    open([banho()]);
    expect(screen.queryByTestId('rotinas')).toBeNull();
  });

  it('o banho e tosa lançado depois NÃO apaga a rotina do banho (era o bug da tutora)', () => {
    open([tosa({ date: d(-1), next_recommended_date: d(29) }), banho({ date: d(-9), next_recommended_date: d(1) })]);
    expect(screen.getByTestId('rotina-bath')).toBeTruthy();
    expect(screen.getByTestId('rotina-bath_grooming')).toBeTruthy();
  });

  it('a tela rápida continua igual: quem lidera é o último serviço, como sempre', () => {
    open([tosa({ date: d(-1), next_recommended_date: d(29) }), banho({ date: d(-9), next_recommended_date: d(1) })]);
    expect(screen.getByTestId('em-dia').textContent).toContain('Próximo banho e tosa de Baby');
  });

  it('tocar numa rotina da lista abre o "Já dei" com o que o TUTOR definiu nela (tipo, intervalo, hora, petshop)', () => {
    open([
      tosa({ date: d(-1), next_recommended_date: d(29), frequency_days: 30, scheduled_time: '15:30', alert_days_before: 5, location: 'Petshop Chique' }),
      banho({ date: d(-9), next_recommended_date: d(1), frequency_days: 10, scheduled_time: '08:15', alert_days_before: 1, location: 'Banho Express' }),
    ]);
    fireEvent.click(within(screen.getByTestId('rotina-bath')).getByRole('button'));
    expect((screen.getByDisplayValue('10') as HTMLInputElement).value).toBe('10');
    expect((screen.getByDisplayValue('08:15') as HTMLInputElement).value).toBe('08:15');
    expect(screen.getByDisplayValue('Banho Express')).toBeTruthy();
    expect(screen.queryByDisplayValue('Petshop Chique')).toBeNull();
  });

  it('registrar pela rotina do banho cria SÓ o registro novo, com o intervalo e a hora dela; nada é remarcado sozinho', async () => {
    open([
      tosa({ date: d(-1), next_recommended_date: d(29), frequency_days: 30 }),
      banho({ date: d(-9), next_recommended_date: d(1), frequency_days: 10, scheduled_time: '08:15', alert_days_before: 1 }),
    ]);
    fireEvent.click(within(screen.getByTestId('rotina-bath')).getByRole('button'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Registrar banho$/i })); });
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/pets/p1/grooming'));
    expect(post!.body).toMatchObject({ type: 'bath', date: d(0), frequency_days: 10, scheduled_time: '08:15', alert_days_before: 1 });
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);   // nenhum registro existente foi alterado
  });

  it('lançar um banho e tosa NÃO altera a data nem o lembrete do banho (o tutor decide)', async () => {
    open([banho({ date: d(-9), next_recommended_date: d(1) }), tosa({ date: d(-20), next_recommended_date: d(10) })]);
    fireEvent.click(within(screen.getByTestId('rotina-bath_grooming')).getByRole('button'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Registrar banho e tosa$/i })); });
    expect(calls.some((c) => c.method === 'POST')).toBe(true);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('lançar só um banho NÃO mexe em nenhum outro registro', async () => {
    open([banho({ date: d(-9), next_recommended_date: d(1) }), tosa({ date: d(-20), next_recommended_date: d(10) })]);
    fireEvent.click(screen.getByText('✅ Dei banho hoje'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Registrar banho$/i })); });
    expect(calls.some((c) => c.method === 'POST')).toBe(true);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });
});
