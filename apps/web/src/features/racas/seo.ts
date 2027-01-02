/**
 * SEO e ligações internas das páginas de raça (puro e testável).
 * - canonical/openGraph: antes só existiam title/description.
 * - `relatedBreeds`: cada raça passa a linkar outras 4 da mesma espécie (antes 122 páginas tinham 1 único link de entrada).
 * - `guidesForBreed`: guias úteis para quem cuida de uma raça (ração, adoção/rotina, pet perdido).
 */
import type { Metadata } from 'next';
import { SITE_URL } from '@/lib/siteUrl';
import { TODAS, type Raca } from './data';

export const racaPath = (slug: string) => `/racas/${slug}`;
export const racaUrl = (slug: string) => `${SITE_URL}${racaPath(slug)}`;

export function racaMetadata(raca: Raca): Metadata {
  const title = `${raca.titulo} | PETMOL`;
  const url = racaUrl(raca.slug);
  return {
    title,
    description: raca.descricao,
    itunes: { appId: '6809570555' },
    alternates: { canonical: url },
    openGraph: { title: raca.titulo, description: raca.descricao, url, type: 'article', siteName: 'PETMOL', images: [{ url: `${SITE_URL}/og-image.png`, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', title: raca.titulo, description: raca.descricao, images: [`${SITE_URL}/og-image.png`] },
  };
}

/** Altura média (cm) do padrão oficial, quando a raça tem altura publicada. Só números do próprio padrão: nada é inventado. */
export function alturaCm(r: Raca): number | null {
  const m = r.medidas.find(([rotulo]) => /^altura/i.test(rotulo) && !/f[eê]mea/i.test(rotulo)) ?? r.medidas.find(([rotulo]) => /^altura/i.test(rotulo));
  if (!m) return null;
  const nums = (m[1].match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => Number(x.replace(',', '.'))).filter((x) => x > 5 && x < 120);
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

export interface RelatedBreed { breed: Raca; motivo: 'porte' | 'alfabetica' }

/**
 * Links entre raças (determinístico). Para quem a raça tem altura no padrão oficial: as 3 raças da mesma espécie com
 * altura mais próxima (motivo 'porte'). Sempre + 1 vizinha alfabética da mesma espécie (motivo 'alfabetica'), que também
 * garante que toda raça — com ou sem dado de altura — receba ao menos 1 link de entrada. Sem altura (gatos e 27% dos cães):
 * 4 vizinhas alfabéticas. Relevância só onde existe dado; onde não existe, não fingimos.
 */
export function relatedBreeds(slug: string, n = 4, all: Raca[] = TODAS): RelatedBreed[] {
  const self = all.find((r) => r.slug === slug);
  if (!self) return [];
  const same = all.filter((r) => (r.especie ?? 'cao') === (self.especie ?? 'cao'));
  const i = same.findIndex((r) => r.slug === slug);
  const out: RelatedBreed[] = [];
  const has = (s: string) => out.some((x) => x.breed.slug === s);
  const h = alturaCm(self);
  if (h !== null) {
    same
      .filter((r) => r.slug !== slug && alturaCm(r) !== null)
      .sort((a, b) => Math.abs((alturaCm(a) as number) - h) - Math.abs((alturaCm(b) as number) - h) || a.nome.localeCompare(b.nome, 'pt-BR'))
      .slice(0, n - 1)
      .forEach((breed) => out.push({ breed, motivo: 'porte' }));
  }
  for (let k = 1; out.length < Math.min(n, same.length - 1) && k <= same.length; k++) {
    const next = same[(i + k) % same.length];
    if (next.slug !== slug && !has(next.slug)) out.push({ breed: next, motivo: 'alfabetica' });
  }
  return out;
}

export const GUIDES_FOR_DOG = ['quanto-tempo-dura-saco-de-racao', 'checklist-adotou-cachorro', 'pet-perdido-o-que-fazer-nas-primeiras-horas'] as const;
export const GUIDES_FOR_CAT = ['quanto-de-racao-dar-para-gato', 'como-escolher-areia-higienica-para-gatos', 'gato-fugiu-de-casa-volta-sozinho-o-que-fazer'] as const;
export const guidesForBreed = (raca: Raca): readonly string[] => (raca.especie === 'gato' ? GUIDES_FOR_CAT : GUIDES_FOR_DOG);

export function breadcrumbJsonLd(raca: Raca) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'PETMOL', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: 'Raças', item: `${SITE_URL}/racas` },
      { '@type': 'ListItem', position: 3, name: raca.nome, item: racaUrl(raca.slug) },
    ],
  };
}
