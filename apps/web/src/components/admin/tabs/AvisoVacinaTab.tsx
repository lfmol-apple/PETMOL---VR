'use client';

/**
 * Aviso "vacina corrigida" — um envio único (push + e-mail) para quem teve a dose de vacina descartada pelo servidor (PR #886).
 * Textos fixos, sem campo livre. O envio exige digitar a quantidade e só roda das 8h às 22h; cada tutor recebe uma vez só.
 */
import { useState } from 'react';
import { Card, adminApi } from '@/components/admin/AdminUi';
import { ErrorBox, Loading, numberFmt, useAsync } from '@/components/admin/sections/sections';

interface Preview { users_affected: number; pets_affected: number; already_notified: number; to_notify_now: number }
interface Status {
  marked: number; finished: number; in_progress: number; unknown: number;
  push_sent: number; push_none: number; push_failed: number; email_sent: number; email_failed: number; email_none: number; retryable: number;
}
interface Started { ok: boolean; started: boolean; total: number }

export function AvisoVacinaTab() {
  const [refresh, setRefresh] = useState(0);
  const { data, error, loading } = useAsync<Preview>(() => adminApi('/notices/vaccine-swallowed/preview'), [refresh], { intervalMs: 5000 });
  const { data: st } = useAsync<Status>(() => adminApi('/notices/vaccine-swallowed/status'), [refresh], { intervalMs: 3000 });
  const [typed, setTyped] = useState('');
  const [sending, setSending] = useState(false);
  const [started, setStarted] = useState<Started | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorBox msg={error} />;

  const n = data.to_notify_now;
  const confirmed = n > 0 && typed.trim() === String(n);

  const send = async () => {
    if (!confirmed || sending) return;
    setSending(true);
    setSendError(null);
    try {
      setStarted(await adminApi<Started>('/notices/vaccine-swallowed/send', { method: 'POST' }));
      setTyped('');
      setRefresh((x) => x + 1);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Erro ao enviar');
    } finally {
      setSending(false);
    }
  };

  const resend = async () => {
    if (sending) return;
    setSending(true);
    setSendError(null);
    try {
      setStarted(await adminApi<Started>('/notices/vaccine-swallowed/resend-failed', { method: 'POST' }));
      setRefresh((x) => x + 1);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Erro ao reenviar');
    } finally {
      setSending(false);
    }
  };
  const running = (st?.in_progress ?? 0) > 0;

  return (
    <div className="space-y-5">
      <Card title="Aviso: vacina corrigida">
        <p className="mt-1 text-[14px] text-slate-600">
          Para quem tentou registrar a mesma dose várias vezes e o servidor descartou (erro corrigido). Só entra quem ainda vê a vacina como atrasada.
          Cada pessoa recebe <strong>uma vez só</strong>, por notificação e por e-mail. O envio roda em segundo plano (cerca de 3 segundos por pessoa) e o resultado aparece abaixo. Permitido das 8h às 22h (Brasília).
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><dt className="text-[12px] text-slate-500">Recebem agora</dt><dd className="text-[24px] font-extrabold text-slate-900">{numberFmt(n)}</dd></div>
          <div><dt className="text-[12px] text-slate-500">Pets</dt><dd className="text-[24px] font-extrabold text-slate-900">{numberFmt(data.pets_affected)}</dd></div>
          <div><dt className="text-[12px] text-slate-500">No público</dt><dd className="text-[24px] font-extrabold text-slate-900">{numberFmt(data.users_affected)}</dd></div>
          <div><dt className="text-[12px] text-slate-500">Já avisados</dt><dd className="text-[24px] font-extrabold text-slate-900">{numberFmt(data.already_notified)}</dd></div>
        </dl>
      </Card>

      <Card title="O que a pessoa recebe">
        <p className="mt-2 text-[14px] text-slate-700"><strong>Notificação:</strong> “💉 A vacina do seu pet Chico aparece como atrasada?” — “Foi erro nosso, e já corrigimos. Toque aqui e registre a dose de novo: leva 10 segundos.” Ao tocar, abre as vacinas do pet.</p>
        <p className="mt-2 text-[14px] text-slate-700"><strong>E-mail:</strong> “Maria, a vacina do seu pet Chico pode estar marcada como atrasada por erro nosso”, com o passo a passo e um botão que abre as vacinas do pet.</p>
      </Card>

      <Card title="Enviar">
        {n === 0 ? (
          <p className="text-[14px] font-semibold text-slate-600">Ninguém pendente: todos do público já foram avisados.</p>
        ) : (
          <>
            <label className="block text-[14px] font-bold text-slate-800" htmlFor="aviso-vacina-qtd">
              Para confirmar, digite <span className="text-[#0056D2]">{n}</span> (a quantidade de pessoas que vão receber)
            </label>
            <input id="aviso-vacina-qtd" inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)}
              className="mt-2 w-40 rounded-lg border border-slate-300 px-3 py-2 text-[16px]" />
            <div className="mt-3">
              <button type="button" onClick={send} disabled={!confirmed || sending || running}
                className="rounded-lg bg-[#0056D2] px-5 py-2.5 text-[14px] font-bold text-white disabled:bg-slate-300">
                {sending ? 'Enviando…' : `Avisar ${n} tutores agora`}
              </button>
            </div>
          </>
        )}
        {sendError && <p className="mt-3 text-[14px] font-semibold text-red-600">{sendError}</p>}
        {started && (
          <p className="mt-3 text-[14px] font-semibold text-emerald-700">
            {started.started ? `Envio iniciado para ${started.total} pessoas. Acompanhe o andamento abaixo; não precisa ficar nesta tela.` : 'Nada a enviar.'}
          </p>
        )}
      </Card>

      {st && st.marked > 0 && (
        <Card title="Resultado do envio">
          {running && <p className="text-[14px] font-bold text-[#0056D2]">Enviando… {st.finished} de {st.finished + st.in_progress} concluídos</p>}
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><dt className="text-[12px] text-slate-500">Notificação enviada</dt><dd className="text-[22px] font-extrabold text-slate-900">{numberFmt(st.push_sent)}</dd></div>
            <div><dt className="text-[12px] text-slate-500">Sem aparelho</dt><dd className="text-[22px] font-extrabold text-slate-900">{numberFmt(st.push_none)}</dd></div>
            <div><dt className="text-[12px] text-slate-500">E-mail enviado</dt><dd className="text-[22px] font-extrabold text-slate-900">{numberFmt(st.email_sent)}</dd></div>
            <div><dt className="text-[12px] text-slate-500">Falharam (push + e-mail)</dt><dd className="text-[22px] font-extrabold text-slate-900">{numberFmt(st.push_failed + st.email_failed)}</dd></div>
          </dl>
          {st.unknown > 0 && (
            <p className="mt-3 text-[13px] text-slate-500">{st.unknown} pessoas foram avisadas num envio anterior, sem registro individual do resultado.</p>
          )}
          {st.retryable > 0 && !running && (
            <div className="mt-3">
              <button type="button" onClick={resend} disabled={sending}
                className="rounded-lg border-2 border-[#0056D2] px-4 py-2 text-[14px] font-bold text-[#0056D2] disabled:opacity-50">
                Reenviar só para quem falhou ({st.retryable})
              </button>
              <p className="mt-1 text-[12px] text-slate-500">Refaz apenas o canal que falhou; quem já recebeu não recebe de novo.</p>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
