/**
 * Android watches through Health Connect (Pixel Watch / Fitbit, Samsung, Xiaomi Mi Fitness,
 * Zepp/Amazfit, WHOOP…). The "HC Webhook" Android app POSTs Health Connect records as JSON:
 *
 *   { timestamp, app_version, timezone, steps: [...], sleep: [...], exercise: [...], deleted: [{ type, id }] }
 *
 * Health Connect sends single records, not day totals, and resends edited or late ones
 * with the same id. So every record is kept (raw_records, one row each, small payload) and
 * a day is rebuilt from all stored records of that day. Two steps, both pure:
 *   parseHealthConnect: payload → records to store (with their local day) + deletions
 *   rebuildDays: stored records of some days → unified rows for those days
 */
import type { ActivityRow, ActivityType, BodyRow, DailyMetricRow, SleepRow, SourceBatch } from "../types";
import { emptyBatch } from "../types";
import { workoutType } from "../apple/map";
import { tzOffsetMinutes } from "../../utils/dates";

type Json = Record<string, unknown>;

/** Records older than this are ignored, and stored interval records older than this are pruned. */
export const HC_KEEP_DAYS = 60;

/** Kinds whose rows are many small intervals (pruned after HC_KEEP_DAYS). */
export const HC_INTERVAL_KINDS = ["hc_steps", "hc_distance", "hc_active_calories", "hc_total_calories"] as const;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** "2026-12-10T07:30:00.123456789+08:00" → ms (fractions past milliseconds are dropped). */
export function instantMs(v: unknown): number | null {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(t) ? t : null;
}

const OFFSET_RE = /([+-])(\d{2}):?(\d{2})$/;

/**
 * The offset to read a record's wall-clock time with: the one Health Connect stored with
 * the record, else the one written in the timestamp, else the person's time zone.
 */
function offsetFor(raw: string | null, ms: number, metaOffsetSec: number | null, timeZone: string): number {
  if (metaOffsetSec != null && Math.abs(metaOffsetSec) <= 14 * 3600) return Math.round(metaOffsetSec / 60);
  if (raw && !/z$/i.test(raw)) {
    const m = OFFSET_RE.exec(raw);
    if (m) return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  }
  return tzOffsetMinutes(timeZone, ms);
}

interface Local {
  iso: string;
  date: string;
  time: string;
  hour: number;
}

function local(ms: number, offsetMin: number): Local {
  const d = new Date(ms + offsetMin * 60_000).toISOString();
  return {
    iso: new Date(ms).toISOString(),
    date: d.slice(0, 10),
    time: d.slice(11, 19),
    hour: Number(d.slice(11, 13)) + Number(d.slice(14, 16)) / 60,
  };
}

function addDay(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Exercise types (Health Connect ExerciseSessionRecord.EXERCISE_TYPE_*)
// ---------------------------------------------------------------------------

const EXERCISE: Record<number, [string, ActivityType]> = {
  0: ["other", "other"],
  2: ["badminton", "cardio"],
  4: ["baseball", "cardio"],
  5: ["basketball", "cardio"],
  8: ["biking", "ride"],
  9: ["biking_stationary", "ride"],
  10: ["boot_camp", "hiit"],
  11: ["boxing", "hiit"],
  13: ["calisthenics", "strength"],
  14: ["cricket", "cardio"],
  16: ["dancing", "cardio"],
  25: ["elliptical", "cardio"],
  26: ["exercise_class", "cardio"],
  27: ["fencing", "cardio"],
  28: ["football_american", "cardio"],
  29: ["football_australian", "cardio"],
  31: ["frisbee_disc", "cardio"],
  32: ["golf", "walk"],
  33: ["guided_breathing", "mobility"],
  34: ["gymnastics", "strength"],
  35: ["handball", "cardio"],
  36: ["high_intensity_interval_training", "hiit"],
  37: ["hiking", "hike"],
  38: ["ice_hockey", "cardio"],
  39: ["ice_skating", "cardio"],
  44: ["martial_arts", "hiit"],
  46: ["paddling", "cardio"],
  47: ["paragliding", "other"],
  48: ["pilates", "mobility"],
  50: ["racquetball", "cardio"],
  51: ["rock_climbing", "strength"],
  52: ["roller_hockey", "cardio"],
  53: ["rowing", "cardio"],
  54: ["rowing_machine", "cardio"],
  55: ["rugby", "cardio"],
  56: ["running", "run"],
  57: ["running_treadmill", "run"],
  58: ["sailing", "other"],
  59: ["scuba_diving", "swim"],
  60: ["skating", "cardio"],
  61: ["skiing", "cardio"],
  62: ["snowboarding", "cardio"],
  63: ["snowshoeing", "hike"],
  64: ["soccer", "cardio"],
  65: ["softball", "cardio"],
  66: ["squash", "cardio"],
  68: ["stair_climbing", "cardio"],
  69: ["stair_climbing_machine", "cardio"],
  70: ["strength_training", "strength"],
  71: ["stretching", "mobility"],
  72: ["surfing", "cardio"],
  73: ["swimming_open_water", "swim"],
  74: ["swimming_pool", "swim"],
  75: ["table_tennis", "cardio"],
  76: ["tennis", "cardio"],
  78: ["volleyball", "cardio"],
  79: ["walking", "walk"],
  80: ["water_polo", "swim"],
  81: ["weightlifting", "strength"],
  82: ["wheelchair", "cardio"],
  83: ["yoga", "mobility"],
};

/** "56", 56 or "EXERCISE_TYPE_RUNNING" / "running" → [name, our type]. */
export function exerciseType(v: unknown): [string, ActivityType] {
  const n = num(v);
  if (n != null) return EXERCISE[n] ?? [`type_${n}`, "other"];
  const name = (str(v) ?? "other").toLowerCase().replace(/^exercise_type_/, "");
  const known = Object.values(EXERCISE).find(([k]) => k === name);
  return known ?? [name, workoutType(name.replace(/_/g, " "))];
}

// ---------------------------------------------------------------------------
// Parsing a payload
// ---------------------------------------------------------------------------

export interface HcRecord {
  kind: string;
  key: string;
  date: string;
  payload: Json;
}

export interface HcHeartDay {
  date: string;
  min: number;
  max: number;
}

export interface HcParsed {
  records: HcRecord[];
  heart: HcHeartDay[];
  deletedIds: string[];
  /** Arrays in the payload we don't use (for the sync log). */
  unknownTypes: string[];
  /** Records too old, in the future or unreadable. */
  skipped: number;
  /** Water drunk (HydrationRecord), one entry per record. */
  water: Array<{ date: string; ml: number; key: string; at: string }>;
  /** Sanity codes for records dropped here, e.g. steps_too_fast (texts in sanity.ts). */
  problems: string[];
}

/**
 * Fastest believable pace per minute of a record's interval. A record over it is dropped:
 * 91 000 steps in half an hour is typed in, not walked. A record without an end time is
 * judged as if it lasted an hour.
 */
export const HC_MAX_PER_MIN: Record<string, number> = {
  steps: 300,
  distance: 1_700,
  active_calories: 40,
  total_calories: 60,
};

/** Sleep stages: 1 awake, 2 sleeping, 3 out of bed, 4 light, 5 deep, 6 REM, 7 awake in bed. */
const SLEEP_STAGE: Record<string, "awake" | "asleep" | "light" | "deep" | "rem" | "unknown"> = {
  "0": "unknown",
  "1": "awake",
  "2": "asleep",
  "3": "awake",
  "4": "light",
  "5": "deep",
  "6": "rem",
  "7": "awake",
  unknown: "unknown",
  awake: "awake",
  sleeping: "asleep",
  out_of_bed: "awake",
  light: "light",
  deep: "deep",
  rem: "rem",
  awake_in_bed: "awake",
};

function stageOf(v: unknown): (typeof SLEEP_STAGE)[string] {
  const k = String(v ?? "").toLowerCase().replace(/^stage_type_/, "");
  return SLEEP_STAGE[k] ?? "unknown";
}

const USED = new Set([
  "steps", "distance", "active_calories", "total_calories", "heart_rate", "resting_heart_rate",
  "heart_rate_variability", "sleep", "exercise", "weight", "body_fat", "deleted", "hydration", "vo2_max",
]);
const ROOT_FIELDS = new Set(["timestamp", "app_version", "timezone", "device", "source"]);

/**
 * Turns one webhook payload into rows to store. `timeZone` is the person's zone, used only
 * when a record carries no offset of its own; `today` is their local date.
 */
export function parseHealthConnect(payload: unknown, timeZone: string, today: string): HcParsed {
  const root = isObj(payload) ? payload : {};
  const oldest = addDay(today, -HC_KEEP_DAYS);
  const newest = addDay(today, 1);
  const records: HcRecord[] = [];
  const heart = new Map<string, HcHeartDay>();
  let skipped = 0;
  const problems = new Set<string>();

  const list = (k: string) => (Array.isArray(root[k]) ? (root[k] as unknown[]).filter(isObj) : []);
  const metaOf = (r: Json) => (isObj(r.metadata) ? r.metadata : {});
  const origin = (r: Json) => str(metaOf(r).data_origin) ?? str(r.data_origin) ?? str(r.source) ?? "";
  const metaNum = (r: Json, k: string) => num(metaOf(r)[k]) ?? num(r[k]);
  const at = (r: Json, field: string, offsetField: string): Local | null => {
    const raw = str(r[field]);
    const ms = instantMs(raw);
    if (ms == null) return null;
    return local(ms, offsetFor(raw, ms, metaNum(r, offsetField) ?? metaNum(r, "zone_offset_seconds"), timeZone));
  };
  const inRange = (date: string) => date >= oldest && date <= newest;
  const keyOf = (r: Json, startIso: string) => str(metaOf(r).id) ?? str(r.id) ?? `t:${startIso}|${origin(r)}`;

  const push = (kind: string, r: Json, when: Local | null, payloadOf: (w: Local) => Json | null) => {
    if (!when || !inRange(when.date)) {
      skipped += 1;
      return;
    }
    const p = payloadOf(when);
    if (!p) {
      skipped += 1;
      return;
    }
    records.push({ kind, key: keyOf(r, when.iso), date: when.date, payload: { ...p, o: origin(r) || undefined } });
  };

  // Interval totals: steps, distance, calories.
  const intervals: Array<[string, string, string[]]> = [
    ["steps", "hc_steps", ["count", "steps", "value"]],
    ["distance", "hc_distance", ["meters", "distance_meters", "value"]],
    ["active_calories", "hc_active_calories", ["calories", "kilocalories", "energy", "value"]],
    ["total_calories", "hc_total_calories", ["calories", "kilocalories", "energy", "value"]],
  ];
  for (const [type, kind, fields] of intervals) {
    for (const r of list(type)) {
      const value = fields.map((f) => num(r[f])).find((v) => v != null) ?? null;
      const startMs = instantMs(r.start_time) ?? instantMs(r.time);
      const endMs = instantMs(r.end_time);
      const minutes = startMs != null && endMs != null && endMs > startMs ? (endMs - startMs) / 60_000 : 60;
      if (value != null && value > HC_MAX_PER_MIN[type] * Math.max(1, minutes)) {
        skipped += 1;
        problems.add(`${type}_too_fast`);
        continue;
      }
      push(kind, r, at(r, "start_time", "start_zone_offset_seconds") ?? at(r, "time", "zone_offset_seconds"), (w) =>
        value == null || value < 0 ? null : { v: value, s: w.iso, e: endMs != null ? new Date(endMs).toISOString() : null },
      );
    }
  }

  // Heart rate: only the day's lowest and highest are kept.
  for (const r of list("heart_rate")) {
    const w = at(r, "time", "zone_offset_seconds") ?? at(r, "start_time", "start_zone_offset_seconds");
    const lo = num(r.min) ?? num(r.bpm) ?? num(r.avg);
    const hi = num(r.max) ?? num(r.bpm) ?? num(r.avg);
    if (!w || !inRange(w.date) || lo == null || hi == null || lo < 25 || hi > 250) {
      skipped += 1;
      continue;
    }
    const d = heart.get(w.date) ?? { date: w.date, min: lo, max: hi };
    d.min = Math.min(d.min, lo);
    d.max = Math.max(d.max, hi);
    heart.set(w.date, d);
  }

  for (const r of list("resting_heart_rate")) {
    const bpm = num(r.bpm) ?? num(r.avg);
    push("hc_resting_hr", r, at(r, "time", "zone_offset_seconds"), (w) => (bpm == null || bpm < 25 || bpm > 150 ? null : { v: bpm, t: w.iso }));
  }

  // HRV measured in the evening belongs to the night that follows (the next morning's date).
  for (const r of list("heart_rate_variability")) {
    const ms = num(r.rmssd_millis) ?? num(r.avg) ?? num(r.heart_rate_variability_millis);
    const w = at(r, "time", "zone_offset_seconds");
    const night = w && w.hour >= 18 ? { ...w, date: addDay(w.date, 1) } : w;
    push("hc_hrv", r, night, (x) => (ms == null || ms <= 0 || ms > 400 ? null : { v: ms, t: x.iso }));
  }

  // Sleep sessions, dated by the morning they end.
  for (const r of list("sleep")) {
    const end = at(r, "session_end_time", "end_zone_offset_seconds") ?? at(r, "end_time", "end_zone_offset_seconds");
    const stages = (Array.isArray(r.stages) ? r.stages : []).filter(isObj);
    const stageRows = stages
      .map((s) => {
        const s0 = instantMs(s.start_time);
        const s1 = instantMs(s.end_time);
        const dur = num(s.duration_seconds) ?? (s0 != null && s1 != null ? (s1 - s0) / 1000 : null);
        return { k: stageOf(s.stage), s0, s1, dur: dur != null && dur > 0 ? dur : 0 };
      })
      .filter((s) => s.dur > 0);
    let startMs = instantMs(r.start_time) ?? instantMs(r.session_start_time);
    const firstStage = stageRows.map((s) => s.s0).filter((v): v is number => v != null).sort((a, b) => a - b)[0];
    const endMs = end ? Date.parse(end.iso) : null;
    const duration = num(r.duration_seconds);
    if (startMs == null) startMs = firstStage ?? (endMs != null && duration != null ? endMs - duration * 1000 : null);
    push("hc_sleep", r, end, (w) => {
      if (startMs == null) return null;
      const off = offsetFor(str(r.session_end_time) ?? str(r.end_time), Date.parse(w.iso), metaNum(r, "end_zone_offset_seconds") ?? metaNum(r, "zone_offset_seconds"), timeZone);
      const sum = (k: string) => Math.round(stageRows.filter((s) => s.k === k).reduce((a, s) => a + s.dur, 0) / 60);
      return {
        s: new Date(startMs).toISOString(),
        e: w.iso,
        bed: local(startMs, off).time,
        wake: w.time,
        dur: Math.round((duration ?? (Date.parse(w.iso) - startMs) / 1000) / 60),
        staged: stageRows.length > 0,
        deep: sum("deep"),
        light: sum("light"),
        rem: sum("rem"),
        // A stage the app could not name is still sleep inside the session.
        asleep: sum("asleep") + sum("unknown"),
        awake: sum("awake"),
        wakes: stageRows.filter((s, i) => s.k === "awake" && i > 0 && i < stageRows.length - 1).length,
      };
    });
  }

  for (const r of list("exercise")) {
    const [name, type] = exerciseType(r.type ?? r.exercise_type);
    const s0 = instantMs(r.start_time);
    const s1 = instantMs(r.end_time);
    push("hc_exercise", r, at(r, "start_time", "start_zone_offset_seconds"), (w) => {
      const dur = num(r.duration_seconds) ?? (s0 != null && s1 != null ? (s1 - s0) / 1000 : null);
      if (dur == null || dur <= 0) return null;
      return {
        type,
        name,
        title: str(r.title),
        s: w.iso,
        dur: Math.round(dur),
        dist: num(r.distance_meters),
        steps: num(r.steps),
        kcal: num(r.active_calories) ?? num(r.calories),
        hr: num(r.avg_heart_rate_bpm),
        hrmax: num(r.max_heart_rate_bpm),
      };
    });
  }

  for (const r of list("weight")) {
    const kg = num(r.kilograms) ?? num(r.weight_kg) ?? num(r.value);
    push("hc_weight", r, at(r, "time", "zone_offset_seconds"), (w) => (kg == null || kg < 20 || kg > 400 ? null : { v: kg, t: w.iso }));
  }
  for (const r of list("body_fat")) {
    const pct = num(r.percentage) ?? num(r.value);
    push("hc_body_fat", r, at(r, "time", "zone_offset_seconds"), (w) => (pct == null || pct < 2 || pct > 75 ? null : { v: pct, t: w.iso }));
  }

  // VO2max (Vo2MaxRecord), ml/kg/min.
  for (const r of list("vo2_max")) {
    const v = num(r.vo2_milliliters_per_minute_kilogram) ?? num(r.vo2_max) ?? num(r.value);
    push("hc_vo2max", r, at(r, "time", "zone_offset_seconds"), (w) => (v == null || v < 10 || v > 95 ? null : { v, t: w.iso }));
  }

  // Water: litres per record (HydrationRecord), dated by its start.
  const water: HcParsed["water"] = [];
  for (const r of list("hydration")) {
    const litres = num(r.liters) ?? num(r.litres) ?? num(r.volume_liters) ?? (num(r.volume_ml) != null ? num(r.volume_ml)! / 1000 : null);
    const w = at(r, "start_time", "start_zone_offset_seconds") ?? at(r, "time", "zone_offset_seconds");
    if (!w || !inRange(w.date) || litres == null || litres <= 0 || litres > 5) {
      skipped += 1;
      continue;
    }
    water.push({ date: w.date, ml: Math.round(litres * 1000), key: keyOf(r, w.iso), at: new Date(instantMs(r.start_time ?? r.time)!).toISOString() });
  }

  const deletedIds = [...new Set(list("deleted").map((d) => str(d.id)).filter((v): v is string => Boolean(v)))];
  const unknownTypes = Object.keys(root).filter((k) => !USED.has(k) && !ROOT_FIELDS.has(k) && Array.isArray(root[k]) && (root[k] as unknown[]).length > 0);

  return { records, heart: [...heart.values()], deletedIds, unknownTypes, skipped, water, problems: [...problems] };
}

/** Joins today's heart-rate range with what was stored for that day before. */
export function mergeHeartDay(prev: unknown, next: HcHeartDay): { min: number; max: number } {
  const p = isObj(prev) ? prev : {};
  const lo = num(p.min);
  const hi = num(p.max);
  return { min: lo != null ? Math.min(lo, next.min) : next.min, max: hi != null ? Math.max(hi, next.max) : next.max };
}

// ---------------------------------------------------------------------------
// Rebuilding days from stored records
// ---------------------------------------------------------------------------

export interface StoredRecord {
  kind: string;
  record_key: string;
  record_date: string;
  payload: unknown;
}

const round = (v: number | null) => (v == null ? null : Math.round(v));
const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

/**
 * Several apps can write the same steps (the phone and the watch). Each app's records are
 * summed separately and the largest total wins, so the same walk is never counted twice.
 */
function bestTotal(rows: Json[]): number | null {
  if (!rows.length) return null;
  const byOrigin = new Map<string, number>();
  for (const p of rows) {
    const v = num(p.v);
    if (v == null) continue;
    const o = String(p.o ?? "");
    byOrigin.set(o, (byOrigin.get(o) ?? 0) + v);
  }
  return byOrigin.size ? Math.max(...byOrigin.values()) : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Unified rows for the given days, from every stored record of those days. */
export function rebuildDays(rows: StoredRecord[], dates: string[]): SourceBatch {
  const batch = emptyBatch();
  const wanted = new Set(dates);
  const byDay = new Map<string, Map<string, Array<{ key: string; p: Json }>>>();
  for (const r of rows) {
    if (!wanted.has(r.record_date) || !isObj(r.payload)) continue;
    const kinds = byDay.get(r.record_date) ?? new Map<string, Array<{ key: string; p: Json }>>();
    const list = kinds.get(r.kind) ?? [];
    list.push({ key: r.record_key, p: r.payload });
    kinds.set(r.kind, list);
    byDay.set(r.record_date, kinds);
  }

  for (const date of [...wanted].sort()) {
    const kinds = byDay.get(date);
    if (!kinds) continue;
    const of = (k: string) => (kinds.get(k) ?? []).map((x) => x.p);
    const exercise = kinds.get("hc_exercise") ?? [];

    const heart = of("hc_heart_rate_day")[0];
    const hrv = of("hc_hrv").map((p) => num(p.v)).filter((v): v is number => v != null);
    const resting = of("hc_resting_hr").map((p) => num(p.v)).filter((v): v is number => v != null);
    const exerciseMin = exercise.reduce((a, x) => a + (num(x.p.dur) ?? 0), 0) / 60;

    const row: DailyMetricRow = {
      date,
      source: "health_connect",
      steps: round(bestTotal(of("hc_steps"))),
      distance_m: round(bestTotal(of("hc_distance"))),
      active_kcal: round(bestTotal(of("hc_active_calories"))),
      total_kcal: round(bestTotal(of("hc_total_calories"))),
      // Health Connect has no "active minutes" of its own: recorded workouts stand in for them.
      intensity_moderate_min: exercise.length ? Math.round(exerciseMin) : null,
      resting_hr: round(median(resting)),
      min_hr: heart ? round(num(heart.min)) : null,
      max_hr: heart ? round(num(heart.max)) : null,
      hrv_ms: round1(hrv.length ? hrv.reduce((a, v) => a + v, 0) / hrv.length : null),
      hrv_method: hrv.length ? "rmssd" : null,
    };
    const vo2 = of("hc_vo2max")
      .map((p) => ({ v: num(p.v), t: String(p.t ?? "") }))
      .filter((x): x is { v: number; t: string } => x.v != null)
      .sort((a, b) => a.t.localeCompare(b.t))
      .at(-1);
    if (vo2) row.extras = { vo2max: round1(vo2.v) };
    if (Object.entries(row).some(([k, v]) => k !== "date" && k !== "source" && v != null)) batch.daily.push(row);

    // Sleep: the longest session that ended this morning (a nap or a second app's copy loses).
    const nights = (kinds.get("hc_sleep") ?? []).filter((x) => (num(x.p.dur) ?? 0) > 0);
    nights.sort((a, b) => (num(b.p.dur) ?? 0) - (num(a.p.dur) ?? 0));
    const night = nights[0];
    if (night) {
      const p = night.p;
      const staged = p.staged === true;
      const asleep = (num(p.deep) ?? 0) + (num(p.light) ?? 0) + (num(p.rem) ?? 0) + (num(p.asleep) ?? 0);
      const total = staged && asleep > 0 ? asleep : (num(p.dur) ?? 0) - (num(p.awake) ?? 0);
      if (total > 0) {
        const sleep: SleepRow = {
          date,
          source: "health_connect",
          start_at: str(p.s),
          end_at: str(p.e),
          bedtime_local: str(p.bed),
          wake_local: str(p.wake),
          total_min: Math.round(total),
          deep_min: staged && (num(p.deep) ?? 0) + (num(p.rem) ?? 0) > 0 ? num(p.deep) : null,
          light_min: staged && (num(p.deep) ?? 0) + (num(p.rem) ?? 0) > 0 ? num(p.light) : null,
          rem_min: staged && (num(p.deep) ?? 0) + (num(p.rem) ?? 0) > 0 ? num(p.rem) : null,
          awake_min: staged ? num(p.awake) : null,
          awake_count: staged ? num(p.wakes) : null,
          extras: { device: str(p.o), in_bed_min: num(p.dur), record_id: night.key },
        };
        batch.sleep.push(sleep);
      }
    }

    for (const x of exercise) {
      const p = x.p;
      const type = (str(p.type) as ActivityType | null) ?? "other";
      const activity: ActivityRow = {
        source: "health_connect",
        source_record_id: x.key,
        type,
        source_type: str(p.name),
        name: str(p.title),
        start_at: str(p.s),
        local_date: date,
        duration_s: round(num(p.dur)),
        distance_m: (() => {
          const d = num(p.dist);
          return d != null && d > 0 ? Math.round(d) : null;
        })(),
        kcal: round(num(p.kcal)),
        avg_hr: round(num(p.hr)),
        max_hr: round(num(p.hrmax)),
        extras: { device: str(p.o), steps: num(p.steps) },
      };
      batch.activities.push(activity);
    }

    const fats = (kinds.get("hc_body_fat") ?? []).map((x) => ({ t: Date.parse(String(x.p.t)), v: num(x.p.v) }));
    for (const x of kinds.get("hc_weight") ?? []) {
      const kg = num(x.p.v);
      const t = str(x.p.t);
      if (kg == null || !t) continue;
      const ms = Date.parse(t);
      const fat = fats
        .filter((f) => f.v != null && Math.abs(f.t - ms) < 6 * 3600_000)
        .sort((a, b) => Math.abs(a.t - ms) - Math.abs(b.t - ms))[0];
      const body: BodyRow = {
        source: "health_connect",
        source_record_id: x.key,
        measured_at: t,
        date,
        weight_kg: Math.round(kg * 100) / 100,
        body_fat_pct: fat ? round1(fat.v) : null,
      };
      batch.body.push(body);
    }
  }
  return batch;
}
