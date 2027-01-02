import { describe, expect, it } from 'vitest';
import config from '../next.config.mjs';

describe('configuração de SEO do Next', () => {
  it('htmlLimitedBots cobre qualquer user-agent (metadados no <head> para todos, inclusive Googlebot)', () => {
    const re = config.htmlLimitedBots as RegExp;
    expect(re).toBeInstanceOf(RegExp);
    for (const ua of ['Googlebot/2.1', 'Mozilla/5.0 (iPhone) Safari', 'bingbot', 'WhatsApp/2', '']) expect(re.test(ua || 'x')).toBe(true);
  });
});
