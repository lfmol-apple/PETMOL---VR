'use client';

/**
 * Selos oficiais das lojas logo abaixo do cabeçalho, para quem chega pelo navegador do celular sem conta conectada.
 * Começa escondido; nunca aparece no app nativo, no computador, na página inicial (que já tem os selos) nem nas telas
 * de entrada e de encaminhamento para a loja.
 */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { DownloadButton } from '@/components/landing/DownloadButton';
import { useAuth } from '@/contexts/AuthContext';
import { detectStorePlatform } from '@/lib/appStores';
import { isNativeAppClient } from '@/lib/nativeApp';

const HIDDEN = ['/login', '/register', '/register-pet', '/go', '/auth', '/handoff', '/home', '/profile', '/excluir-conta', '/recommendations'];

export function TopStoreBadges() {
  const pathname = usePathname() ?? '/';
  const { tutor, token } = useAuth();
  const [mobileWeb, setMobileWeb] = useState(false);
  useEffect(() => {
    if (isNativeAppClient()) return;
    setMobileWeb(detectStorePlatform(navigator.userAgent || '', navigator.maxTouchPoints || 0, navigator.platform || '') !== 'desktop');
  }, []);
  if (!mobileWeb || tutor || token || pathname === '/') return null;
  if (HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  return (
    <aside aria-label="Baixar o PETMOL" className="border-b border-blue-100 bg-blue-50 px-3 py-3 text-center">
      <p className="mb-2 text-[15px] font-black text-slate-900">Baixe o app do seu pet</p>
      <DownloadButton placement="topo" compact />
    </aside>
  );
}
