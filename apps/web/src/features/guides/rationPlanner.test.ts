import { describe, expect, it } from 'vitest';
import { addDaysISO, buildShareText, computePlan, diffDaysISO, formatDateBR, gramsFromMeasure, gramsFromPreviousBag, parseLocaleNumber, type PlannerInput } from './rationPlanner';

const TODAY = '2027-01-02';
const base = (over: Partial<PlannerInput> = {}): PlannerInput => ({
  bagAmount: '15', bagUnit: 'kg', animals: [{ amount: '200', unit: 'g' }], price: '', startDate: TODAY, ...over,
});
const ok = (i: PlannerInput) => { const o = computePlan(i, TODAY); if (!o.ok) throw new Error(JSON.stringify(o.errors)); return o.result; };
const err = (i: PlannerInput) => { const o = computePlan(i, TODAY); if (o.ok) throw new Error('esperava erro'); return o.errors; };

describe('parseLocaleNumber', () => {
  it('aceita formatos brasileiros', () => {
    expect(parseLocaleNumber('7,5', { dotIsThousands: false })).toBe(7.5);
    expect(parseLocaleNumber('7.5', { dotIsThousands: false })).toBe(7.5);
    expect(parseLocaleNumber('1.234,56', { dotIsThousands: true })).toBe(1234.56);
    expect(parseLocaleNumber('R$ 189,90', { dotIsThousands: true })).toBe(189.9);
    expect(parseLocaleNumber('15 kg', { dotIsThousands: false })).toBe(15);
    expect(parseLocaleNumber('15kg', { dotIsThousands: false })).toBe(15);
    expect(parseLocaleNumber('200g', { dotIsThousands: true })).toBe(200);
  });
  it('"1.500" é mil e quinhentos em gramas/dinheiro e 1,5 em kg', () => {
    expect(parseLocaleNumber('1.500', { dotIsThousands: true })).toBe(1500);
    expect(parseLocaleNumber('1.500', { dotIsThousands: false })).toBe(1.5);
  });
  it('rejeita lixo', () => {
    for (const bad of ['', '  ', 'abc', '1,2,3', '1..5', '-5', '12a', '1,', ',5x', '1.2.3']) {
      expect(parseLocaleNumber(bad, { dotIsThousands: true })).toBeNull();
    }
  });
});

describe('computePlan — duração e data', () => {
  it('saco de 15 kg com 200 g/dia dura 75 dias e acaba em 18/03/2027', () => {
    const r = ok(base());
    expect(r.days).toBe(75);
    expect(r.endDate).toBe('2027-03-18');
    expect(formatDateBR(r.endDate)).toBe('18/03/2027');
  });
  it('arredonda dias para BAIXO (não promete um dia a mais)', () => {
    const r = ok(base({ bagAmount: '10', animals: [{ amount: '300', unit: 'g' }] })); // 33,33
    expect(r.days).toBe(33);
    expect(r.daysExact).toBeCloseTo(33.333, 2);
  });
  it('kg/dia e g/dia dão o mesmo resultado', () => {
    expect(ok(base({ animals: [{ amount: '0,2', unit: 'kg' }] })).days).toBe(75);
  });
  it('saco em gramas', () => {
    expect(ok(base({ bagAmount: '1.000', bagUnit: 'g', animals: [{ amount: '100', unit: 'g' }] })).days).toBe(10);
  });
  it('vários animais somam o consumo', () => {
    const r = ok(base({ animals: [{ amount: '200', unit: 'g', label: 'Thor' }, { amount: '100', unit: 'g' }] }));
    expect(r.dailyGramsTotal).toBe(300);
    expect(r.days).toBe(50);
    expect(r.perAnimalDailyGrams).toEqual([200, 100]);
  });
  it('data de início no passado desloca o término', () => {
    const r = ok(base({ startDate: '2026-12-23' })); // abriu há 10 dias
    expect(r.endDate).toBe('2027-03-08');
  });
  it('virada de mês e ano bissexto', () => {
    expect(addDaysISO('2028-02-28', 2)).toBe('2028-03-01');
    expect(addDaysISO('2027-12-31', 1)).toBe('2028-01-01');
    expect(diffDaysISO('2027-01-02', '2027-03-18')).toBe(75);
  });
  it('semanas e meses aproximados', () => {
    const r = ok(base());
    expect(r.weeks).toBeCloseTo(10.71, 1);
    expect(r.months).toBeCloseTo(2.46, 1);
  });
});

describe('computePlan — custo (preço informado)', () => {
  it('R$ 180 no saco de 15 kg com 200 g/dia', () => {
    const c = ok(base({ price: '180' })).cost!;
    expect(c).toMatchObject({ price: 180, perKg: 12, perDay: 2.4, per30Days: 72, per365Days: 876 });
    expect(c.bagsPerYear).toBe(4.9);
  });
  it('aceita "R$ 189,90" e calcula cada valor do número sem arredondar', () => {
    const c = ok(base({ price: 'R$ 189,90' })).cost!;
    expect(c.perKg).toBe(12.66);
    expect(c.perDay).toBe(2.53);
    expect(c.per30Days).toBe(75.96);
    expect(c.per365Days).toBe(924.18);
  });
  it('sem preço, sem custo', () => {
    expect(ok(base()).cost).toBeUndefined();
  });
  it('preço fora do comum gera aviso, não erro', () => {
    const r = ok(base({ price: '9' })); // R$ 0,60/kg
    expect(r.warnings.join(' ')).toMatch(/preço por kg/i);
  });
});

describe('computePlan — entradas inválidas', () => {
  it('vazios', () => {
    expect(err(base({ bagAmount: '' })).bag).toMatch(/Informe o tamanho/);
    expect(err(base({ animals: [{ amount: '', unit: 'g' }] })).animals[0]).toMatch(/Informe quanto/);
  });
  it('zero, negativo e texto', () => {
    expect(err(base({ bagAmount: '0' })).bag).toMatch(/maior que zero/);
    expect(err(base({ bagAmount: '-3' })).bag).toMatch(/Não entendi/);
    expect(err(base({ animals: [{ amount: 'muito', unit: 'g' }] })).animals[0]).toMatch(/Não entendi/);
  });
  it('erro de unidade típico: 15 gramas no saco e 200 kg por dia', () => {
    expect(err(base({ bagAmount: '15', bagUnit: 'g' })).bag).toMatch(/menos de 100 g/i);
    expect(err(base({ animals: [{ amount: '200', unit: 'kg' }] })).animals[0]).toMatch(/Mais de 3 kg/);
    expect(err(base({ animals: [{ amount: '0,002', unit: 'kg' }] })).animals[0]).toMatch(/Menos de 5 g/);
  });
  it('consumo diário maior que o saco', () => {
    expect(err(base({ bagAmount: '0,5', animals: [{ amount: '800', unit: 'g' }] })).bag).toMatch(/maior que o saco/);
  });
  it('consumo alto vira aviso', () => {
    expect(ok(base({ animals: [{ amount: '1500', unit: 'g' }] })).warnings.join(' ')).toMatch(/consumo alto/);
  });
  it('preço inválido', () => {
    expect(err(base({ price: 'abc' })).price).toMatch(/Não entendi o preço/);
    expect(err(base({ price: '0' })).price).toMatch(/baixo demais/);
    expect(err(base({ price: '999999' })).price).toMatch(/alto demais/);
  });
  it('datas inválidas', () => {
    expect(err(base({ startDate: '' })).start).toMatch(/data válida/);
    expect(err(base({ startDate: '2027-02-31' })).start).toMatch(/data válida/);
    expect(err(base({ startDate: '2025-01-01' })).start).toMatch(/mais de 1 ano/);
    expect(err(base({ startDate: '2028-01-01' })).start).toMatch(/futuro/);
  });
  it('mais de 1 ano é aviso; mais de 3 anos é erro', () => {
    expect(ok(base({ bagAmount: '20', animals: [{ amount: '50', unit: 'g' }] })).warnings.join(' ')).toMatch(/mais de 1 ano/);
    expect(err(base({ bagAmount: '100', animals: [{ amount: '20', unit: 'g' }] })).bag).toMatch(/3 anos/);
  });
  it('um erro em um animal não esconde o de outro', () => {
    const e = err(base({ animals: [{ amount: '', unit: 'g' }, { amount: '200', unit: 'g' }, { amount: 'x', unit: 'g' }] }));
    expect(e.animals[0]).toBeDefined(); expect(e.animals[1]).toBeUndefined(); expect(e.animals[2]).toBeDefined();
  });
});

describe('buildShareText', () => {
  it('leva só o resumo e o link: sem nome de pet e sem preço', () => {
    const r = ok(base({ price: '180', animals: [{ amount: '200', unit: 'g', label: 'Thor' }] }));
    const t = buildShareText(r, 'https://www.petmol.com.br/guias/quanto-tempo-dura-saco-de-racao');
    expect(t).toContain('15 kg');
    expect(t).toContain('75 dias');
    expect(t).toContain('18/03/2027');
    expect(t).not.toMatch(/Thor|180|R\$/);
  });
});

describe('ajudas para quem não sabe os gramas', () => {
  it('medida (copo/medidor) × medidas por dia', () => {
    expect(gramsFromMeasure('2', '90')).toEqual({ ok: true, gramsPerDay: 180 });
    expect(gramsFromMeasure('2,5', '90')).toEqual({ ok: true, gramsPerDay: 225 });
    expect(gramsFromMeasure('1', '1.200')).toEqual({ ok: true, gramsPerDay: 1200 });
  });
  it('medida: erros claros', () => {
    expect(gramsFromMeasure('', '90')).toMatchObject({ ok: false });
    expect(gramsFromMeasure('2', '')).toMatchObject({ ok: false });
    expect(gramsFromMeasure('0', '90')).toMatchObject({ ok: false });
    expect(gramsFromMeasure('2', '5000')).toMatchObject({ ok: false });
    expect(gramsFromMeasure('abc', '90')).toMatchObject({ ok: false });
  });
  it('último saco: 10 kg em 40 dias = 250 g/dia', () => {
    expect(gramsFromPreviousBag('10', 'kg', '40')).toEqual({ ok: true, gramsPerDay: 250 });
    expect(gramsFromPreviousBag('7,5', 'kg', '37')).toEqual({ ok: true, gramsPerDay: 203 });
    expect(gramsFromPreviousBag('1000', 'g', '10')).toEqual({ ok: true, gramsPerDay: 100 });
  });
  it('último saco: erros claros', () => {
    expect(gramsFromPreviousBag('10', 'kg', '')).toMatchObject({ ok: false });
    expect(gramsFromPreviousBag('10', 'kg', '3,5')).toMatchObject({ ok: false });
    expect(gramsFromPreviousBag('10', 'kg', '0')).toMatchObject({ ok: false });
    expect(gramsFromPreviousBag('', 'kg', '40')).toMatchObject({ ok: false });
    expect(gramsFromPreviousBag('500', 'kg', '40')).toMatchObject({ ok: false });
  });
  it('o valor da ajuda alimenta o cálculo principal', () => {
    const h = gramsFromPreviousBag('10', 'kg', '40');
    if (!h.ok) throw new Error('x');
    const r = ok(base({ bagAmount: '15', animals: [{ amount: String(h.gramsPerDay), unit: 'g' }] }));
    expect(r.days).toBe(60);
  });
});
