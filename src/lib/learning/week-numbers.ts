// Last week's numbers against the week before, for the weekly review. Pure: safe to test.

import { PHASES, type CycleToday } from "../cycle/rules";
import { addDays, dateRange } from "../utils/dates";
import { mean, round } from "../utils/num";
import type { LearnDay } from "./patterns";

export interface WeekNumbers {
  days_with_data: number;
  sleep_min: { now: number | null; prev: number | null };
  steps: { now: number | null; prev: number | null };
  workouts: { now: number; prev: number };
  readiness: { now: number | null; prev: number | null };
  hrv: { now: number | null; prev: number | null };
  resting_hr: { now: number | null; prev: number | null };
  /** Standard drinks over the week (null for people who do not log alcohol). */
  alcohol: { now: number; prev: number } | null;
  food_days: number;
}

/** Last week (the 7 days before `week`) against the week before it. Pure. */
export function weekNumbers(
  learnDays: LearnDay[],
  week: string,
  alcohol: Array<{ date: string; std_drinks: number }> | null,
  meals: Array<{ local_date: string; status: string }>,
): WeekNumbers {
  const last = new Set(dateRange(addDays(week, -7), addDays(week, -1)));
  const prev = new Set(dateRange(addDays(week, -14), addDays(week, -8)));
  const pick = (set: Set<string>) => learnDays.filter((d) => set.has(d.date));
  const avg = (rows: LearnDay[], f: (d: LearnDay) => number | null, digits = 0) => {
    const v = rows.map(f).filter((x): x is number => x != null);
    return v.length ? round(mean(v)!, digits) : null;
  };
  const a = pick(last);
  const b = pick(prev);
  const both = (f: (d: LearnDay) => number | null, digits = 0) => ({ now: avg(a, f, digits), prev: avg(b, f, digits) });
  const sumAlcohol = (set: Set<string>) => round((alcohol ?? []).filter((x) => set.has(x.date)).reduce((s, x) => s + x.std_drinks, 0), 1);
  return {
    days_with_data: a.filter((d) => d.steps != null || d.sleep_min != null || d.hrv != null).length,
    sleep_min: both((d) => d.sleep_min),
    steps: both((d) => d.steps),
    workouts: { now: a.filter((d) => d.workout_min >= 10).length, prev: b.filter((d) => d.workout_min >= 10).length },
    readiness: both((d) => d.readiness),
    hrv: both((d) => d.hrv),
    resting_hr: both((d) => d.rhr),
    alcohol: alcohol ? { now: sumAlcohol(last), prev: sumAlcohol(prev) } : null,
    food_days: new Set(meals.filter((m) => m.status === "ready" && last.has(m.local_date)).map((m) => m.local_date)).size,
  };
}

/** What the coming week of the cycle looks like, in one line for the weekly review. */
export function cycleWeekNote(c: CycleToday | null): string | null {
  if (!c) return null;
  const parts = [`сейчас ${PHASES[c.phase].label.toLowerCase()} (день ${c.day})`];
  if (c.days_to_next >= 0 && c.days_to_next <= 9) parts.push(`следующие месячные ожидаются примерно через ${c.days_to_next} дн.`);
  return parts.join(", ");
}
