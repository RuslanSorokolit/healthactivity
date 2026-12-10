import { addDays, daysBetween } from "../utils/dates";
import { round } from "../utils/num";

export interface WeightDay {
  date: string;
  weight_kg: number;
}

/** Least-squares slope of weight over the last `days` days, in kg per week. Needs 4+ points over 7+ days. */
export function weeklyTrend(points: WeightDay[], today: string, days = 28): number | null {
  const from = addDays(today, -days);
  const pts = points.filter((p) => p.date > from && p.date <= today);
  if (pts.length < 4 || daysBetween(pts[0].date, pts.at(-1)!.date) < 7) return null;
  const xs = pts.map((p) => daysBetween(from, p.date));
  const ys = pts.map((p) => p.weight_kg);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  return round((num / den) * 7, 2);
}

/** When the target is reached at the current pace, or null if moving away or too slow (> 2 years). */
export function projectedDate(current: number, target: number, perWeek: number | null, today: string): string | null {
  if (perWeek == null || perWeek === 0) return null;
  const remaining = target - current;
  if (Math.sign(remaining) !== Math.sign(perWeek)) return null;
  const weeks = remaining / perWeek;
  if (weeks > 104) return null;
  return addDays(today, Math.ceil(weeks * 7));
}

/** Smoothed weight (exponential moving average over days), which hides daily water swings. */
export function smoothed(points: WeightDay[], alpha = 0.2): WeightDay[] {
  let prev: number | null = null;
  return points.map((p) => {
    prev = prev == null ? p.weight_kg : prev + alpha * (p.weight_kg - prev);
    return { date: p.date, weight_kg: round(prev, 2) };
  });
}
