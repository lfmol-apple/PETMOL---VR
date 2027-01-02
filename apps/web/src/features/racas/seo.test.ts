import { describe, expect, it } from 'vitest';
import { getGuideBySlug } from '@/features/guides';
import { TODAS, getRaca } from './data';
import { GUIDES_FOR_CAT, GUIDES_FOR_DOG, breadcrumbJsonLd, guidesForBreed, racaMetadata, racaUrl, relatedBreeds } from './seo';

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
      expect(rel.map((x) => x.slug)).not.toContain(r.slug);
      expect(new Set(rel.map((x) => x.slug)).size).toBe(4);
      for (const x of rel) expect(x.especie ?? 'cao').toBe(r.especie ?? 'cao');
    }
  });
  it('toda raça recebe ao menos 4 links de entrada de outras raças (fim da página de 1 link)', () => {
    const inbound = new Map<string, number>();
    for (const r of TODAS) for (const x of relatedBreeds(r.slug)) inbound.set(x.slug, (inbound.get(x.slug) ?? 0) + 1);
    for (const r of TODAS) expect(inbound.get(r.slug) ?? 0, r.slug).toBeGreaterThanOrEqual(4);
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
