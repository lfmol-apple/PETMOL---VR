import { describe, expect, it } from 'vitest';
import { buildCanonicalVaccineState } from './vaccineUtils';

// Série do filhote (caso do Chico): a tela só mostra "atrasada" se a ÚLTIMA dose do grupo tem próxima dose no passado.
const dia = (delta: number) => {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
};
const dose = (id: string, aplicada: number, proxima: number, over: Record<string, unknown> = {}) =>
  ({
    id, pet_id: 'p1', vaccine_name: 'Polivalente V8/V10', vaccine_code: 'DOG_POLYVALENT_V8',
    date_administered: dia(aplicada), next_dose_date: dia(proxima), ...over,
  }) as never;

describe('vacina — série do filhote na tela', () => {
  it('sem a 2ª dose a vacina aparece atrasada (o app está certo em avisar)', () => {
    const [g] = buildCanonicalVaccineState([dose('a', -44, -23)]);
    expect(g.status).toBe('overdue');
  });

  it('com a 2ª dose salva, o grupo é UM só, a mais recente manda e deixa de ser atrasada', () => {
    const gs = buildCanonicalVaccineState([dose('a', -44, -23), dose('b', -23, -2 + 23)]);
    expect(gs).toHaveLength(1);
    expect(gs[0].latestRecord.id).toBe('b');
    expect(gs[0].status).not.toBe('overdue');
  });

  it('3 doses, em qualquer ordem de chegada: vale a última e nada fica atrasado', () => {
    const recs = [dose('c', -2, 19), dose('a', -44, -23), dose('b', -23, -2)];
    for (const ordem of [recs, [...recs].reverse(), [recs[1], recs[2], recs[0]]]) {
      const gs = buildCanonicalVaccineState(ordem);
      expect(gs).toHaveLength(1);
      expect(gs[0].latestRecord.id).toBe('c');
      expect(gs[0].status).toBe('upcoming');
    }
  });

  it('dose retroativa (mais antiga, registrada depois) não rebaixa a mais recente', () => {
    const gs = buildCanonicalVaccineState([dose('nova', -2, 19), dose('velha', -44, -23)]);
    expect(gs[0].latestRecord.id).toBe('nova');
    expect(gs[0].status).toBe('upcoming');
  });

  it('vacinas diferentes continuam em grupos separados', () => {
    const gs = buildCanonicalVaccineState([
      dose('a', -2, 19),
      dose('r', -30, 335, { vaccine_name: 'Antirrábica', vaccine_code: 'DOG_RABIES' }),
    ]);
    expect(gs).toHaveLength(2);
  });
});
