import { describe, expect, it } from 'vitest';
import { RACAS, TODAS } from './data';

describe('páginas de raça', () => {
  it('slugs únicos e descrição que cabe no Google', () => {
    expect(new Set(RACAS.map((r) => r.slug)).size).toBe(RACAS.length);
    for (const r of RACAS) expect(r.descricao.length, r.slug).toBeLessThanOrEqual(160);
  });
  it('quem mostra medida ou fala de saúde de uma raça cita a fonte', () => {
    for (const r of RACAS.filter((x) => x.slug !== 'vira-lata')) {
      expect(r.padraoId, r.slug).toBeTruthy();
      expect(r.cuidadosFonte, r.slug).toContain('petmd.com/dog/breeds/');
      expect(r.pdsaFonte, r.slug).toContain('pdsa.org.uk/');
    }
  });

  it('todas as raças: endereço único, padrão citado e nada vazio', () => {
    expect(TODAS.length).toBeGreaterThanOrEqual(113);
    expect(new Set(TODAS.map((r) => r.slug)).size).toBe(TODAS.length);
    for (const r of TODAS) {
      expect(r.descricao.length, r.slug).toBeLessThanOrEqual(160);
      if (r.slug !== 'vira-lata') expect(Boolean(r.padraoId) || Boolean(r.fonte), r.slug).toBe(true);
      expect(r.cuidados.length, r.slug).toBeGreaterThan(0);
      for (const [rotulo, valor] of r.medidas) expect(valor, `${r.slug} ${rotulo}`).toBeTruthy();
      for (const [, texto] of r.cuidados) expect(texto, r.slug).toBeTruthy();
    }
  });
});
