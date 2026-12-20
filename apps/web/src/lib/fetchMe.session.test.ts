import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMe, invalidateMe } from './fetchMe';
import { clearToken, getToken, setToken } from './auth-token';

const renewed = () => new Response('{}', { headers: { 'X-Session-Token': 'novo' } });

describe('renovação da sessão', () => {
  afterEach(() => { clearToken(); invalidateMe(); vi.unstubAllGlobals(); });

  it('grava o token renovado', async () => {
    setToken('antigo');
    vi.stubGlobal('fetch', vi.fn(async () => renewed()));
    await fetchMe('/api', 'antigo');
    expect(getToken()).toBe('novo');
    expect(document.cookie).toContain('petmol_auth=novo');
  });

  it('não loga de novo quem tocou em Sair enquanto a resposta vinha', async () => {
    setToken('antigo');
    vi.stubGlobal('fetch', vi.fn(async () => { clearToken(); return renewed(); }));
    await fetchMe('/api', 'antigo');
    expect(getToken()).toBeNull();
  });
});
