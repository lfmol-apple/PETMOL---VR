'use client';

/**
 * Convite discreto para quem está no COMPUTADOR: um QR Code que abre a página /go/instalar no celular
 * (ela escolhe a loja certa — Play ou App Store — pelo aparelho). O QR é um arquivo estático gerado uma vez
 * (`/qr-instalar.svg`, com `utm_medium=qr`), então não há biblioteca nem custo em tempo de execução.
 * Começa escondido e só aparece no computador e fora do app nativo; no celular quem aparece é o WebInstallStrip.
 * O escaneamento não é medido aqui (acontece no celular); ele aparece como visita em /go/instalar com utm_medium=qr.
 */
import { useEffect, useState } from 'react';
import { detectStorePlatform } from '@/lib/appStores';
import { isNativeAppClient } from '@/lib/nativeApp';

export function DesktopInstallQr({ title, body }: { title: string; body: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (isNativeAppClient()) return;
    setShow(detectStorePlatform(navigator.userAgent || '', navigator.maxTouchPoints || 0, navigator.platform || '') === 'desktop');
  }, []);
  if (!show) return null;
  return (
    <aside aria-label="Baixar o PETMOL no celular" className="flex items-center gap-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/qr-instalar.svg" alt="QR Code para baixar o PETMOL no celular" width={88} height={88} className="h-[88px] w-[88px] flex-shrink-0 rounded-lg bg-white p-1" />
      <p className="min-w-0 text-[13px] leading-snug text-slate-600">
        <strong className="block text-[14px] font-black text-slate-900">{title}</strong>
        {body}
        <span className="mt-1 block text-[12px] text-slate-500">Aponte a câmera do celular para o código.</span>
      </p>
    </aside>
  );
}
