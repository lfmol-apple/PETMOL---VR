import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ native: false, platform: 'android', track: vi.fn() }));
vi.mock('@/lib/nativeApp', () => ({ isNativeAppClient: () => mocks.native }));
vi.mock('@/lib/appStores', () => ({ detectStorePlatform: () => mocks.platform }));
vi.mock('@/lib/landingEvents', () => ({ trackDownloadClick: mocks.track }));
import { WebInstallStrip } from './WebInstallStrip';

const props = { placement: 'guia-topo-x', campaign: 'guias', title: 'T', body: 'B' };
afterEach(() => { cleanup(); mocks.native = false; mocks.platform = 'android'; mocks.track.mockClear(); });

describe('WebInstallStrip', () => {
  it('no Android leva à Play com a campanha e mede o clique', () => {
    render(<WebInstallStrip {...props} />);
    const a = screen.getByRole('link', { name: 'Baixar o app' });
    expect(a.getAttribute('href')).toContain('play.google.com');
    expect(decodeURIComponent(a.getAttribute('href')!)).toContain('utm_campaign=guias');
    fireEvent.click(a);
    expect(mocks.track).toHaveBeenCalledWith({ button: 'cta', placement: 'guia-topo-x', store: 'google' });
  });
  it('no iPhone leva à App Store', () => {
    mocks.platform = 'ios';
    render(<WebInstallStrip {...props} />);
    expect(screen.getByRole('link').getAttribute('href')).toContain('apps.apple.com');
  });
  it('nunca aparece no app nativo, no computador nem no HTML inicial', () => {
    mocks.native = true;
    render(<WebInstallStrip {...props} />);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup(); mocks.native = false; mocks.platform = 'desktop';
    render(<WebInstallStrip {...props} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(renderToStaticMarkup(createElement(WebInstallStrip, props))).toBe('');
  });
});
