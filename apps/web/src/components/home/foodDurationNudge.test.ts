import { beforeEach, describe, expect, it } from 'vitest';
import {
  daysInUse, planHasFoodButNoDuration, readDurationNudge, recordDurationNudge, shouldShowDurationNudge,
} from './foodDurationNudge';

const NOW = new Date(2027, 0, 10, 12, 0, 0).getTime(); // 10/01/2027
const DAY = 86400000;
const noDuration = { food_brand: 'Golden', last_refill_date: '2027-01-02', duration_days: null, estimated_end_date: null };

beforeEach(() => { window.localStorage.clear(); });

describe('daysInUse', () => {
  it('conta dias de calendário desde o início do pacote', () => {
    expect(daysInUse('2027-01-02', NOW)).toBe(8);
    expect(daysInUse('2027-01-10', NOW)).toBe(0);
  });
  it('sem data válida devolve null', () => {
    expect(daysInUse(null, NOW)).toBeNull();
    expect(daysInUse('abc', NOW)).toBeNull();
  });
});

describe('planHasFoodButNoDuration', () => {
  it('ração cadastrada sem duração nem fim previsto', () => {
    expect(planHasFoodButNoDuration(noDuration)).toBe(true);
  });
  it('com duração, ou com data de fim, não é "sem prazo"', () => {
    expect(planHasFoodButNoDuration({ ...noDuration, duration_days: 30 })).toBe(false);
    expect(planHasFoodButNoDuration({ ...noDuration, estimated_end_date: '2027-02-01' })).toBe(false);
  });
  it('sem produto (plano vazio) não conta', () => {
    expect(planHasFoodButNoDuration({ food_brand: '', last_refill_date: '2027-01-02' })).toBe(false);
    expect(planHasFoodButNoDuration(null)).toBe(false);
  });
  it('produto só dentro dos itens também conta', () => {
    expect(planHasFoodButNoDuration({ items: [{ food_brand: 'Premier' }], last_refill_date: '2027-01-02' })).toBe(true);
  });
});

describe('shouldShowDurationNudge', () => {
  const none = { count: 0, lastAt: null };
  it('mostra depois de 5 dias de uso', () => {
    expect(shouldShowDurationNudge({ plan: noDuration, state: none, now: NOW })).toBe(true);
  });
  it('não mostra antes de 5 dias de uso', () => {
    expect(shouldShowDurationNudge({ plan: { ...noDuration, last_refill_date: '2027-01-07' }, state: none, now: NOW })).toBe(false);
    expect(shouldShowDurationNudge({ plan: { ...noDuration, last_refill_date: '2027-01-05' }, state: none, now: NOW })).toBe(true);
  });
  it('não mostra sem data de início', () => {
    expect(shouldShowDurationNudge({ plan: { ...noDuration, last_refill_date: null }, state: none, now: NOW })).toBe(false);
  });
  it('não mostra se o prazo já foi definido', () => {
    expect(shouldShowDurationNudge({ plan: { ...noDuration, duration_days: 45 }, state: none, now: NOW })).toBe(false);
  });
  it('respeita a pausa de 7 dias e o máximo de 3 vezes', () => {
    expect(shouldShowDurationNudge({ plan: noDuration, state: { count: 1, lastAt: NOW - 3 * DAY }, now: NOW })).toBe(false);
    expect(shouldShowDurationNudge({ plan: noDuration, state: { count: 1, lastAt: NOW - 7 * DAY }, now: NOW })).toBe(true);
    expect(shouldShowDurationNudge({ plan: noDuration, state: { count: 3, lastAt: NOW - 30 * DAY }, now: NOW })).toBe(false);
  });
});

describe('estado salvo', () => {
  it('registra e lê por pet', () => {
    expect(readDurationNudge('a')).toEqual({ count: 0, lastAt: null });
    recordDurationNudge('a', 123);
    recordDurationNudge('a', 456);
    expect(readDurationNudge('a')).toEqual({ count: 2, lastAt: 456 });
    expect(readDurationNudge('b')).toEqual({ count: 0, lastAt: null });
  });
});
