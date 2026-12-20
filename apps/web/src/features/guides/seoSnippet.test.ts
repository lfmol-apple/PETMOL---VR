import { describe, expect, it } from 'vitest';
import { generateMetadata } from '@/app/guias/[slug]/page';
import { getAllGuides, getGuideBySlug } from './index';
import { bagDuration } from './calculators';

const meta = (slug: string) => generateMetadata({ params: { slug } } as never);

describe('título e resumo exibidos na busca', () => {
  it('usa os textos de busca sem mudar o título visível na página', async () => {
    const m = await meta('quanto-tempo-dura-saco-de-racao');
    expect(m.title).toBe('Quanto tempo dura um saco de ração? Calcule agora | Guias PETMOL');
    expect(m.description).toContain('quantos dias a ração dura');
    expect(getGuideBySlug('quanto-tempo-dura-saco-de-racao')?.title).toBe('Quanto tempo dura um saco de ração? Calculadora e tabela');
  });
  it('a guia do gato também ganha o texto de busca', async () => {
    const m = await meta('gato-fugiu-de-casa-volta-sozinho-o-que-fazer');
    expect(m.title).toBe('Meu gato sumiu: ele volta sozinho? O que fazer | Guias PETMOL');
  });
  it('o exemplo prometido no resumo bate com a calculadora', () => {
    expect(bagDuration({ bagKg: 10, dailyGrams: 200 }).days).toBe(50);
  });
  it('guias sem texto próprio continuam como antes; resumos cabem no resultado e não se repetem', async () => {
    const outro = getAllGuides().find((g) => !g.seoTitle)!;
    const m = await meta(outro.slug);
    expect(m.title).toBe(`${outro.title} | Guias PETMOL`);
    expect(m.description).toBe(outro.description);
    const descs = getAllGuides().map((g) => g.seoDescription ?? g.description);
    expect(new Set(descs).size).toBe(descs.length);
    for (const g of getAllGuides()) if (g.seoDescription) expect(g.seoDescription.length).toBeLessThanOrEqual(160);
  });
});
