/**
 * The body-age cache kept in learning.stats.body_age: the Today card, awards and the advice
 * read it, so they do not load half a year of data. Pure.
 */
import { round } from "../utils/num";
import type { BodyAgeInput, BodyAgeResult, FactorKey, Lever, Missing } from "./model";
import type { SeriesPoint } from "./window";

/** What cacheOf needs from the full state. */
export interface BodyAgeStateLike {
  today: string;
  input: BodyAgeInput;
  result: BodyAgeResult | null;
  missing: Missing[];
  levers: Lever[];
  achievable: number | null;
  series: SeriesPoint[];
  change28: number | null;
}

export interface BodyAgeCache {
  v: 1;
  computed_on: string;
  age: number;
  chronological: number;
  delta: number;
  uncertainty: number;
  preliminary: boolean;
  change28: number | null;
  achievable: number | null;
  factors: Array<{ key: FactorKey; years: number; value: number | null }>;
  missing_factors: FactorKey[];
  levers: Lever[];
  vo2: { value: number; source: string; fitness_age: number };
  /** Gap to the passport age every 7 days, oldest first (d = date, p = preliminary). */
  weekly: Array<{ d: string; delta: number; p: boolean }>;
  /** The first estimate that was not preliminary: «younger since the start» counts from it. */
  baseline: { date: string; delta: number } | null;
}

export function readBodyAgeCache(stats: unknown): BodyAgeCache | null {
  const c = stats && typeof stats === "object" ? (stats as Record<string, unknown>).body_age : null;
  if (!c || typeof c !== "object" || (c as { v?: unknown }).v !== 1) return null;
  return c as BodyAgeCache;
}

export function cacheOf(state: BodyAgeStateLike, prev: BodyAgeCache | null): BodyAgeCache | null {
  const r = state.result;
  if (!r) return null;
  const weekly: BodyAgeCache["weekly"] = [];
  for (let i = state.series.length - 1; i >= 0; i -= 7) {
    const p = state.series[i];
    weekly.unshift({ d: p.date, delta: round(p.delta, 2), p: p.preliminary });
  }
  const firstSolid = state.series.find((p) => !p.preliminary);
  let baseline = prev?.baseline ?? null;
  if (firstSolid && (!baseline || firstSolid.date < baseline.date)) baseline = { date: firstSolid.date, delta: round(firstSolid.delta, 2) };
  return {
    v: 1,
    computed_on: state.today,
    age: r.bodyAge,
    chronological: r.chronological,
    delta: r.delta,
    uncertainty: r.uncertainty,
    preliminary: r.preliminary,
    change28: state.change28,
    achievable: state.achievable,
    factors: r.factors.map((f) => ({ key: f.key, years: f.years, value: f.value })),
    missing_factors: r.missingFactors,
    levers: state.levers,
    vo2: { value: r.vo2.value, source: r.vo2.source, fitness_age: r.vo2.fitnessAge },
    weekly,
    baseline,
  };
}


/** The compact block Claude gets in the daily advice and the weekly review (null without an estimate). */
export function bodyAgeForPrompt(c: BodyAgeCache | null) {
  if (!c) return null;
  return {
    body_age_years: round(c.age, 1),
    passport_age_years: round(c.chronological, 1),
    gap_years: round(c.delta, 1),
    preliminary: c.preliminary,
    change_4_weeks_years: c.change28,
    factors_years: Object.fromEntries(c.factors.filter((f) => !c.missing_factors.includes(f.key)).map((f) => [f.key, f.years])),
    vo2max: c.vo2.value,
    vo2max_measured: c.vo2.source !== "estimate",
    top_levers: c.levers.slice(0, 3).map((l) => ({ lever: l.key, gain_years: l.gain, from: l.from, to: l.to })),
    achievable_years: c.achievable,
  };
}
