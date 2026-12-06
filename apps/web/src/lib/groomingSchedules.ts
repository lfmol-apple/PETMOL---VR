import type { GroomingRecord } from '@/lib/types/home';

/**
 * Rotinas de banho/tosa do pet, uma POR TIPO (banho, tosa, banho e tosa), cada uma com o seu intervalo.
 * Ex.: banho a cada 10 dias e banho e tosa a cada 30 — as duas valem ao mesmo tempo.
 *
 * Cada rotina é o registro mais recente daquele tipo que tem uma próxima data, COMO O TUTOR DEFINIU. Só leitura: nada é
 * recalculado nem remarcado; uma rotina nunca apaga a outra.
 */
function day(s: string | null | undefined): string {
  return (s || '').slice(0, 10);
}

export function groomingSchedules(records: GroomingRecord[]): GroomingRecord[] {
  const latestByType = new Map<string, GroomingRecord>();
  for (const r of records) {
    if (!r.next_recommended_date) continue;
    const cur = latestByType.get(r.type);
    if (!cur || day(r.date) > day(cur.date)) latestByType.set(r.type, r);
  }
  // A mais urgente (data mais próxima, vencida ou não) primeiro.
  return [...latestByType.values()].sort((a, b) =>
    day(a.next_recommended_date).localeCompare(day(b.next_recommended_date)),
  );
}
