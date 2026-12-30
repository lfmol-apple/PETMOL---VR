'use client';

/**
 * Card da Home: "Já dá pra saber quanto a ração do {pet} dura?" — só para quem cadastrou a ração sem prazo.
 * Não bloqueia nada. "Definir quanto dura" abre direto o "Editar duração"; "Agora não" começa a pausa de 7 dias.
 */
import { useEffect, useState } from 'react';
import { trackV1Metric } from '@/lib/v1Metrics';
import type { FeedingPlanEntry } from '@/lib/types/homeForms';
import {
  daysInUse, readDurationNudge, recordDurationNudge, shouldShowDurationNudge,
} from './foodDurationNudge';

interface Props {
  petId: string;
  petName: string;
  plan: FeedingPlanEntry | null | undefined;
  onDefine: () => void;
}

export function FoodDurationNudgeCard({ petId, petName, plan, onDefine }: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const show = shouldShowDurationNudge({ plan, state: readDurationNudge(petId) });
    setVisible(show);
    if (show) trackV1Metric('food_duration_nudge_shown', { pet_id: petId });
  }, [petId, plan]);

  if (!visible) return null;
  const name = petName || 'seu pet';
  const used = daysInUse(plan?.last_refill_date);

  return (
    <div className="mx-1.5 mb-2 rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm min-[390px]:mx-2.5 sm:mx-4" data-testid="food-duration-nudge">
      <p className="text-[15px] font-extrabold leading-snug text-slate-900">Já dá pra saber quanto a ração de {name} dura?</p>
      <p className="mt-1 text-[13px] leading-snug text-slate-600">
        {used != null ? `Você começou esse pacote há ${used} dias. ` : ''}
        Diga mais ou menos quanto tempo ele dura e o PETMOL avisa antes de acabar.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button"
          onClick={() => {
            trackV1Metric('food_duration_nudge_click', { pet_id: petId });
            recordDurationNudge(petId);
            setVisible(false);
            onDefine();
          }}
          className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-[14px] font-extrabold text-white active:scale-[0.98]">
          Definir quanto dura
        </button>
        <button type="button"
          onClick={() => {
            trackV1Metric('food_duration_nudge_dismiss', { pet_id: petId });
            recordDurationNudge(petId);
            setVisible(false);
          }}
          className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[14px] font-bold text-slate-500 active:bg-slate-50">
          Agora não
        </button>
      </div>
    </div>
  );
}
