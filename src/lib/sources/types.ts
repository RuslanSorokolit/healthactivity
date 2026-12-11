/**
 * Unified, tracker-agnostic data model. Every adapter (Garmin, Apple Health, manual)
 * converts its own format into these rows; the rest of the app never sees vendor JSON.
 */

export type SourceId = "garmin" | "apple_health" | "health_connect" | "xiaomi" | "manual";

export interface DailyMetricRow {
  date: string;
  source: SourceId;
  steps?: number | null;
  step_goal?: number | null;
  distance_m?: number | null;
  active_kcal?: number | null;
  total_kcal?: number | null;
  intensity_moderate_min?: number | null;
  intensity_vigorous_min?: number | null;
  floors?: number | null;
  resting_hr?: number | null;
  min_hr?: number | null;
  max_hr?: number | null;
  hrv_ms?: number | null;
  hrv_method?: "rmssd" | "sdnn" | null;
  hrv_status?: string | null;
  hrv_weekly_avg?: number | null;
  hrv_baseline_low?: number | null;
  hrv_baseline_high?: number | null;
  stress_avg?: number | null;
  body_battery_high?: number | null;
  body_battery_low?: number | null;
  body_battery_charged?: number | null;
  body_battery_drained?: number | null;
  spo2_avg?: number | null;
  respiration_avg?: number | null;
  extras?: Record<string, unknown>;
}

export interface SleepRow {
  date: string;
  source: SourceId;
  start_at?: string | null;
  end_at?: string | null;
  bedtime_local?: string | null;
  wake_local?: string | null;
  total_min?: number | null;
  deep_min?: number | null;
  light_min?: number | null;
  rem_min?: number | null;
  awake_min?: number | null;
  score?: number | null;
  need_min?: number | null;
  avg_hr?: number | null;
  avg_spo2?: number | null;
  lowest_spo2?: number | null;
  avg_respiration?: number | null;
  avg_stress?: number | null;
  awake_count?: number | null;
  extras?: Record<string, unknown>;
}

export type ActivityType =
  | "run" | "ride" | "walk" | "hike" | "swim" | "strength" | "hiit" | "mobility" | "cardio" | "other";

export interface ActivityRow {
  source: SourceId;
  source_record_id: string;
  type: ActivityType;
  source_type?: string | null;
  name?: string | null;
  start_at?: string | null;
  local_date: string;
  duration_s?: number | null;
  moving_s?: number | null;
  distance_m?: number | null;
  kcal?: number | null;
  avg_hr?: number | null;
  max_hr?: number | null;
  hr_zones_s?: number[] | null;
  training_load?: number | null;
  aerobic_te?: number | null;
  anaerobic_te?: number | null;
  elevation_gain_m?: number | null;
  extras?: Record<string, unknown>;
}

export interface BodyRow {
  source: SourceId;
  source_record_id: string;
  measured_at: string;
  date: string;
  weight_kg?: number | null;
  body_fat_pct?: number | null;
  muscle_mass_kg?: number | null;
  /** Smart-scale analysis (Xiaomi and others); absent for plain weight sources. */
  composition?: BodyComposition | null;
}

/** What a body-composition scale adds to a weighing. Every field is optional. */
export interface BodyComposition {
  bmi?: number | null;
  body_water_pct?: number | null;
  visceral_fat?: number | null;
  bmr_kcal?: number | null;
  bone_mass_kg?: number | null;
  protein_pct?: number | null;
  skeletal_muscle_kg?: number | null;
  metabolic_age?: number | null;
  body_score?: number | null;
  heart_rate?: number | null;
  extras?: Record<string, unknown>;
}

export interface RawRecord {
  kind: string;
  record_key: string;
  record_date?: string | null;
  payload: unknown;
}

export interface SourceBatch {
  daily: DailyMetricRow[];
  sleep: SleepRow[];
  activities: ActivityRow[];
  body: BodyRow[];
  raw: RawRecord[];
  /** Sections that failed without stopping the whole sync. */
  warnings: string[];
  /** Optional extras that could not be read (logged only, the sync still counts as fine). */
  notes?: string[];
  calls: number;
}

export function emptyBatch(): SourceBatch {
  return { daily: [], sleep: [], activities: [], body: [], raw: [], warnings: [], calls: 0 };
}

/** Merges rows of the same date: later non-null values win, extras are merged. */
export function mergeDaily(rows: DailyMetricRow[]): DailyMetricRow[] {
  const byKey = new Map<string, DailyMetricRow>();
  for (const row of rows) {
    const key = `${row.source}|${row.date}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...row, extras: { ...(row.extras ?? {}) } });
      continue;
    }
    for (const [k, v] of Object.entries(row) as Array<[keyof DailyMetricRow, unknown]>) {
      if (k === "extras") continue;
      if (v !== null && v !== undefined) (prev as unknown as Record<string, unknown>)[k] = v;
    }
    prev.extras = { ...(prev.extras ?? {}), ...(row.extras ?? {}) };
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date));
}
