'use client';

/**
 * Planejador de ração — PROTÓTIPO do piloto 1 (não publicado).
 * Mobile-first, sem cadastro, sem guardar nada: tudo roda no aparelho. Substitui a calculadora simples do guia
 * `quanto-tempo-dura-saco-de-racao` mantendo a mesma URL e o mesmo lugar na página.
 *
 * O convite ao app vem DEPOIS do resultado e fala só do que o app já faz (aviso antes de a ração acabar).
 * Os números desta tela NÃO são levados para o app (esse caminho não existe hoje).
 */
import { useEffect, useId, useState } from 'react';
import { WebInstallStrip } from '@/components/guides/WebInstallStrip';
import { DateField } from '@/components/ui/DateField';
import { emitToolEvent as emitToolEventBase } from '@/features/guides/toolEvents';
import { DesktopInstallQr } from '@/components/guides/DesktopInstallQr';
import {
  LIMITS,
  buildShareText,
  computePlan,
  formatDateBR,
  gramsFromMeasure,
  gramsFromPreviousBag,
  toISODate,
  type PlannerAnimalInput,
  type PlannerErrors,
  type PlannerResult,
  type WeightUnit,
} from '@/features/guides/rationPlanner';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (n: number) => BRL.format(n);
const num1 = (n: number) => n.toFixed(1).replace('.', ',');
const BAG_SHORTCUTS = [1, 3, 10, 15, 20];

interface AnimalRow extends PlannerAnimalInput { id: number }

const emitToolEvent = (name: string, props: Record<string, string | number | boolean> = {}) => emitToolEventBase('ration_planner', name, props);

function localTodayISO(): string {
  const d = new Date();
  return toISODate(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
}

const INPUT = 'mt-1 w-full rounded-xl border bg-white px-3 py-3 text-[16px] text-slate-900 focus:outline-none focus:ring-2';
const okRing = 'border-slate-300 focus:border-blue-500 focus:ring-blue-200';
const badRing = 'border-red-400 focus:border-red-500 focus:ring-red-200';

function UnitToggle({ value, onChange, label }: { value: WeightUnit; onChange: (u: WeightUnit) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="mt-1 inline-flex flex-shrink-0 overflow-hidden rounded-xl border border-slate-300 bg-white">
      {(['kg', 'g'] as const).map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={value === u}
          onClick={() => onChange(u)}
          className={`min-h-[48px] min-w-[52px] px-3 text-[15px] font-bold ${value === u ? 'bg-blue-600 text-white' : 'text-slate-600'}`}
        >
          {u}
        </button>
      ))}
    </div>
  );
}


function ConsumptionHelper({ onUse, onClose }: { onUse: (grams: number, scope: 'animal' | 'total') => void; onClose: () => void }) {
  const uid = useId();
  const [tab, setTab] = useState<'measure' | 'bag'>('measure');
  const [perDay, setPerDay] = useState('');
  const [perMeasure, setPerMeasure] = useState('');
  const [prevBag, setPrevBag] = useState('');
  const [prevUnit, setPrevUnit] = useState<WeightUnit>('kg');
  const [prevDays, setPrevDays] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [value, setValue] = useState<number | null>(null);

  function run() {
    const out = tab === 'measure' ? gramsFromMeasure(perDay, perMeasure) : gramsFromPreviousBag(prevBag, prevUnit, prevDays);
    if (out.ok) { setValue(out.gramsPerDay); setMsg(null); } else { setValue(null); setMsg(out.error); }
  }
  const tabBtn = (id: 'measure' | 'bag', label: string) => (
    <button type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setValue(null); setMsg(null); }}
      className={`min-h-[44px] flex-1 rounded-lg px-2 text-[13px] font-bold ${tab === id ? 'bg-blue-600 text-white' : 'bg-white text-slate-600'}`}>{label}</button>
  );
  return (
    <div className="mt-2 rounded-xl border border-blue-200 bg-white p-3" role="group" aria-label="Descobrir quanto o pet come por dia">
      <p className="text-[13px] font-bold text-slate-800">Sem a tabela? Descubra com o que você já sabe:</p>
      <div className="mt-2 flex gap-2">{tabBtn('measure', 'Uso um copo ou medidor')}{tabBtn('bag', 'Sei quanto durou o último saco')}</div>
      {tab === 'measure' ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label htmlFor={`${uid}-m`} className="text-[12px] font-semibold text-slate-600">Medidas por dia
            <input id={`${uid}-m`} inputMode="decimal" value={perDay} onChange={(e) => setPerDay(e.target.value)} placeholder="Ex.: 2" className={`${INPUT} ${okRing}`} />
          </label>
          <label htmlFor={`${uid}-g`} className="text-[12px] font-semibold text-slate-600">Peso de 1 medida cheia (g)
            <input id={`${uid}-g`} inputMode="decimal" value={perMeasure} onChange={(e) => setPerMeasure(e.target.value)} placeholder="Ex.: 90" className={`${INPUT} ${okRing}`} />
          </label>
          <p className="col-span-2 text-[12px] text-slate-500">Para saber o peso da medida, encha o copo uma vez e pese numa balança de cozinha.</p>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="flex items-end gap-2">
            <label htmlFor={`${uid}-pb`} className="flex-1 text-[12px] font-semibold text-slate-600">Tamanho do último saco
              <input id={`${uid}-pb`} inputMode="decimal" value={prevBag} onChange={(e) => setPrevBag(e.target.value)} placeholder="Ex.: 10" className={`${INPUT} ${okRing}`} />
            </label>
            <UnitToggle value={prevUnit} onChange={setPrevUnit} label="Unidade do último saco" />
          </div>
          <label htmlFor={`${uid}-pd`} className="block text-[12px] font-semibold text-slate-600">Quantos dias ele durou
            <input id={`${uid}-pd`} inputMode="numeric" value={prevDays} onChange={(e) => setPrevDays(e.target.value)} placeholder="Ex.: 40" className={`${INPUT} ${okRing}`} />
          </label>
          <p className="text-[12px] text-slate-500">Vale para todos os animais que comiam desse saco, juntos.</p>
        </div>
      )}
      {msg && <p role="alert" className="mt-2 text-[13px] font-semibold text-red-600">{msg}</p>}
      {value !== null && (
        <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-[14px] text-emerald-900" data-testid="helper-value">
          Dá cerca de <strong>{value} g por dia</strong>{tab === 'bag' ? ' (todos juntos)' : ''}. Confira com a tabela da embalagem ou com o veterinário.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        {value === null
          ? <button type="button" onClick={run} className="min-h-[44px] flex-1 rounded-lg bg-blue-600 px-3 text-[14px] font-bold text-white">Calcular consumo</button>
          : <button type="button" onClick={() => onUse(value, tab === 'bag' ? 'total' : 'animal')} className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 px-3 text-[14px] font-bold text-white">Usar {value} g por dia</button>}
        <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-[14px] font-bold text-slate-600">Fechar</button>
      </div>
    </div>
  );
}

export function RationPlanner() {
  const uid = useId();
  const [bagAmount, setBagAmount] = useState('');
  const [bagUnit, setBagUnit] = useState<WeightUnit>('kg');
  const [animals, setAnimals] = useState<AnimalRow[]>([{ id: 1, amount: '', unit: 'g' }]);
  const [price, setPrice] = useState('');
  const [startDate, setStartDate] = useState('');
  const [errors, setErrors] = useState<PlannerErrors | null>(null);
  const [result, setResult] = useState<PlannerResult | null>(null);
  const [started, setStarted] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [nextId, setNextId] = useState(2);
  const [helperFor, setHelperFor] = useState<number | null>(null);

  useEffect(() => {
    setStartDate(localTodayISO());
    try {
      const u = new URL(window.location.href);
      u.search = '';
      u.hash = '';
      u.searchParams.set('utm_source', 'whatsapp');
      u.searchParams.set('utm_medium', 'share');
      u.searchParams.set('utm_campaign', 'calculadora-racao');
      setShareUrl(u.toString());
    } catch { /* sem URL, o texto sai sem link */ }
  }, []);

  function touch() {
    if (!started) { setStarted(true); emitToolEvent('started'); }
  }

  function calculate(e: React.FormEvent) {
    e.preventDefault();
    const out = computePlan({ bagAmount, bagUnit, animals, price, startDate }, localTodayISO());
    if (out.ok) {
      setErrors(null);
      setResult(out.result);
      emitToolEvent('result', { days: out.result.days, animals: animals.length, with_price: Boolean(out.result.cost) });
    } else {
      setResult(null);
      setErrors(out.errors);
      emitToolEvent('invalid');
    }
  }

  function reset() {
    setResult(null); setErrors(null); setBagAmount(''); setPrice(''); setStartDate(localTodayISO());
    setAnimals([{ id: nextId, amount: '', unit: 'g' }]); setNextId(nextId + 1); setStarted(false);
  }

  function patchAnimal(id: number, patch: Partial<PlannerAnimalInput>) {
    touch();
    setAnimals((list) => list.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }

  const bagErrId = `${uid}-bag-err`;
  const priceErrId = `${uid}-price-err`;
  const startErrId = `${uid}-start-err`;

  return (
    <form onSubmit={calculate} noValidate aria-label="Calculadora: duração e custo de um saco de ração" className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/50 p-4 sm:p-5">
      <p className="text-[13px] font-black uppercase tracking-wide text-blue-700">Calculadora</p>

      {/* saco */}
      <div>
        <label htmlFor={`${uid}-bag`} className="block text-[14px] font-bold text-slate-800">Tamanho do saco</label>
        <div className="flex items-start gap-2">
          <input
            id={`${uid}-bag`}
            inputMode="decimal"
            autoComplete="off"
            value={bagAmount}
            onChange={(e) => { touch(); setBagAmount(e.target.value); }}
            placeholder={bagUnit === 'kg' ? 'Ex.: 15' : 'Ex.: 1000'}
            aria-invalid={Boolean(errors?.bag)}
            aria-describedby={errors?.bag ? bagErrId : undefined}
            className={`${INPUT} ${errors?.bag ? badRing : okRing}`}
          />
          <UnitToggle value={bagUnit} onChange={(u) => { touch(); setBagUnit(u); }} label="Unidade do saco" />
        </div>
        <div className="mt-2 flex flex-wrap gap-2" aria-label="Tamanhos comuns">
          {BAG_SHORTCUTS.map((kg) => (
            <button
              key={kg}
              type="button"
              onClick={() => { touch(); setBagUnit('kg'); setBagAmount(String(kg)); }}
              className="min-h-[44px] rounded-full border border-blue-200 bg-white px-4 text-[14px] font-bold text-blue-700 active:scale-95"
            >
              {kg} kg
            </button>
          ))}
        </div>
        {errors?.bag && <p id={bagErrId} role="alert" className="mt-1 text-[13px] font-semibold text-red-600">{errors.bag}</p>}
      </div>

      {/* animais */}
      <fieldset className="space-y-3">
        <legend className="text-[14px] font-bold text-slate-800">Quanto come por dia</legend>
        <p className="-mt-1 text-[12px] text-slate-500">Veja a tabela da embalagem, na linha do peso do seu pet, ou siga a orientação do veterinário.</p>
        {animals.map((a, i) => {
          const err = errors?.animals[i];
          const errId = `${uid}-a${a.id}-err`;
          return (
            <div key={a.id} className="rounded-xl bg-white/70 p-3">
              {animals.length > 1 && (
                <div className="mb-1 flex items-center justify-between gap-2">
                  <input
                    aria-label={`Nome do animal ${i + 1} (opcional)`}
                    value={a.label ?? ''}
                    maxLength={20}
                    onChange={(e) => patchAnimal(a.id, { label: e.target.value })}
                    placeholder={`Animal ${i + 1} (nome opcional)`}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-[14px]"
                  />
                  <button type="button" onClick={() => setAnimals((l) => l.filter((x) => x.id !== a.id))} className="min-h-[44px] px-2 text-[13px] font-bold text-slate-500">
                    Remover
                  </button>
                </div>
              )}
              <div className="flex items-start gap-2">
                <input
                  aria-label={animals.length > 1 ? `Consumo por dia do animal ${i + 1}` : 'Consumo por dia'}
                  inputMode="decimal"
                  autoComplete="off"
                  value={a.amount}
                  onChange={(e) => patchAnimal(a.id, { amount: e.target.value })}
                  placeholder={a.unit === 'g' ? 'Ex.: 200' : 'Ex.: 0,2'}
                  aria-invalid={Boolean(err)}
                  aria-describedby={err ? errId : undefined}
                  className={`${INPUT} mt-0 ${err ? badRing : okRing}`}
                />
                <UnitToggle value={a.unit} onChange={(u) => patchAnimal(a.id, { unit: u })} label={`Unidade do consumo ${i + 1}`} />
              </div>
              {err && <p id={errId} role="alert" className="mt-1 text-[13px] font-semibold text-red-600">{err}</p>}
              {helperFor === a.id ? (
                <ConsumptionHelper
                  onClose={() => setHelperFor(null)}
                  onUse={(g, scope) => {
                    emitToolEvent('helper_used', { scope });
                    if (scope === 'total') { setAnimals([{ id: a.id, amount: String(g), unit: 'g' }]); }
                    else patchAnimal(a.id, { amount: String(g), unit: 'g' });
                    setHelperFor(null);
                  }}
                />
              ) : (
                <button type="button" onClick={() => { touch(); setHelperFor(a.id); emitToolEvent('helper_opened'); }} className="mt-2 min-h-[44px] text-[13px] font-bold text-blue-700 underline underline-offset-2">
                  Não sei quanto ele come por dia
                </button>
              )}
            </div>
          );
        })}
        {animals.length < LIMITS.maxAnimals && (
          <button
            type="button"
            onClick={() => { touch(); setAnimals((l) => [...l, { id: nextId, amount: '', unit: 'g' }]); setNextId(nextId + 1); }}
            className="min-h-[44px] rounded-full border border-blue-300 bg-white px-4 text-[14px] font-bold text-blue-700 active:scale-95"
          >
            + Outro animal come deste saco
          </button>
        )}
      </fieldset>

      {/* preço e data */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-price`} className="block text-[14px] font-bold text-slate-800">
            Quanto custou o saco? <span className="font-normal text-slate-500">(opcional)</span>
          </label>
          <input
            id={`${uid}-price`}
            inputMode="decimal"
            autoComplete="off"
            value={price}
            onChange={(e) => { touch(); setPrice(e.target.value); }}
            placeholder="Ex.: 180 ou 189,90"
            aria-invalid={Boolean(errors?.price)}
            aria-describedby={errors?.price ? priceErrId : undefined}
            className={`${INPUT} ${errors?.price ? badRing : okRing}`}
          />
          {errors?.price && <p id={priceErrId} role="alert" className="mt-1 text-[13px] font-semibold text-red-600">{errors.price}</p>}
        </div>
        <div>
          <label htmlFor={`${uid}-start`} className="block text-[14px] font-bold text-slate-800">Abri (ou vou abrir) o saco em</label>
          <DateField
            id={`${uid}-start`}
            value={startDate}
            onChange={(iso) => { touch(); setStartDate(iso); }}
            inputClassName={`${INPUT} mt-1 ${errors?.start ? badRing : okRing}`}
          />
          {errors?.start && <p id={startErrId} role="alert" className="mt-1 text-[13px] font-semibold text-red-600">{errors.start}</p>}
        </div>
      </div>

      <button type="submit" className="w-full min-h-[48px] rounded-xl bg-blue-600 px-4 py-3 text-[15px] font-black text-white transition-colors hover:bg-blue-700 active:scale-[0.99]">
        Calcular
      </button>

      <div aria-live="polite">
        {result && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-[13px] font-semibold text-emerald-800">Previsão com os números que você informou</p>
              <p className="mt-1 text-[34px] font-black leading-none text-emerald-700" data-testid="days">
                {result.days} {result.days === 1 ? 'dia' : 'dias'}
              </p>
              <p className="mt-2 text-[15px] text-slate-800">
                O saco acaba por volta de <strong data-testid="end-date">{formatDateBR(result.endDate)}</strong>
                <span className="text-slate-500"> (cerca de {num1(result.weeks)} semanas, ou {num1(result.months)} meses)</span>.
              </p>
              {result.cost && (
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="cost">
                  {[
                    ['por kg', brl(result.cost.perKg)],
                    ['por dia', brl(result.cost.perDay)],
                    ['por mês (30 dias)', brl(result.cost.per30Days)],
                    ['por ano (365 dias)', brl(result.cost.per365Days)],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-xl bg-white p-2.5 text-center">
                      <b className="block text-[16px] text-slate-900">{v}</b>
                      <span className="text-[11px] text-slate-500">{k}</span>
                    </div>
                  ))}
                </div>
              )}
              {result.perAnimalDailyGrams.length > 1 && (
                <ul className="mt-3 space-y-1 text-[13px] text-slate-700" data-testid="per-animal">
                  {result.perAnimalDailyGrams.map((g, i) => (
                    <li key={i}>
                      <b>{animals[i]?.label?.trim() || `Animal ${i + 1}`}</b>: {Math.round(g)} g por dia ({Math.round((g / result.dailyGramsTotal) * 100)}% do saco)
                      {result.cost ? `, cerca de ${brl((result.cost.perDay * g) / result.dailyGramsTotal)} por dia` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {result.cost && (
                <p className="mt-2 text-[12px] text-slate-600">
                  Cerca de {num1(result.cost.bagsPerYear)} sacos por ano. O preço é o que você informou: não é preço de loja nem preço pago comprovado.
                </p>
              )}
              {result.warnings.map((w) => (
                <p key={w} className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-800">{w}</p>
              ))}
              <p className="mt-3 text-[12px] text-slate-600">
                É uma previsão com o consumo que você digitou, não o consumo real medido. Petiscos, sobras e mudança de porção alteram o resultado.
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(buildShareText(result, shareUrl || 'https://www.petmol.com.br/guias/quanto-tempo-dura-saco-de-racao'))}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => emitToolEvent('share_initiated', { channel: 'whatsapp' })}
                className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border-2 border-blue-600 bg-white px-4 text-[15px] font-black text-blue-700 active:scale-[0.99]"
              >
                Enviar o resultado pelo WhatsApp
              </a>
              <button type="button" onClick={reset} className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-4 text-[15px] font-bold text-slate-700">
                Calcular outro saco
              </button>
            </div>

            <DesktopInstallQr
              title="Quer ser avisado antes de acabar?"
              body="No PETMOL você registra a ração do seu pet e recebe o aviso antes de ela terminar."
            />
            <WebInstallStrip
              placement="calculadora-racao"
              campaign="guias"
              title="Quer ser avisado antes de acabar?"
              body="No PETMOL você registra a ração do seu pet e recebe o aviso antes de ela terminar."
            />
          </div>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-slate-500">
        Ferramenta informativa. Os valores que você digita ficam só no seu aparelho: não são enviados nem guardados. O PETMOL não define quanto o seu pet deve comer; use a tabela da embalagem ou a orientação do veterinário.
      </p>
    </form>
  );
}
