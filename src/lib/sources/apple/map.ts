/**
 * Pure mapper from Health Auto Export (iOS app) JSON to the unified model.
 *
 * The app POSTs `{ data: { metrics: [...], workouts: [...] } }`. We ask users to turn on
 * "Summarize Data" with daily grouping, so a metric usually has one entry per day, but
 * individual readings are aggregated here too. Dates look like "2026-12-10 07:30:00 +0800"
 * (phone-local time with offset); the calendar date is taken as written, in the phone's zone.
 */
import { sleepStageOf } from "../sleep-stages";
import type { ActivityRow, ActivityType, BodyRow, DailyMetricRow, RawRecord, SleepRow, SourceBatch } from "../types";
import { emptyBatch, mergeDaily } from "../types";
import { cycleDaysFrom, type AppleCycleDay } from "./cycle";

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  if (isObj(v) && "qty" in v) return num(v.qty);
  return null;
}

function unitOf(v: unknown, fallback = ""): string {
  return isObj(v) && typeof v.units === "string" ? v.units.toLowerCase() : fallback.toLowerCase();
}

/** "weight_&_body_mass", "Weight & Body Mass" and "weight_body_mass" all become "weight_body_mass". */
export function metricKey(name: unknown): string {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const DATE_RE = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Calendar date as written (phone-local). */
export function localDay(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = DATE_RE.exec(v.trim());
  return m ? m[1] : null;
}

/** Wall-clock time as written, "HH:MM:SS". */
export function localTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = DATE_RE.exec(v.trim());
  return m && m[2] ? `${m[2]}:${m[3]}:${m[4] ?? "00"}` : null;
}

/** "2026-12-10 07:30:00 +0800" → ISO instant. */
export function toInstant(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = DATE_RE.exec(v.trim());
  if (!m || !m[2]) return null;
  let off = m[5] ?? "Z";
  if (off !== "Z" && !off.includes(":")) off = `${off.slice(0, 3)}:${off.slice(3)}`;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? "00"}${off}`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function kcal(qty: number | null, units: string): number | null {
  if (qty == null) return null;
  return units === "kj" ? qty / 4.184 : qty;
}

function meters(qty: number | null, units: string): number | null {
  if (qty == null) return null;
  if (units === "mi") return qty * 1609.344;
  if (units === "m") return qty;
  if (units === "ft") return qty * 0.3048;
  if (units === "yd") return qty * 0.9144;
  return qty * 1000; // km
}

function kg(qty: number | null, units: string): number | null {
  if (qty == null) return null;
  if (units === "lb" || units === "lbs") return qty * 0.45359237;
  if (units === "st") return qty * 6.35029318;
  if (units === "g") return qty / 1000;
  return qty;
}

function percent(qty: number | null): number | null {
  if (qty == null) return null;
  return qty <= 1 ? qty * 100 : qty;
}

const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/** Metrics whose daily value is a sum of readings. */
const SUMMED = new Set(["step_count", "active_energy", "basal_energy_burned", "apple_exercise_time", "walking_running_distance", "flights_climbed"]);

interface DayAcc {
  sum: Map<string, number>;
  avg: Map<string, { total: number; n: number }>;
  min: Map<string, number>;
  max: Map<string, number>;
}

function acc(days: Map<string, DayAcc>, date: string): DayAcc {
  let d = days.get(date);
  if (!d) {
    d = { sum: new Map(), avg: new Map(), min: new Map(), max: new Map() };
    days.set(date, d);
  }
  return d;
}

function addAvg(d: DayAcc, key: string, v: number | null) {
  if (v == null) return;
  const cur = d.avg.get(key) ?? { total: 0, n: 0 };
  cur.total += v;
  cur.n += 1;
  d.avg.set(key, cur);
}

function avgOf(d: DayAcc, key: string): number | null {
  const a = d.avg.get(key);
  return a && a.n ? a.total / a.n : null;
}

export const MAPPED_METRICS = new Set([
  ...SUMMED,
  "resting_heart_rate",
  "heart_rate",
  "heart_rate_variability",
  "respiratory_rate",
  "blood_oxygen_saturation",
  "weight_body_mass",
  "body_mass",
  "weight",
  "body_fat_percentage",
  "sleep_analysis",
  // Apple Watch «Cardio Fitness», ml/(kg·min).
  "vo2_max",
]);

interface SleepAcc {
  start: string | null;
  end: string | null;
  core: number;
  deep: number;
  rem: number;
  asleep: number;
  awake: number;
  inBed: number;
  source: string | null;
}

function mapSleepEntry(e: Json): SleepRow | null {
  const start = typeof e.sleepStart === "string" ? e.sleepStart : typeof e.inBedStart === "string" ? e.inBedStart : null;
  const end = typeof e.sleepEnd === "string" ? e.sleepEnd : typeof e.inBedEnd === "string" ? e.inBedEnd : null;
  const date = localDay(end) ?? localDay(e.date);
  if (!date) return null;
  const h = (k: string) => num(e[k]) ?? 0;
  const staged = h("core") + h("deep") + h("rem");
  const totalH = num(e.totalSleep) ?? staged + h("asleep");
  if (!(totalH > 0)) return null;
  const min = (hours: number) => Math.round(hours * 60);
  return {
    date,
    source: "apple_health",
    start_at: toInstant(start),
    end_at: toInstant(end),
    bedtime_local: localTime(start),
    wake_local: localTime(end),
    total_min: min(totalH),
    deep_min: staged > 0 ? min(h("deep")) : null,
    light_min: staged > 0 ? min(h("core")) : null,
    rem_min: staged > 0 ? min(h("rem")) : null,
    awake_min: num(e.awake) != null ? min(h("awake")) : null,
    extras: {
      in_bed_min: num(e.inBed) != null ? min(h("inBed")) : null,
      unstaged_min: h("asleep") > 0 ? min(h("asleep")) : null,
      device: typeof e.source === "string" ? e.source : null,
    },
  };
}

/** Individual sleep samples (Summarize Data off): { startDate, endDate, value: "Core" | "Deep" | ..., qty (h) }. */
function sleepFromSamples(samples: Json[]): SleepRow[] {
  const nights = new Map<string, SleepAcc>();
  for (const s of samples) {
    const end = typeof s.endDate === "string" ? s.endDate : null;
    const date = localDay(end);
    if (!date) continue;
    const n = nights.get(date) ?? { start: null, end: null, core: 0, deep: 0, rem: 0, asleep: 0, awake: 0, inBed: 0, source: null };
    const startIso = toInstant(s.startDate);
    const endIso = toInstant(end);
    let hours = num(s.qty);
    if (hours == null && startIso && endIso) hours = (Date.parse(endIso) - Date.parse(startIso)) / 3_600_000;
    hours = hours ?? 0;
    // Any language; a stage nobody listed still counts as sleep.
    const stage = sleepStageOf(String(s.value ?? ""));
    if (stage === "core") n.core += hours;
    else if (stage === "deep") n.deep += hours;
    else if (stage === "rem") n.rem += hours;
    else if (stage === "awake") n.awake += hours;
    else if (stage === "inbed") n.inBed += hours;
    else n.asleep += hours;
    if (s.value != null && stage !== "inbed" && stage !== "awake") {
      if (typeof s.startDate === "string" && (!n.start || (toInstant(s.startDate) ?? "") < (toInstant(n.start) ?? ""))) n.start = s.startDate;
      if (!n.end || (endIso ?? "") > (toInstant(n.end) ?? "")) n.end = end;
    }
    nights.set(date, n);
  }
  const rows: SleepRow[] = [];
  for (const n of nights.values()) {
    const row = mapSleepEntry({
      sleepStart: n.start,
      sleepEnd: n.end,
      core: n.core,
      deep: n.deep,
      rem: n.rem,
      asleep: n.asleep,
      awake: n.awake,
      inBed: n.inBed || null,
    });
    if (row) rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Workouts
// ---------------------------------------------------------------------------

export function workoutType(name: string | null | undefined): ActivityType {
  const n = (name ?? "").toLowerCase();
  if (/run|jog/.test(n)) return "run";
  if (/cycl|bike|biking|ride|spin/.test(n)) return "ride";
  if (/hik/.test(n)) return "hike";
  if (/walk/.test(n)) return "walk";
  if (/swim|water fitness/.test(n)) return "swim";
  if (/hiit|high intensity|interval|cross ?training|crossfit|kickbox|boxing|martial/.test(n)) return "hiit";
  if (/strength|weight|functional|core training|lifting/.test(n)) return "strength";
  if (/yoga|pilates|stretch|flexib|mind|cooldown|cool down|tai chi|barre|mobility/.test(n)) return "mobility";
  if (/ellipt|row|stair|step training|dance|cardio|jump rope|climb|tennis|soccer|football|basket|squash|badminton|padel|ski|skat|surf/.test(n)) return "cardio";
  return "other";
}

function mapWorkout(w: Json): ActivityRow | null {
  const startStr = typeof w.start === "string" ? w.start : null;
  const date = localDay(startStr);
  if (!date) return null;
  const startIso = toInstant(startStr);
  const endIso = toInstant(w.end);
  let duration = num(w.duration);
  if (duration == null && startIso && endIso) duration = (Date.parse(endIso) - Date.parse(startIso)) / 1000;
  const name = typeof w.name === "string" ? w.name : null;
  const energy = w.activeEnergyBurned ?? w.activeEnergy;
  const hr = isObj(w.heartRate) ? w.heartRate : null;
  const avgHr = num(w.avgHeartRate) ?? (hr ? num(hr.avg) : null);
  const maxHr = num(w.maxHeartRate) ?? (hr ? num(hr.max) : null);
  const elevation = w.elevationUp ?? (isObj(w.elevation) ? { qty: w.elevation.ascent, units: w.elevation.units } : null);
  const id = typeof w.id === "string" && w.id ? w.id : `${startStr}|${name ?? ""}`;
  return {
    source: "apple_health",
    source_record_id: id,
    type: workoutType(name),
    source_type: name,
    name,
    start_at: startIso,
    local_date: date,
    duration_s: duration != null ? Math.round(duration) : null,
    moving_s: null,
    distance_m: (() => {
      const m = meters(num(w.distance), unitOf(w.distance, "km"));
      return m != null && m > 0 ? Math.round(m) : null;
    })(),
    kcal: (() => {
      const k = kcal(num(energy), unitOf(energy, "kcal"));
      return k != null ? Math.round(k) : null;
    })(),
    avg_hr: avgHr != null ? Math.round(avgHr) : null,
    max_hr: maxHr != null ? Math.round(maxHr) : null,
    elevation_gain_m: (() => {
      const m = meters(num(elevation), unitOf(elevation, "m"));
      return m != null ? Math.round(m) : null;
    })(),
    extras: { indoor: typeof w.isIndoor === "boolean" ? w.isIndoor : null, location: typeof w.location === "string" ? w.location : null },
  };
}

// ---------------------------------------------------------------------------
// Whole payload
// ---------------------------------------------------------------------------

export interface AppleSummary {
  batch: SourceBatch;
  /** Earliest and latest calendar dates touched, for recomputing scores and points. */
  from: string | null;
  to: string | null;
  unknownMetrics: string[];
  /** Menstrual flow by day, if Health Auto Export sent it (private). */
  cycle: AppleCycleDay[];
  /** Water drunk by day, ml (metric "Dietary Water"). */
  water: Array<{ date: string; ml: number }>;
}

/** Health Auto Export sends `{ data: { metrics, workouts } }` (or the same without `data`). */
export function isHealthAutoExport(payload: unknown): boolean {
  if (!isObj(payload)) return false;
  const root = isObj(payload.data) ? payload.data : payload;
  return Array.isArray(root.metrics) || Array.isArray(root.workouts);
}

export function mapHealthAutoExport(payload: unknown): AppleSummary {
  const batch = emptyBatch();
  const root = isObj(payload) && isObj(payload.data) ? payload.data : isObj(payload) ? payload : {};
  const metrics = Array.isArray(root.metrics) ? root.metrics.filter(isObj) : [];
  const workouts = Array.isArray(root.workouts) ? root.workouts.filter(isObj) : [];
  const days = new Map<string, DayAcc>();
  const body = new Map<string, { at: string; weight: number | null; fat: number | null }>();
  const sleepByDate = new Map<string, SleepRow>();
  const unknown: string[] = [];
  const raw: RawRecord[] = [];
  const cycleSamples: Array<{ date: string; value: unknown }> = [];
  const water = new Map<string, number>();

  for (const m of metrics) {
    const key = metricKey(m.name);
    const units = typeof m.units === "string" ? m.units.toLowerCase() : "";
    const entries = Array.isArray(m.data) ? m.data.filter(isObj) : [];
    if (key === "dietary_water" || key === "water") {
      const toMl = units === "l" || units === "liter" || units === "litre" ? 1000 : /fl/.test(units) ? 29.5735 : /cup/.test(units) ? 236.588 : 1;
      for (const e of entries) {
        const date = localDay(e.date ?? e.startDate ?? e.start);
        const q = num(e.qty ?? e.value);
        if (date && q != null && q > 0) water.set(date, (water.get(date) ?? 0) + q * toMl);
      }
      continue;
    }
    if (/menstrua/.test(key)) {
      for (const e of entries) {
        const date = localDay(e.date ?? e.startDate ?? e.start);
        if (date) cycleSamples.push({ date, value: e.value ?? e.qty });
      }
      continue;
    }
    if (!MAPPED_METRICS.has(key)) {
      if (key && entries.length) unknown.push(key);
      continue;
    }

    if (key === "sleep_analysis") {
      const samples = entries.filter((e) => "value" in e && "startDate" in e);
      const nights = [...entries.filter((e) => !("value" in e && "startDate" in e)).map(mapSleepEntry), ...sleepFromSamples(samples)];
      for (const n of nights) {
        if (!n) continue;
        // Several sources (iPhone and Watch) can report the same night: keep the longest.
        const prev = sleepByDate.get(n.date);
        if (!prev || (n.total_min ?? 0) > (prev.total_min ?? 0)) sleepByDate.set(n.date, n);
      }
      for (const e of entries.slice(-10)) raw.push({ kind: "sleep_analysis", record_key: String(e.sleepEnd ?? e.endDate ?? e.date ?? ""), record_date: localDay(e.sleepEnd ?? e.endDate ?? e.date), payload: e });
      continue;
    }

    for (const e of entries) {
      const date = localDay(e.date);
      if (!date) continue;
      const d = acc(days, date);
      if (key === "heart_rate") {
        const lo = num(e.Min ?? e.min);
        const hi = num(e.Max ?? e.max);
        if (lo != null) d.min.set("hr", Math.min(lo, d.min.get("hr") ?? Infinity));
        if (hi != null) d.max.set("hr", Math.max(hi, d.max.get("hr") ?? -Infinity));
        continue;
      }
      const q = num(e.qty);
      if (q == null) continue;
      if (key === "weight_body_mass" || key === "body_mass" || key === "weight") {
        const b = body.get(date) ?? { at: String(e.date), weight: null, fat: null };
        b.weight = kg(q, units);
        body.set(date, b);
        continue;
      }
      if (key === "body_fat_percentage") {
        const b = body.get(date) ?? { at: String(e.date), weight: null, fat: null };
        b.fat = percent(q);
        body.set(date, b);
        continue;
      }
      if (SUMMED.has(key)) {
        let v = q;
        if (key === "active_energy" || key === "basal_energy_burned") v = kcal(q, units) ?? q;
        if (key === "walking_running_distance") v = meters(q, units || "km") ?? q;
        if (key === "apple_exercise_time" && (units === "s" || units === "sec")) v = q / 60;
        if (key === "apple_exercise_time" && (units === "hr" || units === "h")) v = q * 60;
        d.sum.set(key, (d.sum.get(key) ?? 0) + v);
      } else {
        addAvg(d, key, key === "blood_oxygen_saturation" ? percent(q) : q);
      }
    }
    for (const e of entries.slice(-3)) raw.push({ kind: `metric:${key}`, record_key: String(e.date ?? ""), record_date: localDay(e.date), payload: e });
  }

  const daily: DailyMetricRow[] = [];
  for (const [date, d] of days) {
    const active = d.sum.get("active_energy") ?? null;
    const basal = d.sum.get("basal_energy_burned") ?? null;
    const hrv = avgOf(d, "heart_rate_variability");
    const row: DailyMetricRow = {
      date,
      source: "apple_health",
      steps: d.sum.has("step_count") ? Math.round(d.sum.get("step_count")!) : null,
      distance_m: d.sum.has("walking_running_distance") ? Math.round(d.sum.get("walking_running_distance")!) : null,
      active_kcal: active != null ? Math.round(active) : null,
      total_kcal: active != null && basal != null ? Math.round(active + basal) : null,
      // Apple "exercise minutes" are minutes at brisk-walk effort or harder.
      intensity_moderate_min: d.sum.has("apple_exercise_time") ? Math.round(d.sum.get("apple_exercise_time")!) : null,
      floors: d.sum.has("flights_climbed") ? Math.round(d.sum.get("flights_climbed")!) : null,
      resting_hr: (() => {
        const v = avgOf(d, "resting_heart_rate");
        return v != null ? Math.round(v) : null;
      })(),
      min_hr: d.min.has("hr") ? Math.round(d.min.get("hr")!) : null,
      max_hr: d.max.has("hr") ? Math.round(d.max.get("hr")!) : null,
      hrv_ms: round1(hrv),
      hrv_method: hrv != null ? "sdnn" : null,
      spo2_avg: round1(avgOf(d, "blood_oxygen_saturation")),
      respiration_avg: round1(avgOf(d, "respiratory_rate")),
    };
    const vo2 = avgOf(d, "vo2_max");
    if (vo2 != null && vo2 >= 10 && vo2 <= 95) row.extras = { vo2max: round1(vo2) };
    const hasAny = Object.entries(row).some(([k, v]) => k !== "date" && k !== "source" && v != null);
    if (hasAny) daily.push(row);
  }

  const bodyRows: BodyRow[] = [];
  for (const [date, b] of body) {
    if (b.weight == null || b.weight < 20 || b.weight > 400) continue;
    bodyRows.push({
      source: "apple_health",
      source_record_id: `day:${date}`,
      measured_at: toInstant(b.at) ?? `${date}T00:00:00Z`,
      date,
      weight_kg: Math.round(b.weight * 100) / 100,
      body_fat_pct: b.fat != null && b.fat >= 2 && b.fat <= 75 ? round1(b.fat) : null,
    });
  }

  const activities: ActivityRow[] = [];
  for (const w of workouts) {
    const a = mapWorkout(w);
    if (a) {
      activities.push(a);
      raw.push({ kind: "workout", record_key: a.source_record_id, record_date: a.local_date, payload: { ...w, route: undefined, heartRateData: undefined, heartRateRecovery: undefined } });
    }
  }

  batch.daily = mergeDaily(daily);
  batch.sleep = [...sleepByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  batch.activities = activities;
  batch.body = bodyRows;
  batch.raw = raw;

  const dates = [...batch.daily.map((d) => d.date), ...batch.sleep.map((s) => s.date), ...activities.map((a) => a.local_date), ...bodyRows.map((b) => b.date)].sort();
  return {
    batch,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    unknownMetrics: [...new Set(unknown)],
    cycle: cycleDaysFrom(cycleSamples),
    water: [...water.entries()].filter(([, ml]) => ml <= 10_000).map(([date, ml]) => ({ date, ml: Math.round(ml) })),
  };
}
