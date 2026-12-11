"use client";

import clsx from "clsx";
import { useState } from "react";
import { GOAL_LABELS, PLAN_GOALS, type PlanGoal } from "@/lib/plan/types";
import { MAX_GOALS, goalsConflict, isRecomposition, toggleGoal } from "@/lib/profile/about";

/**
 * Up to 3 goals as checkboxes named "goals" (read with formData.getAll). «Держать форму»
 * can't go with «Сбросить вес» or «Набрать мышцы»: picking one drops the other.
 */
export function GoalPicker({
  initial,
  variant = "cards",
  onChange,
}: {
  initial: PlanGoal[];
  variant?: "cards" | "pills";
  onChange?: (goals: PlanGoal[]) => void;
}) {
  const [goals, setGoals] = useState<PlanGoal[]>(initial);
  const full = goals.length >= MAX_GOALS;
  const tap = (g: PlanGoal) => {
    const next = toggleGoal(goals, g);
    setGoals(next);
    onChange?.(next);
  };

  return (
    <div className="space-y-2">
      <div className={variant === "cards" ? "grid grid-cols-1 gap-2 sm:grid-cols-2" : "flex flex-wrap gap-2"}>
        {PLAN_GOALS.map((g) => {
          const on = goals.includes(g);
          // Past the limit only a goal that replaces a conflicting one can still be picked.
          const blocked = !on && full && !goals.some((x) => goalsConflict(x, g));
          return (
            <label key={g} className={clsx("cursor-pointer", blocked && "opacity-45")}>
              <input type="checkbox" name="goals" value={g} checked={on} onChange={() => tap(g)} className="peer sr-only" />
              {variant === "cards" ? (
                <span className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-surface-2 p-3 transition peer-checked:border-accent peer-checked:bg-accent-wash peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  <span aria-hidden className="text-2xl">
                    {GOAL_LABELS[g].emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{GOAL_LABELS[g].title}</span>
                    <span className="block text-sm text-ink-2">{GOAL_LABELS[g].hint}</span>
                  </span>
                  {on && (
                    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-on-accent">
                      ✓
                    </span>
                  )}
                </span>
              ) : (
                <span className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3.5 text-sm transition peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  <span aria-hidden>{GOAL_LABELS[g].emoji}</span>
                  {GOAL_LABELS[g].title}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {isRecomposition(goals) && (
        <p className="text-xs text-ink-2">Вместе это «рекомпозиция»: небольшой дефицит калорий, много белка и силовые 2–4 раза в неделю. Жир уходит, мышцы растут, вес меняется медленно.</p>
      )}
      <p className="text-xs text-ink-3">
        {full
          ? `Выбрано ${MAX_GOALS} цели — это максимум. Чтобы выбрать другую, снимите одну из отмеченных.`
          : `Можно выбрать до ${MAX_GOALS} целей. «Держать форму» не сочетается со сбросом и набором веса.`}
      </p>
    </div>
  );
}
