import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ adminApi: vi.fn() }));
vi.mock('@/components/admin/AdminUi', async (orig) => ({ ...(await orig<object>()), adminApi: api.adminApi }));
vi.mock('@/lib/auth-token', () => ({ getToken: () => 't' }));

import { AvisoVacinaTab } from './AvisoVacinaTab';

const prev = (over: Record<string, number> = {}) => ({ users_affected: 45, pets_affected: 46, already_notified: 0, to_notify_now: 45, ...over });
const st = (over: Record<string, number> = {}) => ({
  marked: 0, finished: 0, in_progress: 0, unknown: 0, push_sent: 0, push_none: 0, push_failed: 0, email_sent: 0, email_failed: 0, email_none: 0, retryable: 0, ...over,
});
const mockApi = (p: object, s: object, post: Record<string, object> = {}) =>
  api.adminApi.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return post[path] ?? { ok: true, started: true, total: 45 };
    return path.endsWith('/status') ? s : p;
  });
const posts = () => api.adminApi.mock.calls.filter(([, i]) => i?.method === 'POST');

describe('Aviso vacina corrigida', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => cleanup());

  it('só libera o envio com a quantidade exata; envia uma vez e avisa que roda em segundo plano', async () => {
    mockApi(prev(), st());
    render(<AvisoVacinaTab />);
    const btn = (await screen.findByRole('button', { name: 'Avisar 45 tutores agora' })) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/digite/i), { target: { value: '44' } });
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/digite/i), { target: { value: '45' } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await screen.findByText(/Envio iniciado para 45 pessoas/);
    expect(posts()).toHaveLength(1);
    expect(posts()[0][0]).toBe('/notices/vaccine-swallowed/send');
  });

  it('mostra o erro do servidor (ex.: silêncio) e não diz que iniciou', async () => {
    api.adminApi.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') throw new Error('Horário de silêncio (22h–8h)');
      return path.endsWith('/status') ? st() : prev({ to_notify_now: 3 });
    });
    render(<AvisoVacinaTab />);
    fireEvent.change(await screen.findByLabelText(/digite/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Avisar 3 tutores agora' }));
    await screen.findByText(/Horário de silêncio/);
    expect(screen.queryByText(/Envio iniciado/)).toBeNull();
  });

  it('durante o envio mostra o andamento e trava o botão', async () => {
    mockApi(prev(), st({ marked: 20, finished: 12, in_progress: 8 }));
    render(<AvisoVacinaTab />);
    await screen.findByText(/Enviando… 12 de 20 concluídos/);
    fireEvent.change(screen.getByLabelText(/digite/i), { target: { value: '45' } });
    expect((screen.getByRole('button', { name: 'Avisar 45 tutores agora' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('mostra o resultado por canal e oferece reenviar só quem falhou', async () => {
    mockApi(prev({ to_notify_now: 0, already_notified: 45 }), st({ marked: 45, finished: 45, push_sent: 39, push_none: 6, email_sent: 43, email_failed: 2, retryable: 2 }), {
      '/notices/vaccine-swallowed/resend-failed': { ok: true, started: true, total: 2 },
    });
    render(<AvisoVacinaTab />);
    const b = await screen.findByRole('button', { name: /Reenviar só para quem falhou \(2\)/ });
    fireEvent.click(b);
    await screen.findByText(/Envio iniciado para 2 pessoas/);
    expect(posts()[0][0]).toBe('/notices/vaccine-swallowed/resend-failed');
  });

  it('sem pendentes não oferece envio, e avisa quando o resultado individual não existe (envio anterior)', async () => {
    mockApi(prev({ to_notify_now: 0, already_notified: 45 }), st({ marked: 45, unknown: 45 }));
    render(<AvisoVacinaTab />);
    await waitFor(() => expect(screen.getByText(/Ninguém pendente/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Avisar/ })).toBeNull();
    expect(screen.getByText(/45 pessoas foram avisadas num envio anterior/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Reenviar/ })).toBeNull();
  });

  it('aba Geral: usa os endereços do aviso geral e explica o canal (push, e-mail só sem aparelho)', async () => {
    mockApi(prev({ to_notify_now: 310 }), st());
    render(<AvisoVacinaTab />);
    fireEvent.click(await screen.findByRole('tab', { name: /Geral/ }));
    await screen.findByText(/e-mail só para quem não tem/i);
    fireEvent.change(await screen.findByLabelText(/digite/i), { target: { value: '310' } });
    fireEvent.click(screen.getByRole('button', { name: 'Avisar 310 tutores agora' }));
    await screen.findByText(/Envio iniciado/);
    expect(posts()[0][0]).toBe('/notices/vaccine-fixed/send');
    expect(api.adminApi.mock.calls.some(([p]) => p === '/notices/vaccine-fixed/preview')).toBe(true);
  });
});
