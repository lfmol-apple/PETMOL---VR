import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE_URL } from '@/lib/siteUrl';
import { CAES, GATOS_RACAS } from '@/features/racas/data';

export const metadata: Metadata = {
  title: 'Raças de cachorro e de gato | PETMOL',
  description: 'Tamanho, pelo e temperamento de cada raça de cachorro e de gato, com fontes.',
  itunes: { appId: '6809570555' },
  alternates: { canonical: `${SITE_URL}/racas` },
};

export default function RacasPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      <h1 className="text-3xl font-black text-slate-950">Raças de cachorro e de gato</h1>
      <p className="mt-1 text-[15px] text-slate-700">Escolha a raça e veja o que o padrão oficial diz sobre ela.</p>
      {([['Cachorros', CAES], ['Gatos', GATOS_RACAS]] as const).map(([titulo, lista]) => (
        <section key={titulo} className="mt-6">
          <h2 className="text-xl font-black text-slate-900">{titulo}</h2>
          <ul className="mt-3 space-y-2">
            {lista.map((r) => (
              <li key={r.slug}>
                <Link href={`/racas/${r.slug}`} className="block rounded-2xl border border-blue-100 bg-white px-4 py-4 font-black text-slate-900">{r.nome}</Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <nav aria-label="Mais do PETMOL" className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-[15px] font-bold text-blue-700">
        <Link href="/guias" className="underline">Guias para tutores</Link>
        <Link href="/nomes-para-cachorro" className="underline">Nomes para cachorro</Link>
      </nav>
    </main>
  );
}
