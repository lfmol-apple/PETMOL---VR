import { TODAS } from '@/features/racas/data';
import { racaLastmod } from '@/features/racas/lastmod';
import { SITE_URL } from '@/lib/siteUrl';
import { MetadataRoute } from 'next';
import { getAllGuides } from '@/features/guides';
import { PUBLIC_GUIDES_PAGE_ENABLED } from './publicCommercePages';
import { activeAlertUrls, type PublicCase } from '@/lib/sitemapAlerts';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000';
const SERVER_API_BASE_URL = API_BASE_URL.startsWith('http')
  ? API_BASE_URL.replace(/\/$/, '')
  : `${SITE_URL.replace(/\/$/, '')}${API_BASE_URL}`;

async function getPublicMissingPetUrls(): Promise<MetadataRoute.Sitemap> {
  try {
    const res = await fetch(`${SERVER_API_BASE_URL}/missing-pets/public-cases`, {
      next: { revalidate: 900 },
    });
    if (!res.ok) return [];
    const cases = (await res.json()) as PublicCase[];
    return activeAlertUrls(cases, SITE_URL);
  } catch {
    return [];
  }
}

/** Páginas institucionais públicas — sempre no índice, independentes da área
 *  de guias (que pode estar pausada). */
function getInstitutionalUrls(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/nomes-para-cachorro`, lastModified: new Date('2026-12-20'), changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${SITE_URL}/racas`, lastModified: new Date('2026-12-20'), changeFrequency: 'weekly' as const, priority: 0.7 },
    ...TODAS.map((r) => ({ url: `${SITE_URL}/racas/${r.slug}`, lastModified: racaLastmod(r.slug), changeFrequency: 'monthly' as const, priority: 0.6 })),
    { url: `${SITE_URL}/sobre`, lastModified: new Date('2026-08-30'), changeFrequency: 'yearly' as const, priority: 0.4 },
    { url: `${SITE_URL}/politica-editorial`, lastModified: new Date('2026-08-30'), changeFrequency: 'yearly' as const, priority: 0.4 },
    { url: `${SITE_URL}/transparencia`, lastModified: new Date('2026-09-01'), changeFrequency: 'yearly' as const, priority: 0.4 },
  ];
}

/** Guias — só entram no sitemap enquanto a área editorial estiver ativa. */
function getGuideUrls(): MetadataRoute.Sitemap {
  if (!PUBLIC_GUIDES_PAGE_ENABLED) return [];
  const guides = getAllGuides();
  const latest = guides.reduce(
    (acc, g) => (g.updatedAt > acc ? g.updatedAt : acc),
    guides[0]?.updatedAt ?? '2026-08-30',
  );
  return [
    {
      url: `${SITE_URL}/guias`,
      lastModified: new Date(latest),
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    ...guides.map((guide) => ({
      url: `${SITE_URL}/guias/${guide.slug}`,
      lastModified: new Date(guide.updatedAt),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
  ];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Só páginas públicas que respondem 200 e podem ser indexadas. Datas de atualização: só onde há uma data real
  // (as demais ficam sem lastModified — nunca `new Date()`, que mente a cada rastreamento).
  const staticPages: MetadataRoute.Sitemap = [
    { url: SITE_URL, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/achei-um-pet`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/reportar-pet-perdido`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/legal/privacy`, lastModified: new Date('2026-11-17'), changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/legal/terms`, lastModified: new Date('2026-11-17'), changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/recommendations`, lastModified: new Date('2026-09-01'), changeFrequency: 'weekly', priority: 0.6 },
  ];

  return [
    ...staticPages,
    ...getInstitutionalUrls(),
    ...getGuideUrls(),
    ...(await getPublicMissingPetUrls()),
  ];
}
