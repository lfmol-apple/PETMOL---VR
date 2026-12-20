import { describe, expect, it } from 'vitest';
import { RACAS } from './data';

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
});
