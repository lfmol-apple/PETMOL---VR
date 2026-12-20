/**
 * GET /auth/me com dedupe. Um único carregamento da Home disparava /auth/me
 * 3-5× (AuthContext + 2 pontos do bootstrap dos pets) — cada uma é uma ida e
 * volta de rede em série com o resto do boot. Requisições iguais (mesmo
 * token) dentro de TTL_MS compartilham a mesma resposta.
 *
 * Só GET. PATCH/DELETE /auth/me continuam chamando fetch direto. `invalidateMe()`
 * deve ser chamado depois de qualquer PATCH pra próxima leitura ver o dado novo.
 */
import { getToken, setToken } from './auth-token';

const TTL_MS = 4000;

let cached: { key: string; at: number; promise: Promise<Response> } | null = null;

export function invalidateMe(): void {
  cached = null;
}

export function fetchMe(apiBase: string, token: string | null, timeoutMs = 15000): Promise<Response> {
  const key = `${apiBase}|${token ?? ''}`;
  const now = Date.now();
  if (cached && cached.key === key && now - cached.at < TTL_MS) {
    return cached.promise.then((r) => r.clone());
  }
  const promise = fetch(`${apiBase}/auth/me`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(timeoutMs),
  }).then((r) => {
    // Renovação da sessão. Só grava se o token guardado ainda é o desta chamada: quem tocou em
    // "Sair" (ou trocou de conta) no meio do caminho não pode ser logado de novo.
    const fresh = r.headers?.get('X-Session-Token');
    if (fresh && token && getToken() === token) setToken(fresh);
    return r;
  });
  cached = { key, at: now, promise };
  // falha de rede não fica em cache
  promise.catch(() => { if (cached?.promise === promise) cached = null; });
  return promise.then((r) => r.clone());
}
