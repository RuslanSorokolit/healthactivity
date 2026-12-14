/**
 * Reads the unified health data for a date range and merges trackers into one record
 * per day (Garmin first, then Apple Health, then manual entries). Works with both the
 * signed-in user's client (RLS) and the server's admin client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoadActivity } from "../metrics/load";
import type { ReadinessDay } from "../metrics/readiness";

const RANK: Record<string, number> = { garmin: 1, apple_health: 2, health_connect: 2, manual: 3 };
const rank = (s: string) => RANK[s] ?? 9;

export interface SleepRecord {
  source: string;
  start_at: string | null;
  end_at: string | null;
  bedtime_local: string | null;
  wake_local: string | null;
  total_min: number | null;
  deep_min: number | null;
  light_min: number | null;
  rem_min: number | null;
  awake_min: number | null;
  score: number | null;
  need_min: number | null;
  avg_hr: number | null;
  avg_spo2: number | null;
  lowest_spo2: number | null;
  avg_respiration: number | null;
  avg_stress: number | null;
  awake_count: number | null;
}

export interface DayRecord {
  date: string;
  steps: number | null;
  step_goal: number | null;
  distance_m: number | null;
  active_kcal: number | null;
  total_kcal: number | null;
  intensity_moderate_min: number | null;
  intensity_vigorous_min: number | null;
  floors: number | null;
  resting_hr: number | null;
  /** Apple works the day's resting heart rate out again as the day goes on: true while it is only from the night. */
  resting_hr_partial: boolean;
  min_hr: number | null;
  max_hr: number | null;
  hrv_ms: number | null;
  /** HRV from daytime readings only (Apple, the watch was off at night): not comparable with night values. */
  hrv_daytime: boolean;
  hrv_status: string | null;
  hrv_weekly_avg: number | null;
  hrv_baseline_low: number | null;
  hrv_baseline_high: number | null;
  stress_avg: number | null;
  body_battery_high: number | null;
  body_battery_low: number | null;
  body_battery_charged: number | null;
  body_battery_drained: number | null;
  body_battery_wake: number | null;
  /** Latest Body Battery the tracker has uploaded for the day, and up to when it has uploaded. */
  body_battery_now: number | null;
  /** When Garmin worked out that Body Battery value (it lags the upload by a few minutes). */
  body_battery_now_at: string | null;
  data_until: string | null;
  /** When the phone last uploaded the watch's data to Garmin. */
  upload_at: string | null;
  spo2_avg: number | null;
  respiration_avg: number | null;
  /** VO2max measured by the watch that day (ml/kg/min), and which tracker it came from. */
  vo2max: number | null;
  vo2max_source: string | null;
  /** Garmin's own «fitness age», when Garmin computed it for that day. */
  fitness_age_garmin: number | null;
  sleep: SleepRecord | null;
}

const DAY_FIELDS = [
  "steps", "step_goal", "distance_m", "active_kcal", "total_kcal", "intensity_moderate_min",
  "intensity_vigorous_min", "floors", "resting_hr", "min_hr", "max_hr", "hrv_ms", "hrv_status",
  "hrv_weekly_avg", "hrv_baseline_low", "hrv_baseline_high", "stress_avg", "body_battery_high",
  "body_battery_low", "body_battery_charged", "body_battery_drained", "spo2_avg", "respiration_avg",
] as const;

const SLEEP_FIELDS = [
  "start_at", "end_at", "bedtime_local", "wake_local", "total_min", "deep_min", "light_min", "rem_min",
  "awake_min", "score", "need_min", "avg_hr", "avg_spo2", "lowest_spo2", "avg_respiration", "avg_stress",
  "awake_count",
] as const;

type Row = Record<string, unknown>;

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function emptyDay(date: string): DayRecord {
  const d = { date, sleep: null, resting_hr_partial: false, hrv_daytime: false, hrv_status: null, body_battery_wake: null, body_battery_now: null, body_battery_now_at: null, data_until: null, upload_at: null, vo2max: null, vo2max_source: null, fitness_age_garmin: null } as Record<string, unknown>;
  for (const f of DAY_FIELDS) if (!(f in d)) d[f] = null;
  return d as unknown as DayRecord;
}

/** Pure merge, exported for tests. */
export function mergeDays(dailyRows: Row[], sleepRows: Row[]): DayRecord[] {
  const byDate = new Map<string, DayRecord>();
  const get = (date: string) => {
    let d = byDate.get(date);
    if (!d) {
      d = emptyDay(date);
      byDate.set(date, d);
    }
    return d;
  };

  const sortedDaily = [...dailyRows].sort((a, b) => rank(String(a.source)) - rank(String(b.source)));
  for (const r of sortedDaily) {
    const d = get(String(r.date)) as unknown as Record<string, unknown>;
    const had = { rhr: d.resting_hr != null, hrv: d.hrv_ms != null };
    for (const f of DAY_FIELDS) {
      if (d[f] != null) continue;
      d[f] = f === "hrv_status" ? ((r[f] as string | null) ?? null) : toNum(r[f]);
    }
    const extras = (r.extras ?? {}) as Row;
    // Flags describe the value of the source that gave it.
    if (!had.rhr && d.resting_hr != null) d.resting_hr_partial = extras.rhr_partial === true;
    if (!had.hrv && d.hrv_ms != null) d.hrv_daytime = extras.hrv_window === "day";
    if (d.body_battery_wake == null) d.body_battery_wake = toNum(extras.body_battery_at_wake) ?? null;
    if (d.body_battery_now == null) {
      d.body_battery_now = toNum(extras.body_battery_latest);
      if (d.body_battery_now != null && typeof extras.body_battery_latest_at === "string") d.body_battery_now_at = extras.body_battery_latest_at;
    }
    if (d.data_until == null && typeof extras.data_until === "string") d.data_until = extras.data_until;
    if (d.upload_at == null && typeof extras.garmin_upload_at === "string") d.upload_at = extras.garmin_upload_at;
    const vo2 = toNum(extras.vo2max);
    if (d.vo2max == null && vo2 != null && vo2 >= 10 && vo2 <= 95) {
      d.vo2max = vo2;
      d.vo2max_source = String(r.source);
    }
    if (d.fitness_age_garmin == null) d.fitness_age_garmin = toNum(extras.garmin_fitness_age);
  }

  const sortedSleep = [...sleepRows].sort((a, b) => rank(String(a.source)) - rank(String(b.source)));
  for (const r of sortedSleep) {
    const d = get(String(r.date));
    if (d.sleep) continue;
    const s: Row = { source: r.source };
    for (const f of SLEEP_FIELDS) {
      s[f] = f === "start_at" || f === "end_at" || f === "bedtime_local" || f === "wake_local" ? (r[f] ?? null) : toNum(r[f]);
    }
    if (typeof s.bedtime_local === "string") s.bedtime_local = s.bedtime_local.slice(0, 5);
    if (typeof s.wake_local === "string") s.wake_local = s.wake_local.slice(0, 5);
    d.sleep = s as unknown as SleepRecord;
  }

  // Body Battery at wake: fall back to the day's high, which Garmin usually reaches on waking.
  for (const d of byDate.values()) {
    if (d.body_battery_wake == null && d.body_battery_high != null && d.sleep) d.body_battery_wake = d.body_battery_high;
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const PAGE = 1000;

/**
 * Every row of a query, page by page: the database hands out at most 1000 rows per request,
 * which a year of data from two trackers can pass. `build` must return an ordered query.
 */
export async function pageAll<T>(
  what: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += PAGE) {
    const { data, error } = await build(i, i + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

export async function loadDays(db: SupabaseClient, userId: string, from: string, to: string): Promise<DayRecord[]> {
  const [daily, sleep] = await Promise.all([
    pageAll<Row>("daily_metrics", (a, b) =>
      db.from("daily_metrics").select("*").eq("user_id", userId).gte("date", from).lte("date", to).order("date").order("source").range(a, b),
    ),
    pageAll<Row>("sleep_sessions", (a, b) =>
      db.from("sleep_sessions").select("*").eq("user_id", userId).gte("date", from).lte("date", to).order("date").order("source").range(a, b),
    ),
  ]);
  return mergeDays(daily, sleep);
}

export interface ActivityRecord extends LoadActivity {
  id: string;
  source: string;
  name: string | null;
  source_type: string | null;
  start_at: string | null;
  moving_s: number | null;
  distance_m: number | null;
  kcal: number | null;
  max_hr: number | null;
  aerobic_te: number | null;
  anaerobic_te: number | null;
  elevation_gain_m: number | null;
}

export async function loadActivities(
  db: SupabaseClient,
  userId: string,
  from: string,
  to: string,
): Promise<ActivityRecord[]> {
  const data = await pageAll<Row>("activities", (a, b) =>
    db
      .from("activities")
      .select(
        "id, source, type, source_type, name, start_at, local_date, duration_s, moving_s, distance_m, kcal, avg_hr, max_hr, hr_zones_s, training_load, aerobic_te, anaerobic_te, elevation_gain_m",
      )
      .eq("user_id", userId)
      .gte("local_date", from)
      .lte("local_date", to)
      .order("start_at", { ascending: true })
      .order("id")
      .range(a, b),
  );
  return data.map((a) => ({
    ...a,
    duration_s: toNum(a.duration_s),
    moving_s: toNum(a.moving_s),
    distance_m: toNum(a.distance_m),
    kcal: toNum(a.kcal),
    avg_hr: toNum(a.avg_hr),
    max_hr: toNum(a.max_hr),
    training_load: toNum(a.training_load),
    aerobic_te: toNum(a.aerobic_te),
    anaerobic_te: toNum(a.anaerobic_te),
    elevation_gain_m: toNum(a.elevation_gain_m),
  })) as ActivityRecord[];
}

export interface WeightPoint {
  id: string;
  source: string;
  date: string;
  measured_at: string;
  weight_kg: number;
  body_fat_pct: number | null;
  waist_cm: number | null;
  note: string | null;
  /** Smart-scale extras (null for other sources). */
  visceral_fat?: number | null;
  metabolic_age?: number | null;
}

export async function loadWeights(db: SupabaseClient, userId: string, from: string, to: string): Promise<WeightPoint[]> {
  const data = await pageAll<Row>("body_measurements", (a, b) =>
    db
      .from("body_measurements")
      .select("id, source, date, measured_at, weight_kg, body_fat_pct, waist_cm, note, visceral_fat, metabolic_age")
      .eq("user_id", userId)
      .gte("date", from)
      .lte("date", to)
      .not("weight_kg", "is", null)
      .order("measured_at", { ascending: true })
      .order("id")
      .range(a, b),
  );
  return data.map((w) => ({
    ...w,
    weight_kg: Number(w.weight_kg),
    body_fat_pct: toNum(w.body_fat_pct),
    waist_cm: toNum(w.waist_cm),
    visceral_fat: toNum(w.visceral_fat),
    metabolic_age: toNum(w.metabolic_age),
  })) as WeightPoint[];
}

/** One weight per day (the last measurement of the day). */
export function dailyWeights(points: WeightPoint[]): Array<{ date: string; weight_kg: number }> {
  const byDate = new Map<string, number>();
  for (const p of points) byDate.set(p.date, p.weight_kg);
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, weight_kg]) => ({ date, weight_kg }));
}

export function toReadinessDay(d: DayRecord): ReadinessDay {
  return {
    date: d.date,
    hrv_ms: d.hrv_ms,
    hrv_baseline_low: d.hrv_baseline_low,
    hrv_baseline_high: d.hrv_baseline_high,
    resting_hr: d.resting_hr,
    resting_hr_partial: d.resting_hr_partial,
    hrv_daytime: d.hrv_daytime,
    sleep_score: d.sleep?.score ?? null,
    sleep_min: d.sleep?.total_min ?? null,
    sleep_need_min: d.sleep?.need_min ?? null,
    body_battery_wake: d.body_battery_wake,
  };
}
