/**
 * Targets that adapt to the person week by week: the step goal follows what they actually
 * manage, and the calorie target follows what their weight really does. Pure.
 */
import { addDays, daysBetween } from "../utils/dates";
import { clamp, fmt, round } from "../utils/num";
import { KCAL_PER_KG } from "../plan/nutrition";

export const STEP_MIN = 5000;
export const STEP_MAX = 20000;
export const DEFAULT_STEP_TARGET = 8000;

export interface TargetValue {
  value: number;
  since: string;
  /** Why the value was set. */
  reason: string;
  /** The latest weekly check when nothing changed ("met 6 of 7 days"). */
  note?: string;
}

export interface TargetChange {
  date: string;
  key: "steps" | "kcal";
  from: number | null;
  to: number;
  reason: string;
}

export interface Targets {
  steps?: TargetValue;
  kcal?: TargetValue & { tdee?: number; method?: string };
  history?: TargetChange[];
}

const round500 = (v: number) => Math.round(v / 500) * 500;

function median(values: number[]): number | null {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export interface StepGoalResult {
  value: number;
  reason: string;
  changed: boolean;
}

/**
 * Weekly step goal. Raised by 500 (1 000 when far above) after a week where the goal was
 * met on 5+ days; lowered towards the real level after a week with 2 or fewer. A plan's
 * step target caps the climb unless the person is already well past it.
 */
export function adaptStepGoal(input: {
  current: number | null;
  trackerGoal: number | null;
  planTarget: number | null;
  days: Array<{ date: string; steps: number | null }>;
  today: string;
}): StepGoalResult {
  const start = clamp(round500(input.trackerGoal ?? DEFAULT_STEP_TARGET), STEP_MIN, STEP_MAX);
  const base = input.current ?? start;
  const inRange = (from: number) =>
    input.days.filter((d) => d.date >= addDays(input.today, -from) && d.date < input.today && d.steps != null && d.steps >= 300).map((d) => d.steps!);
  const last7 = inRange(7);
  const last14 = inRange(14);
  if (last7.length < 5) {
    return {
      value: base,
      reason: input.current == null ? `Стартовая цель ${fmt(base)} шагов. Через неделю приложение подстроит её под ваш реальный уровень.` : "Мало данных за неделю: цель не меняется.",
      changed: input.current == null,
    };
  }
  const hits = last7.filter((s) => s >= base).length;
  const med = median(last14)!;

  if (hits >= 5 && med >= base) {
    const capped = input.planTarget != null && base >= input.planTarget && med < base * 1.25;
    if (!capped) {
      const value = Math.min(STEP_MAX, base + (med >= base * 1.25 ? 1000 : 500));
      if (value !== base) {
        return { value, reason: `Цель повышена: вы выполнили её ${hits} из ${last7.length} дней, обычно ${fmt(Math.round(med))} шагов в день.`, changed: true };
      }
    }
    return { value: base, reason: `Цель выполняется ${hits} из ${last7.length} дней — так держать.`, changed: false };
  }
  if (hits <= 2 && med < base * 0.8) {
    const value = Math.max(STEP_MIN, round500(Math.max(med * 1.1, base - 1000)));
    if (value < base) {
      return {
        value,
        reason: `Цель снижена ближе к вашему уровню: обычно ${fmt(Math.round(med))} шагов в день, выполнено ${hits} из ${last7.length} дней. Стабильно выполнять чуть меньшую цель полезнее.`,
        changed: true,
      };
    }
  }
  return { value: base, reason: `Цель выполнена ${hits} из ${last7.length} дней.`, changed: false };
}

/** The goal in force on a date, from the change history (oldest change first). */
export function stepGoalOn(date: string, targets: Targets | null | undefined): number | null {
  if (!targets?.steps) return null;
  const changes = (targets.history ?? []).filter((h) => h.key === "steps").sort((a, b) => (a.date < b.date ? -1 : 1));
  let value: number | null = null;
  for (const c of changes) if (c.date <= date) value = c.to;
  if (value == null && targets.steps.since <= date) value = targets.steps.value;
  return value;
}

/** Least-squares slope of weight over time, kg per week. */
export function weightTrendKgWeek(points: Array<{ date: string; weight_kg: number }>): number | null {
  if (points.length < 4) return null;
  const x0 = points[0].date;
  const xs = points.map((p) => daysBetween(x0, p.date));
  const span = Math.max(...xs) - Math.min(...xs);
  if (span < 10) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = points.reduce((a, p) => a + p.weight_kg, 0) / points.length;
  let num = 0;
  let den = 0;
  points.forEach((p, i) => {
    num += (xs[i] - mx) * (p.weight_kg - my);
    den += (xs[i] - mx) ** 2;
  });
  return den ? round((num / den) * 7, 3) : null;
}

export interface AdaptiveTdee {
  tdee: number;
  observed: number;
  days_logged: number;
  trend_kg_week: number;
}

/**
 * Real energy use from what the person ate and what the scales did over the last three
 * weeks: intake − weight change × 7 700 kcal. Needs 10+ fully logged days and 4+ weigh-ins
 * over 10+ days. Moves the previous estimate by at most 150 kcal a week.
 */
export function adaptiveTdee(input: {
  intake: Array<{ date: string; kcal: number; meals: number }>;
  weights: Array<{ date: string; weight_kg: number }>;
  today: string;
  prior: number | null;
}): AdaptiveTdee | null {
  const from = addDays(input.today, -21);
  const logged = input.intake.filter((d) => d.date >= from && d.date < input.today && d.meals >= 2 && d.kcal >= 1000);
  const weights = input.weights.filter((w) => w.date >= from && w.date < input.today);
  if (logged.length < 10) return null;
  const trend = weightTrendKgWeek(weights);
  if (trend == null) return null;
  const avgIntake = logged.reduce((s, d) => s + d.kcal, 0) / logged.length;
  const observed = Math.round(avgIntake - (trend * KCAL_PER_KG) / 7);
  if (observed < 1200 || observed > 5500) return null;
  const tdee = input.prior ? Math.round((input.prior + clamp(0.35 * (observed - input.prior), -150, 150)) / 10) * 10 : Math.round(observed / 10) * 10;
  return { tdee, observed, days_logged: logged.length, trend_kg_week: trend };
}

/**
 * For weight loss without a food log: nudge calories by 100 when the scales say the pace is
 * well off the target for the last 2–3 weeks.
 */
export function nudgeKcalByTrend(input: {
  kcal: number;
  floor: number;
  rateTarget: number;
  trend: number | null;
  weightKg: number;
}): { kcal: number; reason: string } | null {
  const { kcal, rateTarget, trend } = input;
  if (trend == null || rateTarget >= 0) return null;
  if (trend > rateTarget * 0.5) {
    const next = Math.max(input.floor, kcal - 100);
    if (next < kcal) {
      return { kcal: next, reason: `Вес снижается медленнее плана (${fmtKg(trend)} в неделю при цели ${fmtKg(rateTarget)}): калории −100.` };
    }
    return null;
  }
  if (trend < rateTarget * 1.5 && -trend > input.weightKg * 0.01) {
    return { kcal: kcal + 100, reason: `Вес уходит слишком быстро (${fmtKg(trend)} в неделю): калории +100, чтобы сохранить мышцы.` };
  }
  return null;
}

const fmtKg = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(round(v, 2)).toString().replace(".", ",")} кг`;
