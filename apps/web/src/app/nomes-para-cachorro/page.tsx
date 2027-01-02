import type { Metadata } from 'next';
import { SITE_URL } from '@/lib/siteUrl';
import { Gerador } from './Gerador';
import { NOMES } from './nomes';

export const metadata: Metadata = {
  title: 'Nomes para cachorro: sorteie o nome do seu filhote | PETMOL',
  description: 'Sorteie nomes para cachorro macho ou fêmea, mande no WhatsApp para a família votar e veja a lista completa.',
  itunes: { appId: '6809570555' },
  alternates: { canonical: `${SITE_URL}/nomes-para-cachorro` },
};

export default function NomesPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-6 text-slate-800">
      <h1 className="text-3xl font-black leading-tight text-slate-950">Nomes para cachorro</h1>
      <p className="mt-1 text-[15px]">Sorteie, mande no grupo da família e deixe todo mundo votar.</p>
      <Gerador />
      {(['femea', 'macho'] as const).map((s) => (
        <section key={s} className="mt-8">
          <h2 className="text-xl font-black">Nomes para cachorro {s === 'femea' ? 'fêmea' : 'macho'}</h2>
          <p className="mt-2 text-[15px] leading-relaxed">{NOMES[s].join(', ')}.</p>
        </section>
      ))}
    </main>
  );
}
