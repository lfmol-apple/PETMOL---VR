'use client';

/**
 * Convite curto para instalar o app, para quem chega de fora (Google, link compartilhado no WhatsApp).
 * Só aparece no NAVEGADOR DE CELULAR: começa escondido, some dentro do app nativo e no computador.
 * O clique é medido como os demais (`landing_download_click` com o `placement`), e a loja recebe a campanha.
 */
import { useEffect, useState } from 'react';
import { detectStorePlatform, type StorePlatform } from '@/lib/appStores';
import { appStoreUrl, googlePlayUrl } from '@/lib/landingLinks';
import { trackDownloadClick } from '@/lib/landingEvents';
import { isNativeAppClient } from '@/lib/nativeApp';

export function WebInstallStrip({ placement, campaign, title, body }: { placement: string; campaign: string; title: string; body: string }) {
  const [platform, setPlatform] = useState<StorePlatform>('desktop');
  useEffect(() => {
    if (isNativeAppClient()) return;
    setPlatform(detectStorePlatform(navigator.userAgent || '', navigator.maxTouchPoints || 0, navigator.platform || ''));
  }, []);
  if (platform === 'desktop') return null;

  const params = { utm_medium: 'site', utm_campaign: campaign };
  const href = platform === 'android' ? googlePlayUrl(placement, params) : appStoreUrl(placement, params);
  return (
    <aside aria-label="Baixar o PETMOL" className="flex items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3">
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-slate-600">
        <strong className="block text-[14px] font-black text-slate-900">{title}</strong>
        {body}
      </p>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => trackDownloadClick({ button: 'cta', placement, store: platform === 'android' ? 'google' : 'apple' })}
        className="flex-shrink-0 rounded-full bg-[#0056D2] px-4 py-2.5 text-[13px] font-black text-white active:scale-95"
      >
        Baixar o app
      </a>
    </aside>
  );
}
