import type { Viewport } from 'next';

/** Páginas públicas de conteúdo: permitem zoom (acessibilidade). O viewport global (app/layout.tsx) trava o zoom por causa do app nativo; esta rota não existe no app, então pode ser diferente. */
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 5, viewportFit: 'cover', themeColor: '#003DA8' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
