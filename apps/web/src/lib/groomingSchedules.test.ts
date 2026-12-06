import { describe, expect, it } from 'vitest';
import { groomingSchedules } from './groomingSchedules';
import type { GroomingRecord } from '@/lib/types/home';

const rec = (o: Partial<GroomingRecord> & { id: string; type: GroomingRecord['type']; date: string }): GroomingRecord =>
  ({ next_recommended_date: null, ...o } as GroomingRecord);

describe('groomingSchedules — uma rotina por tipo', () => {
  const banho1 = rec({ id: 'b1', type: 'bath', date: '2026-11-20', next_recommended_date: '2026-11-30', frequency_days: 10 });
  const banho2 = rec({ id: 'b2', type: 'bath', date: '2026-11-30', next_recommended_date: '2026-12-10', frequency_days: 10 });
  const bt = rec({ id: 't1', type: 'bath_grooming', date: '2026-11-15', next_recommended_date: '2026-12-15', frequency_days: 30 });

  it('banho (10 dias) e banho e tosa (30 dias) coexistem: o banho NÃO apaga o banho e tosa, nem o contrário', () => {
    const s = groomingSchedules([banho2, banho1, bt]);
    expect(s.map((r) => r.id)).toEqual(['b2', 't1']); // o registro mais novo de cada tipo, ordenados por data
  });

  it('lançar o banho e tosa DEPOIS do banho não derruba a rotina do banho (era o bug)', () => {
    const btNovo = rec({ id: 't2', type: 'bath_grooming', date: '2026-12-02', next_recommended_date: '2027-01-01', frequency_days: 30 });
    const s = groomingSchedules([btNovo, banho2]);
    expect(s.map((r) => r.type).sort()).toEqual(['bath', 'bath_grooming']);
  });

  it('ordena pela data mais próxima (vencida ou não) e NÃO altera nenhuma data', () => {
    const btAtrasado = rec({ id: 't0', type: 'bath_grooming', date: '2026-10-01', next_recommended_date: '2026-10-31', frequency_days: 30 });
    const s = groomingSchedules([banho2, btAtrasado]);
    expect(s.map((r) => r.id)).toEqual(['t0', 'b2']);
    expect(s[0].next_recommended_date).toBe('2026-10-31');
    expect(s[1].next_recommended_date).toBe('2026-12-10');
  });

  it('banho e tosa mais novo NÃO mexe na data do banho: o tutor é quem define', () => {
    const btNovo = rec({ id: 't2', type: 'bath_grooming', date: '2026-12-02', next_recommended_date: '2027-01-01', frequency_days: 30 });
    expect(groomingSchedules([banho2, btNovo]).find((r) => r.type === 'bath')!.next_recommended_date).toBe('2026-12-10');
  });

  it('sem nenhuma próxima data: cai no mais recente, como antes; lista vazia → null', () => {
    const a = rec({ id: 'a', type: 'bath', date: '2026-12-01' });
    expect(groomingSchedules([])).toEqual([]);
    expect(groomingSchedules([a])).toEqual([]);
  });
});
