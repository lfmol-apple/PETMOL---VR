import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TODAS } from './data';
import manifestJson from './lastmod.json';
import { racaHash, racaLastmod, type LastmodManifest } from './lastmod';

const manifest = manifestJson as LastmodManifest;
const today = () => new Date().toISOString().slice(0, 10);

describe('lastmod das raças (sitemap)', () => {
  if (process.env.UPDATE_RACAS_LASTMOD) {
    it('atualiza o manifesto (só o que mudou)', () => {
      const next: LastmodManifest = {};
      for (const r of TODAS) {
        const h = racaHash(r);
        next[r.slug] = manifest[r.slug]?.hash === h ? manifest[r.slug] : { hash: h, date: manifest[r.slug] ? today() : '2026-12-20' };
      }
      writeFileSync(path.join(__dirname, 'lastmod.json'), JSON.stringify(next, null, 1) + '\n');
    });
    return;
  }
  it('toda raça tem entrada e o conteúdo não mudou sem atualizar a data', () => {
    const stale = TODAS.filter((r) => manifest[r.slug]?.hash !== racaHash(r)).map((r) => r.slug);
    expect(stale, 'Conteúdo de raça mudou: rode UPDATE_RACAS_LASTMOD=1 npx vitest run src/features/racas/lastmod.test.ts').toEqual([]);
  });
  it('não há entradas de raças que não existem mais', () => {
    const slugs = new Set(TODAS.map((r) => r.slug));
    expect(Object.keys(manifest).filter((s) => !slugs.has(s))).toEqual([]);
  });
  it('datas válidas e nunca no futuro', () => {
    for (const r of TODAS) {
      const d = racaLastmod(r.slug)!;
      expect(Number.isNaN(d.getTime()), r.slug).toBe(false);
      expect(d.getTime()).toBeLessThanOrEqual(Date.now() + 86400000);
    }
  });
});
