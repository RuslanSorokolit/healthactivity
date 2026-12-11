import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BodyComposition, DailyMetricRow, SourceBatch, SourceId } from "../sources/types";
import { sanitizeBatch } from "../sources/sanity";

const DAILY_COLUMNS = [
  "steps", "step_goal", "distance_m", "active_kcal", "total_kcal", "intensity_moderate_min",
  "intensity_vigorous_min", "floors", "resting_hr", "min_hr", "max_hr", "hrv_ms", "hrv_method",
  "hrv_status", "hrv_weekly_avg", "hrv_baseline_low", "hrv_baseline_high", "stress_avg",
  "body_battery_high", "body_battery_low", "body_battery_charged", "body_battery_drained",
  "spo2_avg", "respiration_avg",
] as const;

/** Columns stored as Postgres int: Garmin sometimes sends fractional values for them. */
const INT_COLUMNS = new Set<string>([
  "steps", "step_goal", "active_kcal", "total_kcal", "intensity_moderate_min", "intensity_vigorous_min", "floors",
  "resting_hr", "min_hr", "max_hr", "stress_avg", "body_battery_high", "body_battery_low", "body_battery_charged",
  "body_battery_drained",
]);

function chunks<T>(rows: T[], size = 300): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

const COMPOSITION_INT = new Set(["bmr_kcal", "metabolic_age", "body_score", "heart_rate"]);

/** Scale analysis as body_measurements columns (whole numbers where the column is int). */
function compositionColumns(c: BodyComposition): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["bmi", "body_water_pct", "visceral_fat", "bmr_kcal", "bone_mass_kg", "protein_pct", "skeletal_muscle_kg", "metabolic_age", "body_score", "heart_rate"] as const) {
    const v = c[key];
    out[key] = typeof v === "number" && Number.isFinite(v) ? (COMPOSITION_INT.has(key) ? Math.round(v) : v) : null;
  }
  out.extras = c.extras ?? {};
  return out;
}

async function check<T extends { error: { message: string } | null }>(p: PromiseLike<T>, what: string): Promise<T> {
  const res = await p;
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res;
}

/** The person's latest stored weight before `beforeDate`, from any source. */
async function lastWeightKg(db: SupabaseClient, userId: string, beforeDate: string): Promise<number | null> {
  const { data } = await db
    .from("body_measurements")
    .select("weight_kg")
    .eq("user_id", userId)
    .lt("date", beforeDate)
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // numeric columns can arrive as strings
  const w = Number(data?.weight_kg);
  return data?.weight_kg != null && Number.isFinite(w) && w > 0 ? w : null;
}

/**
 * Saves one adapter batch. Daily rows are merged with what is already stored, so a
 * section that failed today (e.g. HRV) never wipes yesterday's good value.
 * Every batch first goes through the sanity check (src/lib/sources/sanity.ts); the codes of
 * what it dropped or corrected are returned for the sync log and the settings card.
 */
export async function persistBatch(db: SupabaseClient, userId: string, source: SourceId, input: SourceBatch): Promise<{ warnings: string[] }> {
  const now = new Date().toISOString();
  const firstWeighDay = input.body.map((b) => b.date).sort()[0];
  const checked = sanitizeBatch(input, { lastWeightKg: firstWeighDay ? await lastWeightKg(db, userId, firstWeighDay) : null });
  const batch = checked.batch;
  if (checked.warnings.length) console.warn(`[persist] ${source} ${userId}: ${checked.warnings.join(", ")}`);

  // Raw payloads (deduplicated by record).
  const rawByKey = new Map<string, SourceBatch["raw"][number]>();
  for (const r of batch.raw) rawByKey.set(`${r.kind}|${r.record_key}`, r);
  for (const part of chunks([...rawByKey.values()], 200)) {
    await check(
      db.from("raw_records").upsert(
        part.map((r) => ({
          user_id: userId,
          source,
          kind: r.kind,
          record_key: r.record_key,
          record_date: r.record_date ?? null,
          payload: r.payload as object,
          fetched_at: now,
        })),
        { onConflict: "user_id,source,kind,record_key" },
      ),
      "raw_records",
    );
  }

  // Daily metrics: merge with existing values.
  if (batch.daily.length) {
    const dates = batch.daily.map((d) => d.date);
    const { data: existing } = await check(
      db.from("daily_metrics").select("*").eq("user_id", userId).eq("source", source).in("date", dates),
      "daily_metrics read",
    );
    const byDate = new Map<string, Record<string, unknown>>((existing ?? []).map((r) => [r.date as string, r]));
    const rows = batch.daily.map((d: DailyMetricRow) => {
      const prev = byDate.get(d.date) ?? {};
      const row: Record<string, unknown> = { user_id: userId, date: d.date, source, updated_at: now };
      for (const col of DAILY_COLUMNS) {
        const v = d[col];
        const value = v !== null && v !== undefined ? v : (prev[col] ?? null);
        row[col] = INT_COLUMNS.has(col) && typeof value === "number" ? Math.round(value) : value;
      }
      row.extras = { ...((prev.extras as object) ?? {}), ...(d.extras ?? {}) };
      return row;
    });
    for (const part of chunks(rows)) {
      await check(db.from("daily_metrics").upsert(part, { onConflict: "user_id,date,source" }), "daily_metrics");
    }
  }

  if (batch.sleep.length) {
    const rows = batch.sleep.map((s) => ({
      user_id: userId,
      source,
      date: s.date,
      start_at: s.start_at ?? null,
      end_at: s.end_at ?? null,
      bedtime_local: s.bedtime_local ?? null,
      wake_local: s.wake_local ?? null,
      total_min: s.total_min ?? null,
      deep_min: s.deep_min ?? null,
      light_min: s.light_min ?? null,
      rem_min: s.rem_min ?? null,
      awake_min: s.awake_min ?? null,
      score: s.score ?? null,
      need_min: s.need_min ?? null,
      avg_hr: s.avg_hr ?? null,
      avg_spo2: s.avg_spo2 ?? null,
      lowest_spo2: s.lowest_spo2 ?? null,
      avg_respiration: s.avg_respiration ?? null,
      avg_stress: s.avg_stress ?? null,
      awake_count: s.awake_count ?? null,
      extras: s.extras ?? {},
      updated_at: now,
    }));
    for (const part of chunks(rows)) {
      await check(db.from("sleep_sessions").upsert(part, { onConflict: "user_id,date,source" }), "sleep_sessions");
    }
  }

  if (batch.activities.length) {
    const rows = batch.activities.map((a) => ({
      user_id: userId,
      source,
      source_record_id: a.source_record_id,
      type: a.type,
      source_type: a.source_type ?? null,
      name: a.name ?? null,
      start_at: a.start_at ?? null,
      local_date: a.local_date,
      duration_s: a.duration_s ?? null,
      moving_s: a.moving_s ?? null,
      distance_m: a.distance_m ?? null,
      kcal: a.kcal ?? null,
      avg_hr: a.avg_hr ?? null,
      max_hr: a.max_hr ?? null,
      hr_zones_s: a.hr_zones_s ?? null,
      training_load: a.training_load ?? null,
      aerobic_te: a.aerobic_te ?? null,
      anaerobic_te: a.anaerobic_te ?? null,
      elevation_gain_m: a.elevation_gain_m ?? null,
      extras: a.extras ?? {},
      updated_at: now,
    }));
    for (const part of chunks(rows)) {
      await check(db.from("activities").upsert(part, { onConflict: "user_id,source,source_record_id" }), "activities");
    }
  }

  if (batch.body.length) {
    const rows = batch.body.map((b) => ({
      user_id: userId,
      source,
      source_record_id: b.source_record_id,
      measured_at: b.measured_at,
      date: b.date,
      weight_kg: b.weight_kg ?? null,
      body_fat_pct: b.body_fat_pct ?? null,
      muscle_mass_kg: b.muscle_mass_kg ?? null,
      // Only scale sources send these, so plain weight sources never touch the newer columns.
      ...(b.composition ? compositionColumns(b.composition) : {}),
    }));
    for (const part of chunks(rows)) {
      await check(
        db.from("body_measurements").upsert(part, { onConflict: "user_id,source,source_record_id" }),
        "body_measurements",
      );
    }
  }
  return { warnings: checked.warnings };
}
