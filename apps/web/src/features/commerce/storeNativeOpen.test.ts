import { describe, expect, it, vi } from 'vitest';
import { isStoreNativeOpenUrl, isStoreNativeOpenUser } from './storeNativeOpen';

describe('isStoreNativeOpenUrl', () => {
  it('só lojas cuja comissão vai no link: Mercado Livre, Shopee e Amazon', () => {
    for (const u of ['https://meli.la/2ftAKx5', 'https://www.mercadolivre.com.br/social/x?matt_word=a', 'https://s.shopee.com.br/abc', 'https://www.amazon.com.br/s?k=pet&tag=t', 'https://amzn.to/xyz']) {
      expect(isStoreNativeOpenUrl(u)).toBe(true);
    }
  });
  it('Cobasi, Petz, http e lixo não', () => {
    for (const u of ['https://www.cobasi.com.br/x/p', 'https://mais.app/IvUCAG', 'https://www.petz.com.br/parceiro/PETMOL', 'http://meli.la/x', 'lixo', '']) {
      expect(isStoreNativeOpenUrl(u)).toBe(false);
    }
  });
});

describe('isStoreNativeOpenUser — modo desligado', () => {
  it('nunca abre o app nativo da loja (nem para admin) e nem consulta a rede: as lojas abrem dentro do PETMOL', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await isStoreNativeOpenUser()).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
