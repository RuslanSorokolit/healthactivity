/**
 * Turns stored tracker data into body-age inputs for any date (a trailing 28-day window),
 * and a daily series for the trend. Pure: callers load the data.
 */
import type { DayRecord } from "../data/days";
import { addDays } from "../utils/dates";
import { mean, round, stdev } from "../utils/num";
import {
  PA_DEFAULT,
  computeBodyAge,
  paIndexFromAnswer,
  paIndexOf,
  type BodyAgeInput,
  type BodyAgeResult,
  type ExerciseDay,
  type Sex,
} from "./model";

export const WINDOW_DAYS = 28;
/** A watch VO2max older than this is not used. */
const VO2_MAX_AGE_DAYS = 180;
const WEIGHT_MAX_AGE_DAYS = 180;
/** A smart-scale fat reading older than this is not used (the body then falls back to BMI). */
const COMPOSITION_MAX_AGE_DAYS = 60;

export interface BodyAgeProfile {
  sex: string | null;
  birth_year: number | null;
  height_cm: number | null;
  /** Questionnaire answer «how often do you train» (none, 1-2, 3-4, 5+), when the account has it. */
  training_freq?: string | null;
}

export interface BodyAgeActivity {
  local_date: string;
  type: string;
  duration_s?: number | null;
  avg_hr?: number | null;
  aerobic_te?: number | null;
  anaerobic_te?: number | null;
}

export interface BodyAgeData {
  profile: BodyAgeProfile;
  /** Merged days, sorted by date. */
  days: DayRecord[];
  activities: BodyAgeActivity[];
  /** Weighings, sorted by time (waist when it was measured; fat and visceral fat from smart scales). */
  weights: Array<{ date: string; weight_kg: number | null; waist_cm: number | null; body_fat_pct?: number | null; visceral_fat?: number | null }>;
  /** Private alcohol log; null when the person does not keep one. */
  drinks: Array<{ date: string; std_drinks: number }> | null;
}

const LIGHT_TYPES = new Set(["walk", "mobility", "other"]);
const STRENGTH_TYPES = new Set(["strength", "hiit"]);

/** How hard a workout was, from its average pulse against the age-predicted maximum (Tanaka). */
export function workoutIntensity(a: BodyAgeActivity, hrMax: number): 0 | 5 | 10 {
  if ((a.anaerobic_te ?? 0) >= 3) return 10;
  let level: 0 | 5 | 10;
  if (a.avg_hr != null && a.avg_hr > 0) {
    const p = a.avg_hr / hrMax;
    level = p >= 0.84 ? 10 : p >= 0.64 ? 5 : 0;
  } else if (a.aerobic_te != null && a.aerobic_te > 0) {
    level = a.aerobic_te >= 4 ? 10 : a.aerobic_te >= 2 ? 5 : 0;
  } else {
    level = LIGHT_TYPES.has(a.type) ? 0 : 5;
  }
  // Strength work rarely lifts the average pulse, but it is real exercise.
  if (STRENGTH_TYPES.has(a.type) && level < 5) level = 5;
  return level;
}

/** Minutes after noon, so a night 23:30 → 07:00 has no midnight jump. */
function noonMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return (h * 60 + m - 720 + 1440) % 1440;
}

/** The middle of the night in minutes after noon. */
export function midSleep(bed: string | null | undefined, wake: string | null | undefined): number | null {
  const b = noonMinutes(bed);
  let w = noonMinutes(wake);
  if (b == null || w == null) return null;
  if (w <= b) w += 1440;
  return ((b + w) / 2) % 1440;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function sexOf(v: string | null): Sex | null {
  return v === "male" || v === "female" ? v : null;
}

/** Inputs on `date` from the 28 days that end on it. `byDate` must index data.days. */
function inputOn(data: BodyAgeData, date: string, byDate: Map<string, DayRecord>): BodyAgeInput {
  const from = addDays(date, -(WINDOW_DAYS - 1));
  const window: DayRecord[] = [];
  for (let d = from; d <= date; d = addDays(d, 1)) {
    const day = byDate.get(d);
    if (day) window.push(day);
  }
  // Steps and exercise minutes of the day itself may still be growing: they come from the days before.
  const done = window.filter((d) => d.date < date);
  const covered = window.filter((d) => (d.steps ?? 0) > 0 || d.resting_hr != null || d.sleep != null);

  const rhrs = window.map((d) => d.resting_hr).filter((v): v is number => v != null && v > 25);
  const steps = done.map((d) => d.steps).filter((v): v is number => v != null && v >= 1000);
  const nights = window.map((d) => d.sleep).filter((s) => s != null && (s.total_min ?? 0) >= 180);
  const mids = nights.map((s) => midSleep(s!.bedtime_local, s!.wake_local)).filter((v): v is number => v != null);
  const hrvs = window.map((d) => d.hrv_ms).filter((v): v is number => v != null && v > 0);

  // Exercise: recorded workouts; without any, days with vigorous minutes (or 30+ exercise minutes).
  const age = data.profile.birth_year ? Number(date.slice(0, 4)) - data.profile.birth_year : 40;
  const hrMax = 208 - 0.7 * age;
  const acts = data.activities.filter((a) => a.local_date >= from && a.local_date < date && (a.duration_s ?? 0) >= 600);
  const exercise = new Map<string, ExerciseDay>();
  if (acts.length) {
    for (const a of acts) {
      const level = workoutIntensity(a, hrMax);
      if (level === 0) continue;
      const prev = exercise.get(a.local_date);
      const minutes = (a.duration_s ?? 0) / 60;
      exercise.set(a.local_date, {
        date: a.local_date,
        minutes: (prev?.minutes ?? 0) + minutes,
        intensity: Math.max(prev?.intensity ?? 0, level) as 0 | 5 | 10,
      });
    }
  } else {
    for (const d of done) {
      const vig = d.intensity_vigorous_min;
      const mod = d.intensity_moderate_min ?? 0;
      if (vig != null && vig >= 10) exercise.set(d.date, { date: d.date, minutes: vig + mod, intensity: 5 });
      else if (vig == null && mod >= 30) exercise.set(d.date, { date: d.date, minutes: mod, intensity: 5 });
    }
  }
  const coverage = covered.length;
  let pa: BodyAgeInput["pa"];
  if (coverage >= 10) {
    const p = paIndexOf([...exercise.values()], done.filter((d) => (d.steps ?? 0) > 0 || d.resting_hr != null || d.sleep != null).length);
    pa = { index: p.index, source: "watch", perWeek: p.perWeek, minutes: p.minutes, hardShare: p.hardShare };
  } else {
    const answer = paIndexFromAnswer(data.profile.training_freq);
    pa = { index: answer ?? PA_DEFAULT, source: answer != null ? "answer" : "default", perWeek: null, minutes: null, hardShare: 0 };
  }

  // The newest weight and waist, and the newest watch VO2max.
  const weightFrom = addDays(date, -WEIGHT_MAX_AGE_DAYS);
  const compFrom = addDays(date, -COMPOSITION_MAX_AGE_DAYS);
  let weightKg: number | null = null;
  let waistCm: number | null = null;
  let composition: BodyAgeInput["composition"] = null;
  for (const w of data.weights) {
    if (w.date > date || w.date < weightFrom) continue;
    if (w.weight_kg != null) weightKg = w.weight_kg;
    if (w.waist_cm != null) waistCm = w.waist_cm;
    const fat = w.body_fat_pct;
    if (w.weight_kg != null && w.date >= compFrom && fat != null && fat >= 3 && fat <= 60) {
      const v = w.visceral_fat;
      composition = { fatPct: fat, visceral: v != null && v >= 1 && v <= 60 ? v : null, date: w.date };
    }
  }
  let vo2: BodyAgeInput["vo2"] = null;
  const vo2From = addDays(date, -VO2_MAX_AGE_DAYS);
  for (let i = data.days.length - 1; i >= 0; i--) {
    const d = data.days[i];
    if (d.date > date) continue;
    if (d.date < vo2From) break;
    if (d.vo2max != null) {
      vo2 = { value: d.vo2max, source: d.vo2max_source ?? "watch", date: d.date };
      break;
    }
  }

  let alcohol: BodyAgeInput["alcohol"] = null;
  if (data.drinks) {
    const first = data.drinks.reduce<string | null>((m, x) => (m == null || x.date < m ? x.date : m), null);
    if (first && first <= date) {
      const start = first > from ? first : from;
      const days = Math.max(7, Math.round((Date.parse(date) - Date.parse(start)) / 86_400_000) + 1);
      const std = data.drinks.filter((x) => x.date >= start && x.date <= date).reduce((s, x) => s + x.std_drinks, 0);
      alcohol = { gramsWeek: round((std * 10 * 7) / days, 1) };
    }
  }

  return {
    date,
    sex: sexOf(data.profile.sex),
    birthYear: data.profile.birth_year,
    heightCm: data.profile.height_cm != null ? Number(data.profile.height_cm) : null,
    weightKg,
    waistCm,
    composition,
    vo2,
    rhr: rhrs.length >= 2 ? { value: round(median(rhrs)!, 1), days: rhrs.length } : null,
    steps: steps.length ? { value: Math.round(median(steps)!), days: steps.length } : null,
    sleep: nights.length ? { hours: round(mean(nights.map((s) => s!.total_min!))! / 60, 2), nights: nights.length } : null,
    rhythm: mids.length >= 2 ? { sdMin: Math.round(stdev(mids)!), nights: mids.length } : null,
    pa,
    alcohol,
    hrv: hrvs.length >= 3 ? { value: round(mean(hrvs)!, 1), method: null, days: hrvs.length } : null,
    coverageDays: coverage,
  };
}

export function indexDays(days: DayRecord[]): Map<string, DayRecord> {
  return new Map(days.map((d) => [d.date, d]));
}

export function bodyAgeInputOn(data: BodyAgeData, date: string, byDate = indexDays(data.days)): BodyAgeInput {
  return inputOn(data, date, byDate);
}

export interface SeriesPoint {
  date: string;
  bodyAge: number;
  chronological: number;
  delta: number;
  uncertainty: number;
  preliminary: boolean;
}

/**
 * Body age for every `step`-th day from `from` to `to` (only days whose window has a week of data),
 * always including `to`.
 */
export function bodyAgeSeries(data: BodyAgeData, from: string, to: string, step = 1): SeriesPoint[] {
  const byDate = indexDays(data.days);
  const out: SeriesPoint[] = [];
  const dates: string[] = [];
  for (let d = to; d >= from; d = addDays(d, -step)) dates.unshift(d);
  for (const date of dates) {
    const input = inputOn(data, date, byDate);
    if (input.coverageDays < 7) continue;
    const r: BodyAgeResult | null = computeBodyAge(input);
    if (!r) continue;
    out.push({ date, bodyAge: r.bodyAge, chronological: r.chronological, delta: r.delta, uncertainty: r.uncertainty, preliminary: r.preliminary });
  }
  return out;
}
