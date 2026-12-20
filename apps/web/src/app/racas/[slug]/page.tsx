import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WebInstallStrip } from '@/components/guides/WebInstallStrip';
import { getRaca, padraoUrl, TODAS } from '@/features/racas/data';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => TODAS.map((r) => ({ slug: r.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const raca = getRaca((await params).slug);
  if (!raca) return {};
  return { title: `${raca.titulo} | PETMOL`, description: raca.descricao, itunes: { appId: '6809570555' } };
}

export default async function RacaPage({ params }: Props) {
  const raca = getRaca((await params).slug);
  if (!raca) notFound();
  return (
    <main className="mx-auto max-w-xl px-4 py-6 text-slate-800">
      <Link href="/racas" className="text-[13px] font-black uppercase tracking-wide text-blue-700">{raca.especie === 'gato' ? 'Raças de gato' : 'Raças'}</Link>
      <h1 className="mt-1 text-3xl font-black leading-tight text-slate-950">{raca.titulo}</h1>

      {raca.medidas.length > 0 && (
        <dl className="mt-5 grid grid-cols-2 gap-3">
          {raca.medidas.map(([rotulo, valor]) => (
            <div key={rotulo} className="rounded-2xl border border-blue-100 bg-white p-4">
              <dt className="text-[12px] font-bold text-slate-500">{rotulo}</dt>
              <dd className="text-xl font-black">{valor}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-4 empty:hidden">
        <WebInstallStrip placement={`raca-${raca.slug}`} campaign="racas" title={raca.especie === 'gato' ? 'Cuida de um gato assim em casa?' : 'Cuida de um desses em casa?'} body="Anote vacinas, ração e banho no PETMOL e receba os avisos." />
      </div>

      {raca.cuidados.map(([t, x]) => (
        <section key={t} className="mt-6">
          <h2 className="text-xl font-black text-slate-900">{t}</h2>
          <p className="mt-1 text-[15px] leading-relaxed">{x}</p>
        </section>
      ))}

      <Link href="/guias/quanto-tempo-dura-saco-de-racao" className="mt-7 block rounded-2xl bg-blue-600 px-5 py-4 text-center font-black text-white">
        Calcular quanto dura o saco de ração
      </Link>

      <p className="mt-8 text-[12px] leading-relaxed text-slate-500">
        {raca.fonte && (<>Fonte: <a className="underline" href={raca.fonte.url}>{raca.fonte.nome}</a>, resumido em português. </>)}
        {raca.padraoId && (<>Fontes: <a className="underline" href={padraoUrl(raca.padraoId)}>padrão oficial da raça (CBKC)</a> {raca.cuidadosFonte ? 'para as medidas; ' : 'para as informações desta página. '}</>)}
        {raca.cuidadosFonte && (<><a className="underline" href={raca.cuidadosFonte}>petMD</a> e <a className="underline" href={raca.pdsaFonte}>PDSA</a> para os cuidados. </>)}
        Este texto não substitui o veterinário.
      </p>
    </main>
  );
}
