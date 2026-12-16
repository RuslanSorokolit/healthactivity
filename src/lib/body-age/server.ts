import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActivities, loadDays, loadWeights } from "../data/days";
import { loadWaist } from "../body/waist";
import { addDays } from "../utils/dates";
import { changeOver, computeBodyAge, leversFor, missingFor, type BodyAgeInput, type BodyAgeResult, type Lever, type Missing } from "./model";
import { bodyAgeInputOn, bodyAgeSeries, type BodyAgeData, type BodyAgeProfile, type SeriesPoint } from "./window";
import { cacheOf, readBodyAgeCache, type BodyAgeCache } from "./cache";
import { bodyAgeAt } from "../goals/model";
import { round } from "../utils/num";

export { readBodyAgeCache, type BodyAgeCache };

/** How far back the trend goes. */
export const HISTORY_DAYS = 182;

export interface BodyAgeState {
  today: string;
  input: BodyAgeInput;
  result: BodyAgeResult | null;
  missing: Missing[];
  levers: Lever[];
  /** Half a year of doing everything at the realistic pace (the same forecast as «Цели»). */
  achievable: number | null;
  /** Body age in 3, 6 and 12 months at the realistic pace (only when it gets younger). */
  outlook: Array<{ weeks: number; age: number; delta: number }>;
  series: SeriesPoint[];
  /** Change of the gap to the passport age over 4 weeks (negative = getting younger). */
  change28: number | null;
  /** Garmin's own fitness age, the newest within 60 days. */
  garmin: { value: number; date: string } | null;
  /** The smart scale's own «body age» (metabolic age), the newest within 60 days. */
  scale: { value: number; date: string } | null;
  weightGoalKg: number | null;
}

/** Everything the estimate needs, for [today − history − 27 days, today]. */
export async function loadBodyAgeData(
  db: SupabaseClient,
  userId: string,
  profile: BodyAgeProfile,
  today: string,
  historyDays = HISTORY_DAYS,
): Promise<BodyAgeData & { weightGoalKg: number | null; scaleAges: Array<{ date: string; value: number }> }> {
  const from = addDays(today, -(historyDays + 27));
  const [days, activities, weights, waistOnly, drinksRes, goalRes] = await Promise.all([
    loadDays(db, userId, from, today),
    loadActivities(db, userId, from, today),
    loadWeights(db, userId, addDays(from, -180), today),
    // Waist measured on its own («Талия»), without a weight.
    loadWaist(db, userId, addDays(from, -180), today).catch(() => []),
    db.from("alcohol_drinks").select("date, std_drinks").eq("user_id", userId).gte("date", addDays(from, -90)).lte("date", today).order("date"),
    db.from("goals").select("target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
  ]);
  const drinks = (drinksRes.data ?? []).map((d) => ({ date: d.date as string, std_drinks: Number(d.std_drinks) || 0 }));
  return {
    profile,
    days,
    activities,
    weights: [
      ...weights.map((w) => ({ at: w.measured_at, date: w.date, weight_kg: w.weight_kg as number | null, waist_cm: w.waist_cm, body_fat_pct: w.body_fat_pct, visceral_fat: w.visceral_fat ?? null })),
      ...waistOnly.filter((w) => w.weight_kg == null).map((w) => ({ at: w.measured_at, date: w.date, weight_kg: null, waist_cm: w.waist_cm, body_fat_pct: null, visceral_fat: null })),
    ]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map(({ at: _at, ...w }) => w),
    scaleAges: weights.filter((w) => w.metabolic_age != null).map((w) => ({ date: w.date, value: w.metabolic_age! })),
    drinks: drinks.length ? drinks : null,
    weightGoalKg: goalRes.data?.target_value != null ? Number(goalRes.data.target_value) : null,
  };
}

export function bodyAgeState(
  data: BodyAgeData & { weightGoalKg: number | null; scaleAges?: Array<{ date: string; value: number }> },
  today: string,
  historyDays = HISTORY_DAYS,
): BodyAgeState {
  const input = bodyAgeInputOn(data, today);
  const result = computeBodyAge(input);
  const { levers } = result ? leversFor(input, { weightGoalKg: data.weightGoalKg }) : { levers: [] };
  // The same forecast as on «Цели»: everything at the realistic pace, week by week.
  const goalData = { today, input, bodyAge: result, trainingPerWeek: null, waterL: null, weightGoalKg: data.weightGoalKg };
  const outlook = result
    ? [13, 26, 52]
        .map((weeks) => {
          const r = bodyAgeAt(goalData, weeks, "real");
          return r ? { weeks, age: round(r.bodyAge, 1), delta: round(r.delta, 2) } : null;
        })
        .filter((x): x is { weeks: number; age: number; delta: number } => x != null && x.delta < result.delta - 0.3)
    : [];
  const achievable = outlook.find((o) => o.weeks === 26)?.age ?? null;
  const series = bodyAgeSeries(data, addDays(today, -historyDays), today);
  const garminDay = [...data.days].reverse().find((d) => d.fitness_age_garmin != null && d.date >= addDays(today, -60));
  return {
    today,
    input,
    result,
    missing: missingFor(input),
    levers,
    achievable,
    outlook,
    series,
    change28: changeOver(series, 28, today),
    garmin: garminDay ? { value: garminDay.fitness_age_garmin!, date: garminDay.date } : null,
    scale: (() => {
      const last = [...(data.scaleAges ?? [])].reverse().find((x) => x.date <= today && x.date >= addDays(today, -60));
      return last ? { value: last.value, date: last.date } : null;
    })(),
    weightGoalKg: data.weightGoalKg,
  };
}

/** Saves the cache next to the other learned stats (read-modify-write, other keys kept). Needs the admin client. */
export async function saveBodyAgeCache(db: SupabaseClient, userId: string, state: BodyAgeState): Promise<BodyAgeCache | null> {
  const { data: row } = await db.from("learning").select("stats").eq("user_id", userId).maybeSingle();
  const stats = { ...((row?.stats as Record<string, unknown> | null) ?? {}) };
  const prev = readBodyAgeCache(stats);
  const next = cacheOf(state, prev);
  if (!next) {
    if (!prev) return null;
    delete stats.body_age;
  } else {
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) return next;
    stats.body_age = next;
  }
  const { error } = row
    ? await db.from("learning").update({ stats }).eq("user_id", userId)
    : await db.from("learning").insert({ user_id: userId, stats });
  if (error) throw new Error(`learning body_age: ${error.message}`);
  return next;
}

/** Recomputes and caches the body age (after a sync). Never throws. */
export async function refreshBodyAge(db: SupabaseClient, userId: string, profile: BodyAgeProfile, today: string): Promise<string> {
  try {
    const data = await loadBodyAgeData(db, userId, profile, today);
    const state = bodyAgeState(data, today);
    const saved = await saveBodyAgeCache(db, userId, state);
    return saved ? `ok ${saved.age}` : `missing ${state.missing.join(",")}`;
  } catch (err) {
    console.error("[body-age] refresh failed", err);
    return `error ${err instanceof Error ? err.message : String(err)}`;
  }
}
