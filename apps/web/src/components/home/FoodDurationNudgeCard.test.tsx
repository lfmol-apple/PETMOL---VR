import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FoodDurationNudgeCard } from './FoodDurationNudgeCard';
import { readDurationNudge } from './foodDurationNudge';

vi.mock('@/lib/v1Metrics', () => ({ trackV1Metric: vi.fn() }));

function daysAgoISO(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const plan = (over = {}) => ({ food_brand: 'Golden', last_refill_date: daysAgoISO(8), duration_days: null, estimated_end_date: null, ...over });

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('FoodDurationNudgeCard', () => {
  it('pergunta pelo nome do pet e diz há quantos dias o pacote foi aberto', () => {
    render(<FoodDurationNudgeCard petId="p1" petName="Baby" plan={plan()} onDefine={() => {}} />);
    expect(screen.getByText('Já dá pra saber quanto a ração de Baby dura?')).toBeTruthy();
    expect(screen.getByText(/há 8 dias/)).toBeTruthy();
  });

  it('"Definir quanto dura" abre a edição e conta uma vez', () => {
    const onDefine = vi.fn();
    render(<FoodDurationNudgeCard petId="p1" petName="Baby" plan={plan()} onDefine={onDefine} />);
    fireEvent.click(screen.getByText('Definir quanto dura'));
    expect(onDefine).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('food-duration-nudge')).toBeNull();
    expect(readDurationNudge('p1').count).toBe(1);
  });

  it('"Agora não" some e começa a pausa, sem abrir nada', () => {
    const onDefine = vi.fn();
    render(<FoodDurationNudgeCard petId="p1" petName="Baby" plan={plan()} onDefine={onDefine} />);
    fireEvent.click(screen.getByText('Agora não'));
    expect(onDefine).not.toHaveBeenCalled();
    expect(screen.queryByTestId('food-duration-nudge')).toBeNull();
    expect(readDurationNudge('p1').count).toBe(1);
  });

  it('não aparece quando já tem prazo, ou antes de 5 dias de uso', () => {
    render(<FoodDurationNudgeCard petId="p1" petName="Baby" plan={plan({ duration_days: 30 })} onDefine={() => {}} />);
    expect(screen.queryByTestId('food-duration-nudge')).toBeNull();
    cleanup();
    render(<FoodDurationNudgeCard petId="p1" petName="Baby" plan={plan({ last_refill_date: daysAgoISO(2) })} onDefine={() => {}} />);
    expect(screen.queryByTestId('food-duration-nudge')).toBeNull();
  });
});
