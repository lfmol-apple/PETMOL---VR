/**
 * Eventos do funil das ferramentas públicas (início, resultado, compartilhamento).
 *
 * Duas saídas:
 *  1. CustomEvent `petmol:tool` no navegador (sempre) — útil em testes e para qualquer painel local;
 *  2. POST /analytics/event (tabela analytics_product_events) SÓ quando `TOOL_EVENTS_ENABLED` for verdadeiro.
 *     Ele fica DESLIGADO até o backend liberar os nomes `tool_*` (ver `_SAFE_EVENT_NAMES` em analytics/router.py) — ordem
 *     de publicação: backend primeiro, depois ligar aqui.
 *
 * Privacidade (LGPD): nenhum valor digitado entra nas propriedades (nome do pet, telefone, preço, local, foto). Só
 * enumerações, contagens e booleanos definidos abaixo. Respeita "Não rastrear" do navegador e tráfego de teste
 * (`?pm_test=1`), que nunca é enviado.
 *
 * Vocabulário (o que cada evento PROVA — e o que não prova):
 *  - tool_started          a pessoa mexeu num campo (não é "abriu a página").
 *  - tool_result           o cálculo/cartaz foi gerado com sucesso.
 *  - tool_share_initiated  clicou em compartilhar/baixar/copiar. NÃO prova que a mensagem foi enviada.
 *  - tool_share_completed  só onde o navegador CONFIRMA (Web Share resolvido; texto copiado). Para WhatsApp por link
 *                          (wa.me) a conclusão é inobservável — só existe "initiated".
 *  - tool_share_cancelled  a pessoa fechou a folha de compartilhamento.
 */
import { API_BASE_URL } from '@/lib/api';
import { getAnalyticsContext } from '@/lib/analytics/session';
import { getCampaignAttribution } from '@/lib/analytics/campaignAttribution';

export const TOOL_EVENTS_ENABLED = false;

export type ToolEventProps = Record<string, string | number | boolean>;

export const TOOL_EVENT_NAMES = [
  'tool_started', 'tool_result', 'tool_invalid', 'tool_helper_opened', 'tool_helper_used',
  'tool_share_initiated', 'tool_share_completed', 'tool_share_cancelled',
] as const;
export type ToolEventName = (typeof TOOL_EVENT_NAMES)[number];

/** Propriedades permitidas (lista fechada): o que não está aqui é descartado antes do envio. */
const ALLOWED_PROPS = new Set(['tool', 'species', 'with_photo', 'animals', 'with_price', 'days_bucket', 'scope', 'channel']);

const bucketDays = (d: number) => (d < 15 ? '<15' : d < 30 ? '15-29' : d < 60 ? '30-59' : d < 120 ? '60-119' : '120+');

export function sanitizeToolProps(tool: string, props: ToolEventProps): ToolEventProps {
  const out: ToolEventProps = { tool };
  for (const [k, v] of Object.entries(props)) {
    if (k === 'days' && typeof v === 'number') { out.days_bucket = bucketDays(v); continue; }
    if (ALLOWED_PROPS.has(k) && (typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 20))) out[k] = v;
  }
  return out;
}

function trackingAllowed(): boolean {
  try {
    if (!TOOL_EVENTS_ENABLED) return false;
    if (navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1') return false;
    if (new URLSearchParams(window.location.search).has('pm_test')) return false;
    return true;
  } catch { return false; }
}

export function buildToolEvent(name: ToolEventName, tool: string, props: ToolEventProps) {
  const ctx = getAnalyticsContext();
  const stored = getCampaignAttribution();
  return {
    event_id: ctx.event_id, event_name: name, anonymous_id: ctx.anonymous_id, session_id: ctx.session_id,
    route: window.location.pathname, occurred_at: new Date().toISOString(),
    platform: ctx.platform, app_version: ctx.app_version, os: ctx.os, browser: ctx.browser, device_class: ctx.device_class,
    locale: ctx.locale, timezone: ctx.timezone,
    utm_source: stored.utm_source, utm_medium: stored.utm_medium, utm_campaign: stored.utm_campaign, utm_content: stored.utm_content,
    referrer_host: stored.referrer_host, landing_path: stored.landing_path ?? window.location.pathname,
    properties: sanitizeToolProps(tool, props),
  };
}

export function emitToolEvent(tool: string, shortName: string, props: ToolEventProps = {}): void {
  const name = (`tool_${shortName}`) as ToolEventName;
  try { window.dispatchEvent(new CustomEvent('petmol:tool', { detail: { tool, name, ...props } })); } catch { /* noop */ }
  if (!(TOOL_EVENT_NAMES as readonly string[]).includes(name) || !trackingAllowed()) return;
  try {
    void fetch(`${API_BASE_URL}/analytics/event`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify(buildToolEvent(name, tool, props)),
    }).catch(() => undefined);
  } catch { /* medir nunca pode quebrar a ferramenta */ }
}
