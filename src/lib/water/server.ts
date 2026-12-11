import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dateRange } from "../utils/dates";
import { hotClimate, isWaterKind, waterDay, waterForPrompt, waterTarget, type WaterRow, type WaterTarget } from "./rules";

export interface WaterEntry extends WaterRow {
  id: string;
}

const COLS = "id, date, logged_at, kind, volume_ml, caffeine_mg, kcal, sugar_g, source";

function rowsOf(data: Array<Record<string, unknown>> | null): WaterEntry[] {
  return (data ?? [])
    .filter((r) => isWaterKind(r.kind))
    .map((r) => ({
      id: String(r.id),
      date: String(r.date),
      logged_at: String(r.logged_at),
      kind: r.kind as WaterEntry["kind"],
      volume_ml: Number(r.volume_ml),
      caffeine_mg: Number(r.caffeine_mg),
      kcal: Number(r.kcal),
      sugar_g: Number(r.sugar_g),
      source: String(r.source),
    }));
}

/** Weight, workout minutes and last night's alcohol for the target of each date. */
async function targetInputs(db: SupabaseClient, userId: string, dates: string[]) {
  const from = dates[0];
  const to = dates.at(-1)!;
  const [weightRes, actRes, alcRes] = await Promise.all([
    db.from("body_measurements").select("weight_kg").eq("user_id", userId).lte("date", to).not("weight_kg", "is", null).order("date", { ascending: false }).limit(1).maybeSingle(),
    db.from("activities").select("local_date, duration_s").eq("user_id", userId).gte("local_date", from).lte("local_date", to),
    db.from("alcohol_drinks").select("date, std_drinks").eq("user_id", userId).gte("date", addDays(from, -1)).lte("date", addDays(to, -1)),
  ]);
  const minutes = new Map<string, number>();
  for (const a of actRes.data ?? []) minutes.set(a.local_date as string, (minutes.get(a.local_date as string) ?? 0) + Number(a.duration_s ?? 0) / 60);
  const alcohol = new Map<string, number>();
  for (const a of alcRes.data ?? []) alcohol.set(a.date as string, (alcohol.get(a.date as string) ?? 0) + Number(a.std_drinks));
  return {
    weightKg: weightRes.data?.weight_kg != null ? Number(weightRes.data.weight_kg) : null,
    workoutMin: (d: string) => minutes.get(d) ?? 0,
    alcoholBefore: (d: string) => alcohol.get(addDays(d, -1)) ?? 0,
  };
}

/** One day for the pages: what was drunk and the day's target. */
export async function loadWaterView(
  db: SupabaseClient,
  userId: string,
  profile: { sex?: string | null; timezone: string },
  date: string,
): Promise<{ entries: WaterEntry[]; day: ReturnType<typeof waterDay>; target: WaterTarget; hot: boolean }> {
  const [res, inputs] = await Promise.all([
    db.from("water_log").select(COLS).eq("user_id", userId).eq("date", date).order("logged_at"),
    targetInputs(db, userId, [date]),
  ]);
  const entries = rowsOf(res.data);
  const hot = hotClimate(profile.timezone);
  const target = waterTarget({ sex: profile.sex, weightKg: inputs.weightKg, hot, workoutMin: inputs.workoutMin(date), alcoholLastNight: inputs.alcoholBefore(date) });
  return { entries, day: waterDay(entries, date, profile.timezone), target, hot };
}

/** The «water» block of the morning advice. */
export async function waterSnapshot(db: SupabaseClient, userId: string, profile: { sex?: string | null; timezone: string }, today: string) {
  const yesterday = addDays(today, -1);
  const [res, inputs] = await Promise.all([
    db.from("water_log").select(COLS).eq("user_id", userId).gte("date", addDays(today, -13)).lte("date", today),
    targetInputs(db, userId, [yesterday, today]),
  ]);
  const rows = rowsOf(res.data);
  const hot = hotClimate(profile.timezone);
  const t = (d: string) => waterTarget({ sex: profile.sex, weightKg: inputs.weightKg, hot, workoutMin: inputs.workoutMin(d), alcoholLastNight: inputs.alcoholBefore(d) });
  return waterForPrompt({
    rows,
    today,
    yesterday,
    timeZone: profile.timezone,
    target: t(today),
    yesterdayTarget: t(yesterday).ml,
    hot,
    dates7: dateRange(addDays(today, -7), yesterday),
  });
}

/**
 * Writes water that came from a phone: iPhone sends a daily total (one row per day,
 * key 'day:<date>'), Android one row per record. Rows the person logged by hand are separate
 * and never touched. Returns the number of rows written.
 */
export async function importWater(
  db: SupabaseClient,
  userId: string,
  rows: Array<{ date: string; volume_ml: number; ext_key: string; logged_at?: string }>,
  source: "apple" | "health_connect",
): Promise<number> {
  const clean = rows.filter((r) => r.volume_ml >= 1 && r.volume_ml <= 10000 && r.ext_key);
  if (!clean.length) return 0;
  const { error } = await db.from("water_log").upsert(
    clean.map((r) => ({
      user_id: userId,
      date: r.date,
      logged_at: r.logged_at ?? `${r.date}T12:00:00Z`,
      kind: "water",
      volume_ml: Math.round(r.volume_ml),
      source,
      ext_key: r.ext_key,
    })),
    { onConflict: "user_id,source,ext_key" },
  );
  if (error) throw new Error(`water_log: ${error.message}`);
  return clean.length;
}
