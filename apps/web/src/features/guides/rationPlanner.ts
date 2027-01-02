/**
 * Planejador de ração (piloto de aquisição orgânica) — lógica PURA, sem rede, sem banco, sem armazenamento.
 *
 * O que entrega: quantos dias o saco dura, a data estimada de término e, se o tutor informar o preço, o custo por
 * kg, por dia, por mês (30 dias) e por ano (365 dias).
 *
 * Regras de honestidade (vêm do dono):
 *  - o resultado é PREVISÃO com os números informados, nunca consumo observado;
 *  - o preço é "informado pelo tutor", nunca "preço pago comprovado" nem preço de loja;
 *  - nada aqui determina a necessidade alimentar do animal (nem por raça nem por peso): o consumo vem da
 *    embalagem/veterinário e é digitado pelo tutor.
 *
 * Arredondamento: dias = piso (não prometemos um dia a mais do que a conta dá); dinheiro = centavos, cada valor
 * calculado do número sem arredondar (evita somar erro de centavo).
 */

export type WeightUnit = 'kg' | 'g';

export interface PlannerAnimalInput {
  /** Rótulo opcional ("Thor"); só para exibir na tela. Nunca entra no texto de compartilhamento. */
  label?: string;
  amount: string;
  unit: WeightUnit;
}

export interface PlannerInput {
  bagAmount: string;
  bagUnit: WeightUnit;
  animals: PlannerAnimalInput[];
  /** Vazio = sem custo. */
  price: string;
  /** AAAA-MM-DD: dia em que o saco foi (ou será) aberto. */
  startDate: string;
}

export interface PlannerErrors {
  bag?: string;
  animals: (string | undefined)[];
  price?: string;
  start?: string;
}

export interface PlannerCost {
  price: number;
  perKg: number;
  perDay: number;
  per30Days: number;
  per365Days: number;
  bagsPerYear: number;
}

export interface PlannerResult {
  bagKg: number;
  dailyGramsTotal: number;
  perAnimalDailyGrams: number[];
  /** Dias inteiros (piso). */
  days: number;
  daysExact: number;
  weeks: number;
  months: number;
  /** AAAA-MM-DD: dia em que o saco acaba (início + dias). */
  endDate: string;
  cost?: PlannerCost;
  warnings: string[];
}

export type PlannerOutcome =
  | { ok: true; result: PlannerResult }
  | { ok: false; errors: PlannerErrors };

// ── limites de sanidade (evitam erro de unidade, não definem o que o animal "deve" comer) ──
export const LIMITS = {
  bagKgMin: 0.1,
  bagKgMax: 100,
  perAnimalGramsMin: 5,
  perAnimalGramsMax: 3000,
  perAnimalGramsWarnHigh: 1200,
  perAnimalGramsWarnLow: 20,
  priceMin: 0.5,
  priceMax: 20000,
  pricePerKgWarnLow: 1,
  pricePerKgWarnHigh: 200,
  daysWarnLong: 365,
  daysMax: 1095,
  maxAnimals: 6,
  startPastDays: 365,
  startFutureDays: 60,
} as const;

/**
 * Lê número no formato brasileiro ("7,5", "1.234,56", "R$ 180", "15 kg").
 * `dotIsThousands`: em campos de gramas e dinheiro, "1.500" é mil e quinhentos; em kg, "7.5" é sete e meio.
 */
export function parseLocaleNumber(raw: string, opts: { dotIsThousands: boolean }): number | null {
  let s = (raw ?? '').toString().toLowerCase().replace(/r\$/g, '').replace(/\s+/g, '').replace(/(kg|g)$/, '');
  if (s === '') return null;
  if (!/^[0-9.,]+$/.test(s)) return null;
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  if (commas > 1) return null;
  if (commas === 1) {
    // vírgula é o decimal; pontos só podem ser separador de milhar bem formado
    const [intPart, decPart] = s.split(',');
    if (dots > 0 && !/^\d{1,3}(\.\d{3})+$/.test(intPart)) return null;
    if (decPart === '' || !/^\d+$/.test(decPart)) return null;
    s = `${intPart.replace(/\./g, '')}.${decPart}`;
  } else if (dots > 0) {
    if (dots > 1) {
      if (!/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
      s = s.replace(/\./g, '');
    } else if (opts.dotIsThousands && /^\d{1,3}\.\d{3}$/.test(s)) {
      s = s.replace('.', '');
    } else if (!/^\d+\.\d+$/.test(s)) {
      return null;
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function toGrams(value: number, unit: WeightUnit): number {
  return unit === 'kg' ? value * 1000 : value;
}

// ── datas em UTC (sem fuso: "hoje + 75 dias" não pode mudar por causa do horário de verão/fuso) ──
export function parseISODate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return d;
}
export function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso);
  if (!d) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}
export function diffDaysISO(a: string, b: string): number {
  const da = parseISODate(a);
  const db = parseISODate(b);
  if (!da || !db) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}
export function formatDateBR(iso: string): string {
  const d = parseISODate(iso);
  if (!d) return iso;
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `todayISO` é injetado para o cálculo ser testável; a tela passa a data local do aparelho. */
export function computePlan(input: PlannerInput, todayISO: string): PlannerOutcome {
  const errors: PlannerErrors = { animals: input.animals.map(() => undefined) };
  const warnings: string[] = [];
  let hasError = false;
  const fail = () => { hasError = true; };

  // saco
  let bagKg = 0;
  const bagRaw = parseLocaleNumber(input.bagAmount, { dotIsThousands: input.bagUnit === 'g' });
  if (bagRaw === null) {
    errors.bag = input.bagAmount.trim() === '' ? 'Informe o tamanho do saco.' : 'Não entendi o tamanho do saco. Use números, como 15 ou 7,5.';
    fail();
  } else if (bagRaw <= 0) {
    errors.bag = 'O tamanho do saco precisa ser maior que zero.';
    fail();
  } else {
    bagKg = input.bagUnit === 'kg' ? bagRaw : bagRaw / 1000;
    if (bagKg < LIMITS.bagKgMin) {
      errors.bag = input.bagUnit === 'g'
        ? 'Esse saco tem menos de 100 g. Se quis dizer quilos, troque a unidade para kg.'
        : 'O saco parece pequeno demais. Confira o número.';
      fail();
    } else if (bagKg > LIMITS.bagKgMax) {
      errors.bag = 'O saco parece grande demais (mais de 100 kg). Confira o número e a unidade.';
      fail();
    }
  }

  // animais
  const perAnimal: number[] = [];
  input.animals.forEach((a, i) => {
    const raw = parseLocaleNumber(a.amount, { dotIsThousands: a.unit === 'g' });
    const who = a.label?.trim() ? a.label.trim() : input.animals.length > 1 ? `Animal ${i + 1}` : 'O consumo';
    if (raw === null) {
      errors.animals[i] = a.amount.trim() === '' ? `Informe quanto ${who === 'O consumo' ? 'seu pet' : who} come por dia.` : 'Não entendi esse número. Use algo como 200 (gramas) ou 0,2 (kg).';
      fail();
      return;
    }
    if (raw <= 0) { errors.animals[i] = 'O consumo precisa ser maior que zero.'; fail(); return; }
    const g = toGrams(raw, a.unit);
    if (g < LIMITS.perAnimalGramsMin) {
      errors.animals[i] = a.unit === 'kg'
        ? 'Menos de 5 g por dia. Se quis dizer gramas, troque a unidade para g.'
        : 'Menos de 5 g por dia parece pouco demais. Confira o número.';
      fail();
      return;
    }
    if (g > LIMITS.perAnimalGramsMax) {
      errors.animals[i] = a.unit === 'g'
        ? 'Mais de 3 kg por dia parece demais. Se quis dizer quilos, troque a unidade.'
        : 'Mais de 3 kg por dia parece demais. Confira o número.';
      fail();
      return;
    }
    if (g > LIMITS.perAnimalGramsWarnHigh) warnings.push(`${who}: ${Math.round(g)} g por dia é um consumo alto. Confira o valor na tabela da embalagem.`);
    else if (g < LIMITS.perAnimalGramsWarnLow) warnings.push(`${who}: ${Math.round(g)} g por dia é um consumo baixo. Confira o valor.`);
    perAnimal.push(g);
  });

  // preço (opcional)
  let price: number | null = null;
  if (input.price.trim() !== '') {
    const p = parseLocaleNumber(input.price, { dotIsThousands: true });
    if (p === null) { errors.price = 'Não entendi o preço. Use algo como 180 ou 189,90.'; fail(); }
    else if (p < LIMITS.priceMin) { errors.price = 'O preço parece baixo demais. Confira o número ou deixe em branco.'; fail(); }
    else if (p > LIMITS.priceMax) { errors.price = 'O preço parece alto demais. Confira o número ou deixe em branco.'; fail(); }
    else price = p;
  }

  // início
  const start = parseISODate(input.startDate);
  if (!start) { errors.start = 'Escolha uma data válida.'; fail(); }
  else {
    const off = diffDaysISO(todayISO, input.startDate);
    if (off < -LIMITS.startPastDays) { errors.start = 'Essa data é de mais de 1 ano atrás. Escolha uma data mais recente.'; fail(); }
    else if (off > LIMITS.startFutureDays) { errors.start = 'Essa data está longe demais no futuro.'; fail(); }
  }

  if (hasError) return { ok: false, errors };

  const dailyTotal = perAnimal.reduce((s, g) => s + g, 0);
  const bagGrams = bagKg * 1000;
  const daysExact = bagGrams / dailyTotal;
  if (daysExact < 1) {
    errors.bag = 'O consumo de um dia é maior que o saco inteiro. Confira os números e as unidades.';
    return { ok: false, errors };
  }
  const days = Math.floor(daysExact);
  if (days > LIMITS.daysMax) {
    errors.bag = 'O resultado passa de 3 anos. Confira o tamanho do saco e o consumo.';
    return { ok: false, errors };
  }
  if (days > LIMITS.daysWarnLong) warnings.push('O saco duraria mais de 1 ano. Confira os números e o prazo de validade da embalagem.');

  let cost: PlannerCost | undefined;
  if (price !== null) {
    const perKg = price / bagKg;
    const perDay = perKg * (dailyTotal / 1000);
    const perKgRounded = round2(perKg);
    if (perKgRounded < LIMITS.pricePerKgWarnLow || perKgRounded > LIMITS.pricePerKgWarnHigh) {
      warnings.push('O preço por kg ficou fora do comum. Confira o preço e o tamanho do saco.');
    }
    cost = {
      price: round2(price),
      perKg: perKgRounded,
      perDay: round2(perDay),
      per30Days: round2(perDay * 30),
      per365Days: round2(perDay * 365),
      bagsPerYear: Math.round((365 / daysExact) * 10) / 10,
    };
  }

  return {
    ok: true,
    result: {
      bagKg,
      dailyGramsTotal: dailyTotal,
      perAnimalDailyGrams: perAnimal,
      days,
      daysExact,
      weeks: daysExact / 7,
      months: daysExact / 30.4375,
      endDate: addDaysISO(input.startDate, days),
      cost,
      warnings,
    },
  };
}

/** Texto do WhatsApp: só o resumo numérico e o link. Nunca nome de pet, nunca preço. */
export function buildShareText(result: PlannerResult, pageUrl: string): string {
  const bag = Number.isInteger(result.bagKg) ? String(result.bagKg) : String(result.bagKg).replace('.', ',');
  const daily = Math.round(result.dailyGramsTotal);
  return `Calculei no PETMOL: um saco de ${bag} kg com ${daily} g por dia dura cerca de ${result.days} dias (acaba por volta de ${formatDateBR(result.endDate)}). Calcule o seu: ${pageUrl}`;
}

// ── "Não sei quanto ele come": dois caminhos que partem de algo que o tutor PODE saber ─────────────────────────
// Nenhum deles é recomendação nutricional: o primeiro converte a medida que o tutor já usa (copo/medidor) em gramas;
// o segundo transforma o que o tutor OBSERVOU (quantos dias durou o último saco) em gramas por dia.

export type HelperOutcome = { ok: true; gramsPerDay: number } | { ok: false; error: string };

/** "2 medidas por dia, cada medida pesa 90 g" → 180 g/dia. O peso da medida se descobre pesando uma vez numa balança. */
export function gramsFromMeasure(measuresPerDay: string, gramsPerMeasure: string): HelperOutcome {
  const m = parseLocaleNumber(measuresPerDay, { dotIsThousands: false });
  const g = parseLocaleNumber(gramsPerMeasure, { dotIsThousands: true });
  if (m === null) return { ok: false, error: measuresPerDay.trim() === '' ? 'Informe quantas medidas por dia.' : 'Não entendi as medidas por dia. Use algo como 2 ou 2,5.' };
  if (g === null) return { ok: false, error: gramsPerMeasure.trim() === '' ? 'Informe quanto pesa uma medida cheia.' : 'Não entendi o peso da medida. Use algo como 90.' };
  if (m <= 0 || m > 40) return { ok: false, error: 'As medidas por dia precisam estar entre 0,25 e 40.' };
  if (m < 0.25) return { ok: false, error: 'As medidas por dia precisam estar entre 0,25 e 40.' };
  if (g < 1 || g > 2000) return { ok: false, error: 'O peso de uma medida cheia precisa estar entre 1 g e 2.000 g.' };
  return { ok: true, gramsPerDay: Math.round(m * g) };
}

/** "O último saco de 10 kg durou 40 dias" → 250 g/dia (todos os animais que comiam dele, somados). */
export function gramsFromPreviousBag(prevBagAmount: string, prevUnit: WeightUnit, prevDays: string): HelperOutcome {
  const b = parseLocaleNumber(prevBagAmount, { dotIsThousands: prevUnit === 'g' });
  const d = parseLocaleNumber(prevDays, { dotIsThousands: false });
  if (b === null) return { ok: false, error: prevBagAmount.trim() === '' ? 'Informe o tamanho do último saco.' : 'Não entendi o tamanho do saco. Use algo como 10 ou 7,5.' };
  if (d === null) return { ok: false, error: prevDays.trim() === '' ? 'Informe quantos dias o último saco durou.' : 'Não entendi os dias. Use um número inteiro, como 40.' };
  if (b <= 0) return { ok: false, error: 'O tamanho do saco precisa ser maior que zero.' };
  if (!Number.isInteger(d) || d < 1 || d > LIMITS.daysMax) return { ok: false, error: 'Os dias precisam ser um número inteiro entre 1 e 1095.' };
  const bagKg = prevUnit === 'kg' ? b : b / 1000;
  if (bagKg < LIMITS.bagKgMin || bagKg > LIMITS.bagKgMax) return { ok: false, error: 'Confira o tamanho do saco e a unidade.' };
  return { ok: true, gramsPerDay: Math.round((bagKg * 1000) / d) };
}
