'use client';

import { useState } from 'react';
import { WebInstallStrip } from '@/components/guides/WebInstallStrip';
import { NOMES, type Sexo } from './nomes';

export function Gerador() {
  const [sexo, setSexo] = useState<Sexo>('femea');
  const [nome, setNome] = useState<string | null>(null);
  const sortear = () => {
    const lista = NOMES[sexo].filter((n) => n !== nome);
    setNome(lista[Math.floor(Math.random() * lista.length)]);
  };
  const texto = nome ? `Que tal o nome ${nome} pro cachorro? 🐶 https://www.petmol.com.br/nomes-para-cachorro` : '';

  return (
    <div className="mt-5 rounded-3xl border border-blue-200 bg-blue-50/60 p-5 text-center">
      <div className="grid grid-cols-2 gap-2">
        {(['femea', 'macho'] as const).map((s) => (
          <button key={s} type="button" onClick={() => { setSexo(s); setNome(null); }} aria-pressed={sexo === s}
            className={`rounded-full py-2.5 text-[14px] font-black ${sexo === s ? 'bg-blue-600 text-white' : 'bg-white text-slate-500'}`}>
            {s === 'femea' ? 'Fêmea' : 'Macho'}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="py-7 text-4xl font-black text-slate-950">{nome ?? '?'}</p>
      <button type="button" onClick={sortear} className="w-full rounded-2xl bg-blue-600 py-3.5 text-[16px] font-black text-white active:scale-[0.99]">
        {nome ? 'Sortear outro' : 'Sortear um nome'}
      </button>
      {nome && (
        <>
          <a href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer"
            className="mt-2 block rounded-2xl border border-[#25D366]/40 bg-white py-3 text-[14px] font-black text-[#128C4A]">
            Perguntar no WhatsApp
          </a>
          <div className="mt-3 text-left empty:hidden">
            <WebInstallStrip placement="nomes" campaign="nomes" title={`Vai ser ${nome}?`} body="Cadastre no PETMOL e guarde as vacinas e a ração." />
          </div>
        </>
      )}
    </div>
  );
}
