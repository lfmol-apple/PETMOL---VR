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

/** Raças vizinhas (mesma espécie, ordem alfabética, circular). Determinístico: o mesmo build gera os mesmos links. */
export function relatedBreeds(slug: string, n = 4, all: Raca[] = TODAS): Raca[] {
  const self = all.find((r) => r.slug === slug);
  if (!self) return [];
  const same = all.filter((r) => (r.especie ?? 'cao') === (self.especie ?? 'cao'));
  const i = same.findIndex((r) => r.slug === slug);
  const out: Raca[] = [];
  for (let k = 1; out.length < Math.min(n, same.length - 1); k++) {
    const next = same[(i + k) % same.length];
    if (next.slug !== slug) out.push(next);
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
