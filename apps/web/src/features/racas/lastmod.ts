/**
 * Data de modificação REAL de cada página de raça para o sitemap.
 * `lastmod.json` guarda, por raça, o hash do conteúdo e a data em que ele mudou. O teste `lastmod.test.ts` falha se o
 * conteúdo mudar sem a data acompanhar (rodar `UPDATE_RACAS_LASTMOD=1 npx vitest run src/features/racas/lastmod.test.ts`
 * atualiza só as raças alteradas). Assim o sitemap nunca mente: nem data antiga depois de editar, nem "hoje" a cada rastreio.
 */
import { createHash } from 'node:crypto';
import type { Raca } from './data';
import manifest from './lastmod.json';

export type LastmodManifest = Record<string, { hash: string; date: string }>;
export const racaHash = (r: Raca): string => createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 12);
export const racaLastmod = (slug: string): Date | undefined => {
  const e = (manifest as LastmodManifest)[slug];
  return e ? new Date(e.date) : undefined;
};
