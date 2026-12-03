import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ adminApi: vi.fn() }));
vi.mock('@/components/admin/AdminUi', async (orig) => ({ ...(await orig<object>()), adminApi: api.adminApi }));
vi.mock('@/lib/auth-token', () => ({ getToken: () => 't' }));

import { AvisoVacinaTab } from './AvisoVacinaTab';

const prev = (over: Record<string, number> = {}) => ({ users_affected: 45, pets_affected: 46, already_notified: 0, to_notify_now: 45, ...over });

describe('Aviso vacina corrigida', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => cleanup());

  it('só libera o envio depois de digitar a quantidade exata; envia uma vez e mostra o resultado', async () => {
    api.adminApi.mockImplementation(async (path: string, init?: { method?: string }) =>
      init?.method === 'POST' ? { ok: true, users: 45, push_devices: 39, emails: 45, email_failed: 0 } : prev());
    render(<AvisoVacinaTab />);
    const btn = await screen.findByRole('button', { name: 'Avisar 45 tutores agora' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/digite/i), { target: { value: '44' } });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/digite/i), { target: { value: '45' } });
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(btn);
    await screen.findByText(/Enviado: 45 tutores · 39 aparelhos com notificação · 45 e-mails/);
    expect(api.adminApi.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(1);
  });

  it('mostra o erro do servidor (ex.: horário de silêncio) e não marca como enviado', async () => {
    api.adminApi.mockImplementation(async (_p: string, init?: { method?: string }) => {
      if (init?.method === 'POST') throw new Error('Horário de silêncio (22h–8h)');
      return prev({ to_notify_now: 3 });
    });
    render(<AvisoVacinaTab />);
    fireEvent.change(await screen.findByLabelText(/digite/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Avisar 3 tutores agora' }));
    await screen.findByText(/Horário de silêncio/);
    expect(screen.queryByText(/Enviado:/)).toBeNull();
  });

  it('sem pendentes não oferece botão de envio', async () => {
    api.adminApi.mockResolvedValue(prev({ to_notify_now: 0, already_notified: 45 }));
    render(<AvisoVacinaTab />);
    await waitFor(() => expect(screen.getByText(/Ninguém pendente/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Avisar/ })).toBeNull();
  });
});
