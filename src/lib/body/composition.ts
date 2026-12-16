/**
 * Body composition from smart scales (fat %, muscle, visceral fat, water, BMR…): loading, simple
 * norms, 30-day changes and the block the advice sees. Pure helpers except loadComposition.
 *
 * Bioimpedance scales are rough for one reading (±3–5 percentage points of fat) but fairly
 * consistent day to day, so the app talks about trends (fat mass vs muscle while losing weight)
 * rather than single numbers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../utils/dates";

export interface CompositionPoint {
  id: string;
  source: string;
  date: string;
  measured_at: string;
  weight_kg: number;
  body_fat_pct: number | null;
  muscle_mass_kg: number | null;
  bmi: number | null;
  body_water_pct: number | null;
  visceral_fat: number | null;
  bmr_kcal: number | null;
  bone_mass_kg: number | null;
  protein_pct: number | null;
  skeletal_muscle_kg: number | null;
  metabolic_age: number | null;
  body_score: number | null;
  /** The scale app's own «ideal weight» (Xiaomi: from height only), when it sends one. */
  ideal_weight_kg?: number | null;
}

const COLS =
  "id, source, date, measured_at, weight_kg, body_fat_pct, muscle_mass_kg, bmi, body_water_pct, visceral_fat, bmr_kcal, bone_mass_kg, protein_pct, skeletal_muscle_kg, metabolic_age, body_score, extras";

const n = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Weighings with a scale analysis (body fat at least), oldest first. */
export async function loadComposition(db: SupabaseClient, userId: string, from: string, to: string): Promise<CompositionPoint[]> {
  const { data, error } = await db
    .from("body_measurements")
    .select(COLS)
    .eq("user_id", userId)
    .gte("date", from)
    .lte("date", to)
    .not("weight_kg", "is", null)
    .not("body_fat_pct", "is", null)
    .order("measured_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(`body_measurements: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: String(r.id),
    source: String(r.source),
    date: String(r.date),
    measured_at: String(r.measured_at),
    weight_kg: Number(r.weight_kg),
    body_fat_pct: n(r.body_fat_pct),
    muscle_mass_kg: n(r.muscle_mass_kg),
    bmi: n(r.bmi),
    body_water_pct: n(r.body_water_pct),
    visceral_fat: n(r.visceral_fat),
    bmr_kcal: n(r.bmr_kcal),
    bone_mass_kg: n(r.bone_mass_kg),
    protein_pct: n(r.protein_pct),
    skeletal_muscle_kg: n(r.skeletal_muscle_kg),
    metabolic_age: n(r.metabolic_age),
    body_score: n(r.body_score),
    ideal_weight_kg: n((r.extras as Record<string, unknown> | null)?.ideal_weight_kg),
  }));
}

export type Zone = "low" | "normal" | "high" | "very_high";

/**
 * Healthy body-fat ranges by sex and age (Gallagher et al. 2000, the ranges most scale apps use):
 * [lower bound of normal, upper bound of normal, start of "very high"].
 */
export function fatRange(sex: string | null | undefined, age: number | null | undefined): [number, number, number] | null {
  if (sex !== "male" && sex !== "female") return null;
  const a = age ?? 35;
  if (sex === "male") return a < 40 ? [8, 20, 25] : a < 60 ? [11, 22, 28] : [13, 25, 30];
  return a < 40 ? [21, 33, 39] : a < 60 ? [23, 34, 40] : [24, 36, 42];
}

export function fatZone(pct: number | null, sex: string | null | undefined, age: number | null | undefined): Zone | null {
  const r = fatRange(sex, age);
  if (pct == null || !r) return null;
  return pct < r[0] ? "low" : pct <= r[1] ? "normal" : pct < r[2] ? "high" : "very_high";
}

/** Visceral fat rating of Xiaomi / Tanita scales: 1–9 normal, 10–14 high, 15+ very high. */
export function visceralZone(v: number | null): Zone | null {
  if (v == null) return null;
  return v < 10 ? "normal" : v < 15 ? "high" : "very_high";
}

/** Body water: about 50–65% for men and 45–60% for women counts as normal on these scales. */
export function waterZone(pct: number | null, sex: string | null | undefined): Zone | null {
  if (pct == null || (sex !== "male" && sex !== "female")) return null;
  const [lo, hi] = sex === "male" ? [50, 65] : [45, 60];
  return pct < lo ? "low" : pct <= hi ? "normal" : "high";
}

export const ZONE_LABEL: Record<Zone, string> = { low: "ниже нормы", normal: "норма", high: "выше нормы", very_high: "намного выше нормы" };

// ---------------------------------------------------------------------------
// Range bars for the «Состав тела» card: where the reading sits against the norm
// ---------------------------------------------------------------------------

/** good = the norm, warn = a bit off, bad = far off, neutral = nothing to fix. */
export type Tone = "good" | "warn" | "bad" | "neutral";

export interface Gauge {
  /** Ends of the bar and its colored parts, in the reading's own units. */
  min: number;
  max: number;
  bands: { from: number; to: number; tone: Tone }[];
  /** Where the marker goes (clamped to the bar). */
  at: number;
  /** «выше нормы», «больше, чем у 8 из 10 мужчин»… and its color. */
  status: string;
  tone: Tone;
  /** «норма 8–20%», «с учётом роста»… */
  norm: string;
}

export const dec = (v: number, digits = 1) => String(Math.round(v * 10 ** digits) / 10 ** digits).replace(".", ",");

export function gauge(min: number, max: number, cuts: { to: number; tone: Tone }[], value: number, status: string, tone: Tone, norm: string): Gauge {
  const bands: Gauge["bands"] = [];
  let from = min;
  for (const c of cuts) {
    const to = Math.min(c.to, max);
    if (to > from) bands.push({ from, to, tone: c.tone });
    from = to;
  }
  if (from < max) bands.push({ from, to: max, tone: cuts.at(-1)?.tone ?? "neutral" });
  return { min, max, bands, at: Math.min(max, Math.max(min, value)), status, tone, norm };
}

const ZONE_TONE: Record<Zone, Tone> = { low: "warn", normal: "good", high: "warn", very_high: "bad" };
const STATUS: Record<Zone, string> = { low: "ниже нормы", normal: "в норме", high: "выше нормы", very_high: "намного выше нормы" };

/** Body fat %: low · normal · high · very high for the person's sex and age (Gallagher 2000). */
export function fatGauge(pct: number | null, sex: string | null | undefined, age: number | null | undefined): Gauge | null {
  const r = fatRange(sex, age);
  const z = fatZone(pct, sex, age);
  if (pct == null || !r || !z) return null;
  const [lo, hi, vh] = r;
  return gauge(lo - 6, vh + 10, [{ to: lo, tone: "warn" }, { to: hi, tone: "good" }, { to: vh, tone: "warn" }, { to: Infinity, tone: "bad" }], pct, STATUS[z], ZONE_TONE[z], `норма ${lo}–${hi}%`);
}

/** The top of the normal visceral fat level: 10 on the scale ≈ 100 cm² on CT/MRI, where risk starts. */
export const VISCERAL_NORM_MAX = 9;

/**
 * Visceral fat level of the scale: 1–9 normal, 10–14 high, 15+ very high (Tanita, Omron, Mi Fit).
 * One level is about 10 cm² of visceral fat on an MRI cut; 100 cm² is where the Japanese obesity
 * criteria put the start of metabolic risk. «Выше нормы на 1» tells how far the goal is.
 */
export function visceralGauge(v: number | null): Gauge | null {
  const z = visceralZone(v);
  if (v == null || !z) return null;
  const status = z === "high" ? `выше нормы на ${dec(v - VISCERAL_NORM_MAX)}` : STATUS[z];
  return gauge(1, 20, [{ to: 9.5, tone: "good" }, { to: 14.5, tone: "warn" }, { to: Infinity, tone: "bad" }], v, status, ZONE_TONE[z], `норма до ${VISCERAL_NORM_MAX}`);
}

export interface ChangeSince {
  before: number;
  now: number;
  beforeDate: string;
  /** month: against a reading about a month ago; first: against the first reading (less than a month of data). */
  span: "month" | "first";
}

/**
 * The latest reading against the one about `days` days ago (the last reading on or before that
 * day, at most `days` more back), or against the first reading when there is less history (at
 * least a week). Whole readings, not averages: the tile shows the same number as the latest one.
 */
export function changeSince(points: Array<{ date: string; value: number }>, today: string, days = 30): ChangeSince | null {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const now = sorted.at(-1);
  if (!now) return null;
  const cut = addDays(today, -days);
  const base = sorted.filter((p) => p.date <= cut && p.date >= addDays(cut, -days)).at(-1);
  if (base) return { before: base.value, now: now.value, beforeDate: base.date, span: "month" };
  const first = sorted[0];
  if (first.date > cut && first.date <= addDays(now.date, -7)) return { before: first.value, now: now.value, beforeDate: first.date, span: "first" };
  return null;
}

/** Body water %: low is the only side worth a word (more water usually means more muscle). */
export function waterGauge(pct: number | null, sex: string | null | undefined): Gauge | null {
  const z = waterZone(pct, sex);
  if (pct == null || !z) return null;
  const [lo, hi] = sex === "male" ? [50, 65] : [45, 60];
  return gauge(lo - 10, hi + 10, [{ to: lo, tone: "warn" }, { to: hi, tone: "good" }, { to: Infinity, tone: "neutral" }], pct, STATUS[z], z === "low" ? "warn" : z === "normal" ? "good" : "neutral", `норма ${lo}–${hi}%`);
}

/** Protein share of body weight, as the scale estimates it: 16–20% normal, more is fine. */
export function proteinGauge(pct: number | null): Gauge | null {
  if (pct == null) return null;
  const z: Zone = pct < 16 ? "low" : pct <= 20 ? "normal" : "high";
  return gauge(6, 26, [{ to: 16, tone: "warn" }, { to: Infinity, tone: "good" }], pct, z === "high" ? "выше нормы, это хорошо" : STATUS[z], z === "low" ? "warn" : "good", "норма 16–20%");
}

/**
 * Fat-free mass index (fat-free mass / height²) percentiles of adults aged 25–69 with a BMI of
 * 18.5–30, measured by bioimpedance (NHANES III; Kudsk et al., JPEN 2017, table 1). Dividing by
 * height² compares people of different height fairly, which BMI can't do for muscle.
 */
const FFMI_PCT: Record<"male" | "female", [number, number][]> = {
  male: [[10, 16.807], [25, 17.891], [50, 19.16], [75, 20.378], [90, 21.428], [95, 22.013]],
  female: [[10, 14.444], [25, 15.11], [50, 15.962], [75, 16.868], [90, 17.663], [95, 18.162]],
};

/** Percentile (5–97) of the person's fat-free mass index among adults of the same sex. */
export function musclePercentile(fatFreeKg: number, heightCm: number | null | undefined, sex: string | null | undefined): number | null {
  const h = Number(heightCm);
  if ((sex !== "male" && sex !== "female") || !Number.isFinite(h) || h < 120 || fatFreeKg <= 0) return null;
  const ffmi = fatFreeKg / (h / 100) ** 2;
  const t = FFMI_PCT[sex];
  if (ffmi <= t[0][1]) return Math.max(5, 10 - ((t[0][1] - ffmi) / (t[1][1] - t[0][1])) * 15);
  for (let i = 1; i < t.length; i++) {
    const [p0, v0] = t[i - 1];
    const [p1, v1] = t[i];
    if (ffmi <= v1) return p0 + ((ffmi - v0) / (v1 - v0)) * (p1 - p0);
  }
  return 97;
}

/** Muscle against other people of the same sex, height taken into account. */
export function muscleGauge(weightKg: number, fatPct: number | null, heightCm: number | null | undefined, sex: string | null | undefined): Gauge | null {
  if (fatPct == null) return null;
  const p = musclePercentile(weightKg * (1 - fatPct / 100), heightCm, sex);
  if (p == null) return null;
  const who = sex === "male" ? "мужчин" : "женщин";
  const tenths = Math.min(9, Math.floor(p / 10));
  const [status, tone]: [string, Tone] =
    p >= 60 ? [`больше, чем у ${tenths} из 10 ${who}`, "good"] : p >= 40 ? [`как у большинства ${who}`, "good"] : p >= 10 ? ["меньше среднего", "neutral"] : ["мало", "warn"];
  return gauge(0, 100, [{ to: 10, tone: "warn" }, { to: 40, tone: "neutral" }, { to: Infinity, tone: "good" }], p, status, tone, "с учётом роста");
}

// ---------------------------------------------------------------------------
// Healthy weight from the person's own muscle
// ---------------------------------------------------------------------------

export interface HealthyWeight {
  /** Weight range with today's fat-free mass and a healthy fat %: [lo, hi] kg, rounded inwards. */
  lo: number;
  hi: number;
  /** The fat % the ends stand for: the middle and the top of the healthy range. */
  fatLo: number;
  fatHi: number;
  fatFreeKg: number;
}

/**
 * The weight at which body fat is healthy while the muscle (all fat-free mass) stays as it is:
 * fat-free mass / (1 − fat %). The range runs from the middle of the healthy fat range to its
 * top. BMI-based «ideal weights» (the scale's own 70 kg for 180 cm) assume an average amount of
 * muscle, so they are far too low for muscular people.
 */
export function healthyWeightRange(weightKg: number, fatPct: number | null, sex: string | null | undefined, age: number | null | undefined): HealthyWeight | null {
  const r = fatRange(sex, age);
  if (fatPct == null || !r || weightKg <= 0) return null;
  const fatFreeKg = weightKg * (1 - fatPct / 100);
  const fatLo = Math.round((r[0] + r[1]) / 2);
  const fatHi = r[1];
  const lo = Math.ceil(fatFreeKg / (1 - fatLo / 100));
  const hi = Math.floor(fatFreeKg / (1 - fatHi / 100));
  return { lo: Math.min(lo, hi), hi, fatLo, fatHi, fatFreeKg: r1(fatFreeKg)! };
}

export interface HealthyWeightText {
  /** «Сейчас 94,3 кг — на 9 кг больше.» */
  now: string;
  nowTone: Tone;
  /** About the weight goal, when there is one. */
  goal: string | null;
  /** Why the scale's own number is lower, when it sends one. */
  scale: string | null;
}

/** Plain words for the healthy-weight block (decimal comma, no abbreviations). */
export function healthyWeightText(h: HealthyWeight, weightKg: number, fatPct: number, sex: string | null | undefined, age: number | null | undefined, goalKg: number | null, scaleIdealKg: number | null): HealthyWeightText {
  const z = fatZone(fatPct, sex, age);
  const over = weightKg - h.hi;
  let now: string;
  let nowTone: Tone;
  if (z === "low") {
    now = `Сейчас ${dec(weightKg)} кг: жира меньше нормы, худеть не нужно.`;
    nowTone = "warn";
  } else if (over >= 1) {
    now = `Сейчас ${dec(weightKg)} кг — на ${Math.round(over)} кг выше здорового веса.`;
    nowTone = "warn";
  } else {
    now = `Сейчас ${dec(weightKg)} кг — это здоровый вес.`;
    nowTone = "good";
  }

  let goal: string | null = null;
  if (goalKg != null && goalKg > 0) {
    const g = `${dec(goalKg)} кг`;
    const fatAtGoal = 100 * (1 - h.fatFreeKg / goalKg);
    const low = fatRange(sex, age)?.[0] ?? 0;
    if (goalKg >= h.lo - 0.5 && goalKg <= h.hi + 0.5) goal = `Ваша цель ${g} — как раз в этом диапазоне.`;
    else if (goalKg < h.lo) goal = fatAtGoal < low ? `Ваша цель ${g} слишком низкая для ваших мышц: так будут уходить мышцы, а не жир.` : `Ваша цель ${g} — спортивная форма: жира будет около ${Math.round(fatAtGoal)}%.`;
    else if (weightKg > goalKg) goal = `Ваша цель ${g} — хороший первый шаг к здоровому весу.`;
  }

  const scale =
    scaleIdealKg != null && scaleIdealKg < h.lo - 3
      ? `Весы советуют ${dec(scaleIdealKg)} кг: они считают только по росту и не видят мышцы.`
      : null;
  return { now, nowTone, goal, scale };
}

const fatKg = (p: CompositionPoint) => (p.body_fat_pct != null ? (p.weight_kg * p.body_fat_pct) / 100 : null);
const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

/** Average of the weighings in the last `days` days ending at `end` (smooths daily noise). */
function windowAvg(points: CompositionPoint[], end: string, days: number, pick: (p: CompositionPoint) => number | null): number | null {
  const from = addDays(end, -(days - 1));
  const vals = points.filter((p) => p.date >= from && p.date <= end).map(pick).filter((v): v is number => v != null);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

export interface CompositionChange {
  days: number;
  weight_kg: number | null;
  fat_kg: number | null;
  fat_pct: number | null;
  muscle_kg: number | null;
}

/**
 * Change over `days` days: the last week's average against the week ending `days` days earlier.
 * Null when one of the two windows has no weighing.
 */
export function compositionChange(points: CompositionPoint[], today: string, days = 30): CompositionChange | null {
  const prevEnd = addDays(today, -days);
  const diff = (pick: (p: CompositionPoint) => number | null) => {
    const now = windowAvg(points, today, 7, pick);
    const before = windowAvg(points, prevEnd, 7, pick);
    return now != null && before != null ? r1(now - before) : null;
  };
  const weight = diff((p) => p.weight_kg);
  if (weight == null) return null;
  return { days, weight_kg: weight, fat_kg: diff(fatKg), fat_pct: diff((p) => p.body_fat_pct), muscle_kg: diff((p) => p.muscle_mass_kg) };
}

/** The scale's own reading (with the full analysis) beats a copy that went through another app. */
const richness = (p: { source: string; body_fat_pct: number | null }) => (p.source === "xiaomi" ? 2 : 0) + (p.body_fat_pct != null ? 1 : 0);

/** Two readings from one device or app this close together: the later corrects the earlier. */
const CORRECTION_MS = 10 * 60_000;

/**
 * Hides the same weighing arriving twice (the scale app also writes it to Apple Health or Garmin):
 * within 15 minutes and 0.3 kg, the reading with the scale analysis wins. Within 10 minutes from
 * the same source, the later reading replaces the earlier: a typo fixed in Garmin Connect
 * (88 kg, then 94 kg a minute later) or stepping on the scale again. Entries made in this app
 * stay, since the person can delete them.
 */
export function dedupeWeighings<T extends { source: string; measured_at: string; weight_kg: number; body_fat_pct: number | null }>(points: T[]): T[] {
  const sorted = [...points].sort((a, b) => a.measured_at.localeCompare(b.measured_at));
  const keep: T[] = [];
  for (const p of sorted) {
    let fixed = -1;
    for (let i = keep.length - 1; i >= 0 && fixed < 0; i--) {
      const k = keep[i];
      if (p.source !== "manual" && k.source === p.source && Date.parse(p.measured_at) - Date.parse(k.measured_at) <= CORRECTION_MS) fixed = i;
    }
    if (fixed >= 0) {
      keep[fixed] = p;
      continue;
    }
    const twin = keep.findIndex(
      (k) => k.source !== p.source && k.source !== "manual" && p.source !== "manual" && Math.abs(Date.parse(k.measured_at) - Date.parse(p.measured_at)) <= 15 * 60_000 && Math.abs(k.weight_kg - p.weight_kg) <= 0.3,
    );
    if (twin < 0) keep.push(p);
    else if (richness(p) > richness(keep[twin])) keep[twin] = p;
  }
  return keep;
}

/** The advice block: latest analysis, zones and the 30-day change (null without scale data). */
export function compositionForPrompt(points: CompositionPoint[], today: string, sex: string | null | undefined, age: number | null | undefined, heightCm?: number | null) {
  const latest = points.at(-1);
  if (!latest || latest.date < addDays(today, -45)) return null;
  const change = compositionChange(points, today, 30);
  const healthy = healthyWeightRange(latest.weight_kg, latest.body_fat_pct, sex, age);
  const musclePct = latest.body_fat_pct != null ? musclePercentile(latest.weight_kg * (1 - latest.body_fat_pct / 100), heightCm, sex) : null;
  return {
    date: latest.date,
    days_ago: Math.round((Date.parse(today) - Date.parse(latest.date)) / 86_400_000),
    weight_kg: latest.weight_kg,
    fat_pct: latest.body_fat_pct,
    fat_kg: r1(fatKg(latest)),
    fat_zone: fatZone(latest.body_fat_pct, sex, age),
    muscle_kg: latest.muscle_mass_kg,
    skeletal_muscle_kg: latest.skeletal_muscle_kg,
    visceral_fat: latest.visceral_fat,
    visceral_zone: visceralZone(latest.visceral_fat),
    water_pct: latest.body_water_pct,
    protein_pct: latest.protein_pct,
    bmr_kcal_scale: latest.bmr_kcal,
    metabolic_age_scale: latest.metabolic_age,
    healthy_weight_kg: healthy ? { from: healthy.lo, to: healthy.hi } : null,
    muscle_percentile: musclePct != null ? Math.round(musclePct) : null,
    change_30d: change,
    weighings_30d: points.filter((p) => p.date > addDays(today, -30)).length,
  };
}
