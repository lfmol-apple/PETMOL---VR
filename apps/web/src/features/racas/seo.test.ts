import { describe, expect, it } from 'vitest';
import { getGuideBySlug } from '@/features/guides';
import { TODAS, getRaca } from './data';
import { alturaCm, GUIDES_FOR_CAT, GUIDES_FOR_DOG, breadcrumbJsonLd, guidesForBreed, racaMetadata, racaUrl, relatedBreeds } from './seo';

describe('SEO das raças', () => {
  it('toda raça tem canonical absoluto próprio, og e twitter', () => {
    for (const r of TODAS) {
      const m = racaMetadata(r);
      expect(m.alternates?.canonical, r.slug).toBe(racaUrl(r.slug));
      expect(String(m.alternates?.canonical)).toMatch(/^https?:\/\/.+\/racas\/[a-z0-9-]+$/);
      expect((m.openGraph as { url?: string }).url, r.slug).toBe(racaUrl(r.slug));
      expect(m.twitter).toBeTruthy();
    }
  });
  it('canonicals são únicos', () => {
    const set = new Set(TODAS.map((r) => String(racaMetadata(r).alternates?.canonical)));
    expect(set.size).toBe(TODAS.length);
  });
  it('raças relacionadas: 4, mesma espécie, sem a própria, sem repetir', () => {
    for (const r of TODAS) {
      const rel = relatedBreeds(r.slug);
      expect(rel.length, r.slug).toBe(4);
      expect(rel.map((x) => x.breed.slug)).not.toContain(r.slug);
      expect(new Set(rel.map((x) => x.breed.slug)).size).toBe(4);
      for (const x of rel) expect(x.breed.especie ?? 'cao').toBe(r.especie ?? 'cao');
    }
  });
  it('"porte parecido" só existe quando a raça tem altura no padrão, e a altura é de fato próxima', () => {
    for (const r of TODAS) {
      const rel = relatedBreeds(r.slug);
      const porte = rel.filter((x) => x.motivo === 'porte');
      if (alturaCm(r) === null) expect(porte, r.slug).toHaveLength(0);
      else {
        expect(porte.length, r.slug).toBe(3);
        for (const x of porte) expect(alturaCm(x.breed), x.breed.slug).not.toBeNull();
      }
    }
    // exemplo: Golden (56–61 cm) não pode ter como "porte parecido" um cão pequeno
    const g = relatedBreeds('golden-retriever').filter((x) => x.motivo === 'porte').map((x) => alturaCm(x.breed) as number);
    for (const h of g) expect(Math.abs(h - (alturaCm(getRaca('golden-retriever')!) as number))).toBeLessThan(8);
  });
  it('toda raça recebe ao menos 1 link de entrada de outra raça (piso garantido pela vizinha alfabética)', () => {
    const inbound = new Map<string, number>();
    for (const r of TODAS) for (const x of relatedBreeds(r.slug)) inbound.set(x.breed.slug, (inbound.get(x.breed.slug) ?? 0) + 1);
    for (const r of TODAS) expect(inbound.get(r.slug) ?? 0, r.slug).toBeGreaterThanOrEqual(1);
  });
  it('estatística de cobertura de altura (documenta o limite dos dados)', () => {
    const caes = TODAS.filter((r) => r.especie !== 'gato');
    const com = caes.filter((r) => alturaCm(r) !== null).length;
    expect(com / caes.length).toBeGreaterThan(0.6);
    expect(TODAS.filter((r) => r.especie === 'gato' && alturaCm(r) !== null)).toHaveLength(0);
  });
  it('guias ligados existem', () => {
    for (const g of [...GUIDES_FOR_DOG, ...GUIDES_FOR_CAT]) expect(getGuideBySlug(g), g).toBeTruthy();
    expect(guidesForBreed(getRaca('vira-lata')!)).toEqual(GUIDES_FOR_DOG);
    expect(guidesForBreed(TODAS.find((r) => r.especie === 'gato')!)).toEqual(GUIDES_FOR_CAT);
  });
  it('breadcrumb tem 3 níveis com URLs absolutas', () => {
    const b = breadcrumbJsonLd(TODAS[0]);
    expect(b.itemListElement).toHaveLength(3);
    for (const i of b.itemListElement) expect(i.item).toMatch(/^https?:\/\//);
  });
});
