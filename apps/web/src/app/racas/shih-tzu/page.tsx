import type { Metadata } from 'next';
import Link from 'next/link';
import { WebInstallStrip } from '@/components/guides/WebInstallStrip';

export const metadata: Metadata = {
  title: 'Shih Tzu: peso, altura, pelo, olhos e calor | PETMOL',
  description: 'Peso e altura do padrão da raça e os cuidados do dia a dia com o shih tzu: olhos, escovação, banho e calor. Com fontes.',
  itunes: { appId: '6809570555' },
};

const CUIDADOS = [
  ['Olhos', 'São grandes e pedem atenção: mantenha a região limpa e seca. Vermelhidão, secreção ou o cão esfregando os olhos são motivo para falar com o veterinário.'],
  ['Pelo', 'O pelo comprido embaraça fácil: escove com frequência, de preferência todo dia. Muita gente prefere a tosa curta para facilitar.'],
  ['Calor', 'Tem focinho curto, o que aumenta o risco de superaquecer. Evite o calor forte do verão e deixe água fresca. Se ele tiver dificuldade para respirar, procure o veterinário na hora.'],
  ['Passeio', 'Por causa do formato do corpo e do focinho curto, prefira prender a guia no peitoral, não na coleira.'],
];

export default function ShihTzuPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-6 text-slate-800">
      <p className="text-[13px] font-black uppercase tracking-wide text-blue-700">Raças</p>
      <h1 className="mt-1 text-3xl font-black leading-tight text-slate-950">Shih tzu: o que cuidar no dia a dia</h1>

      <dl className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-blue-100 bg-white p-4"><dt className="text-[12px] font-bold text-slate-500">Peso ideal</dt><dd className="text-xl font-black">4,5 a 7,5 kg</dd></div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4"><dt className="text-[12px] font-bold text-slate-500">Altura máxima</dt><dd className="text-xl font-black">27 cm</dd></div>
      </dl>

      <div className="mt-4 empty:hidden">
        <WebInstallStrip placement="raca-shih-tzu" campaign="racas" title="Tem um shih tzu em casa?" body="Anote vacinas, ração e banho no PETMOL e receba os avisos." />
      </div>

      {CUIDADOS.map(([t, x]) => (
        <section key={t} className="mt-6">
          <h2 className="text-xl font-black text-slate-900">{t}</h2>
          <p className="mt-1 text-[15px] leading-relaxed">{x}</p>
        </section>
      ))}

      <Link href="/guias/quanto-tempo-dura-saco-de-racao" className="mt-7 block rounded-2xl bg-blue-600 px-5 py-4 text-center font-black text-white">
        Calcular quanto dura o saco de ração
      </Link>

      <p className="mt-8 text-[12px] leading-relaxed text-slate-500">
        Fontes: <a className="underline" href="https://cbkc.org/application/views/docs/padroes/padrao-raca_835.pdf">padrão da raça (CBKC/FCI)</a> para peso e altura;{' '}
        <a className="underline" href="https://www.petmd.com/dog/breeds/shih-tzu">petMD</a> para os cuidados. Este texto não substitui o veterinário.
      </p>
    </main>
  );
}
