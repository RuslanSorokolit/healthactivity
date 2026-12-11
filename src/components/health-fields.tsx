import { DIETS, DIET_LABELS } from "@/lib/plan/types";
import { HEALTH_FIELDS, HEALTH_LABELS, HEALTH_TEXT_MAX, type HealthNotes } from "@/lib/profile/about";

/**
 * The «Здоровье и особенности» fields, shared by the questionnaire and Settings. Plain inputs
 * (no state), so they work inside any form, including a hidden questionnaire step.
 */
export function HealthFields({ health }: { health: HealthNotes }) {
  return (
    <>
      {HEALTH_FIELDS.map((f) => (
        <label key={f} className="block">
          <span className="mb-1 block text-sm text-ink-2">{HEALTH_LABELS[f].label}</span>
          <textarea className="field min-h-16" name={f} maxLength={HEALTH_TEXT_MAX} defaultValue={health[f]} placeholder={HEALTH_LABELS[f].placeholder} />
        </label>
      ))}
      <div>
        <span className="mb-1.5 block text-sm text-ink-2">Ограничения в питании</span>
        <div className="flex flex-wrap gap-2">
          {DIETS.map((d) => (
            <label key={d} className="cursor-pointer">
              <input type="checkbox" name="diets" value={d} defaultChecked={health.diets.includes(d)} className="peer sr-only" />
              <span className="inline-flex min-h-10 items-center rounded-full border border-line bg-surface-2 px-3.5 text-sm transition peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                {DIET_LABELS[d]}
              </span>
            </label>
          ))}
        </div>
      </div>
      <p className="text-xs text-ink-3">Видно только вам. Приложение не ставит диагнозов: эти данные нужны, чтобы советы, план и подсказки к еде были безопасными именно для вас.</p>
    </>
  );
}
