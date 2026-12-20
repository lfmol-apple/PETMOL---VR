import type { Metadata } from 'next';
import Link from 'next/link';
import { RACAS } from '@/features/racas/data';

export const metadata: Metadata = {
  title: 'Raças de cachorro: tamanho e cuidados | PETMOL',
  description: 'Tamanho e cuidados do dia a dia das raças de cachorro mais comuns no Brasil, com fontes.',
  itunes: { appId: '6809570555' },
};

export default function RacasPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      <h1 className="text-3xl font-black text-slate-950">Raças de cachorro</h1>
      <p className="mt-1 text-[15px] text-slate-700">Escolha a raça e veja o que cuidar no dia a dia.</p>
      <ul className="mt-5 space-y-2">
        {RACAS.map((r) => (
          <li key={r.slug}>
            <Link href={`/racas/${r.slug}`} className="block rounded-2xl border border-blue-100 bg-white px-4 py-4 font-black text-slate-900">{r.nome}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
