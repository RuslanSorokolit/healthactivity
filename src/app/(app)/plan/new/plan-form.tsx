"use client";

import { useActionState, useState, type ReactNode } from "react";
import { createPlan } from "@/app/actions/plan";
import type { FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import {
  COOKING,
  COOKING_LABELS,
  CUISINES,
  CUISINE_LABELS,
  DIETS,
  DIET_LABELS,
  GOAL_LABELS,
  LEVELS,
  LEVEL_LABELS,
  LIKES,
  LIKE_LABELS,
  PLACES,
  PLACE_LABELS,
  PLAN_GOALS,
  WEEKDAYS_RU,
  type PlanGoal,
  type PlanParams,
} from "@/lib/plan/types";

export type PlanDefaults = Partial<PlanParams> & { goal: PlanGoal };

function Section({ step, title, hint, children }: { step: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-wash text-sm font-semibold text-accent-ink">{step}</span>
        <div>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {hint && <p className="text-sm text-ink-2">{hint}</p>}
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 block text-sm text-ink-2">{children}</span>;
}

/** A row of pill-shaped radio or checkbox options. */
function Pills<T extends string | number>({
  name,
  options,
  type,
  defaults,
  onChange,
}: {
  name: string;
  options: Array<{ value: T; label: string }>;
  type: "radio" | "checkbox";
  defaults: T[];
  onChange?: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label key={String(o.value)} className="cursor-pointer">
          <input
            type={type}
            name={name}
            value={String(o.value)}
            defaultChecked={defaults.includes(o.value)}
            onChange={() => onChange?.(o.value)}
            className="peer sr-only"
          />
          <span className="inline-flex min-h-10 items-center rounded-full border border-line bg-surface px-3.5 text-sm transition peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:font-medium peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
            {o.label}
          </span>
        </label>
      ))}
    </div>
  );
}

export function PlanForm({ defaults, today, hasPlan }: { defaults: PlanDefaults; today: string; hasPlan: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(createPlan, {});
  const [goal, setGoal] = useState<PlanGoal>(defaults.goal);
  const weightGoal = goal === "lose_weight" || goal === "gain_muscle";

  return (
    <form action={action} className="space-y-4">
      <Section step={1} title="Цель">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PLAN_GOALS.map((g) => (
            <label key={g} className="cursor-pointer">
              <input type="radio" name="goal" value={g} defaultChecked={g === defaults.goal} onChange={() => setGoal(g)} className="peer sr-only" />
              <span className="flex items-center gap-3 rounded-xl border border-line p-3 transition peer-checked:border-accent peer-checked:bg-accent-wash peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                <span aria-hidden className="text-2xl">
                  {GOAL_LABELS[g].emoji}
                </span>
                <span>
                  <span className="block font-medium">{GOAL_LABELS[g].title}</span>
                  <span className="block text-sm text-ink-2">{GOAL_LABELS[g].hint}</span>
                </span>
              </span>
            </label>
          ))}
        </div>
        {weightGoal && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <Label>Целевой вес, кг</Label>
              <input className="field" name="target_weight_kg" inputMode="decimal" defaultValue={defaults.target_weight_kg ?? ""} placeholder="например, 80" />
            </label>
            <label className="block">
              <Label>К какой дате (необязательно)</Label>
              <input className="field" name="target_date" type="date" min={today} defaultValue={defaults.target_date ?? ""} />
            </label>
            <p className="col-span-2 text-xs text-ink-2">
              {goal === "lose_weight"
                ? "Без даты темп будет безопасным: около 0,5% веса в неделю. Быстрее 1% в неделю приложение не предложит — так уходят мышцы."
                : "Набор мышц — до 0,25–0,5% веса в месяц, остальное будет жиром."}
            </p>
          </div>
        )}
      </Section>

      <Section step={2} title="О вас" hint="Нужно для расчёта калорий и пульсовых зон">
        <div>
          <Label>Пол</Label>
          <Pills
            name="sex"
            type="radio"
            defaults={defaults.sex ? [defaults.sex] : []}
            options={[
              { value: "male", label: "Мужской" },
              { value: "female", label: "Женский" },
            ]}
          />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <Label>Год рождения</Label>
            <input className="field" name="birth_year" inputMode="numeric" defaultValue={defaults.birth_year ?? ""} placeholder="1990" />
          </label>
          <label className="block">
            <Label>Рост, см</Label>
            <input className="field" name="height_cm" inputMode="decimal" defaultValue={defaults.height_cm ?? ""} placeholder="180" />
          </label>
          <label className="block">
            <Label>Вес сейчас, кг</Label>
            <input className="field" name="weight_kg" inputMode="decimal" defaultValue={defaults.weight_kg ?? ""} placeholder="88" />
          </label>
        </div>
      </Section>

      <Section step={3} title="Тренировки">
        <div>
          <Label>Сколько дней в неделю готовы тренироваться</Label>
          <Pills name="days_per_week" type="radio" defaults={[defaults.days_per_week ?? 3]} options={[2, 3, 4, 5, 6].map((n) => ({ value: n, label: String(n) }))} />
        </div>
        <div>
          <Label>Минут на одну тренировку</Label>
          <Pills name="session_min" type="radio" defaults={[defaults.session_min ?? 45]} options={[20, 30, 45, 60, 90].map((n) => ({ value: n, label: `${n}` }))} />
        </div>
        <div>
          <Label>Где будете тренироваться (можно несколько)</Label>
          <Pills name="places" type="checkbox" defaults={defaults.places ?? ["home_none", "outdoor"]} options={PLACES.map((p) => ({ value: p, label: PLACE_LABELS[p] }))} />
        </div>
        <div>
          <Label>Опыт</Label>
          <Pills name="level" type="radio" defaults={[defaults.level ?? "beginner"]} options={LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] }))} />
        </div>
        <div>
          <Label>Что нравится</Label>
          <Pills name="likes" type="checkbox" defaults={defaults.likes ?? ["walk", "strength"]} options={LIKES.map((l) => ({ value: l, label: LIKE_LABELS[l] }))} />
        </div>
        <div>
          <Label>В какие дни удобнее (можно пропустить)</Label>
          <Pills name="preferred_days" type="checkbox" defaults={defaults.preferred_days ?? []} options={WEEKDAYS_RU.map((d, i) => ({ value: i, label: d }))} />
        </div>
        <label className="block">
          <Label>Травмы, боли, ограничения (если есть)</Label>
          <textarea className="field min-h-20" name="limitations" maxLength={500} defaultValue={defaults.limitations ?? ""} placeholder="Например: побаливает колено при приседе, грыжа в пояснице…" />
        </label>
      </Section>

      <Section step={4} title="Питание">
        <div>
          <Label>Сколько раз в день удобно есть</Label>
          <Pills name="meals_per_day" type="radio" defaults={[defaults.meals_per_day ?? 3]} options={[2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))} />
        </div>
        <div>
          <Label>Ограничения (если есть)</Label>
          <Pills name="diets" type="checkbox" defaults={defaults.diets ?? []} options={DIETS.map((d) => ({ value: d, label: DIET_LABELS[d] }))} />
        </div>
        <div>
          <Label>Какая кухня ближе</Label>
          <Pills name="cuisine" type="radio" defaults={[defaults.cuisine ?? "mixed"]} options={CUISINES.map((c) => ({ value: c, label: CUISINE_LABELS[c] }))} />
        </div>
        <div>
          <Label>Как обычно едите</Label>
          <Pills name="cooking" type="radio" defaults={[defaults.cooking ?? "mixed"]} options={COOKING.map((c) => ({ value: c, label: COOKING_LABELS[c] }))} />
        </div>
        <label className="block">
          <Label>Что ещё учесть (необязательно)</Label>
          <textarea className="field min-h-20" name="food_notes" maxLength={500} defaultValue={defaults.food_notes ?? ""} placeholder="Например: не люблю рыбу, обедаю в кафе у офиса, вечером хочется сладкого…" />
        </label>
      </Section>

      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Отправляю Claude…">
        {hasPlan ? "Составить план заново" : "Составить план"}
      </SubmitButton>
      <p className="pb-2 text-center text-xs text-ink-2">
        Claude составит план за 1–3 минуты.{hasPlan ? " Текущий план заменится новым, история выполнения сохранится." : ""}
      </p>
    </form>
  );
}
