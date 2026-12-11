/**
 * «Возраст тела»: what age a person's body corresponds to. Pure: callers collect the inputs.
 *
 * The number is a risk-equivalent age, the approach WHOOP Age and "heart age" calculators use:
 * every factor shifts the risk of dying in the coming years by a hazard ratio taken from large
 * cohort studies, and that ratio is turned into years of ageing with the Gompertz law
 * (adult mortality roughly doubles every 8 years, so years = ln(HR) / 0.087). The factors and
 * their sources:
 *
 * - Cardio fitness (VO2max). Measured by the watch when it has a fresh value; otherwise the
 *   NTNU non-exercise estimate from the HUNT study (Nes et al., Med Sci Sports Exerc 2011),
 *   which uses age, sex, BMI or waist, resting heart rate and a physical activity index.
 *   Compared with the mean of healthy people of the same age and sex (HUNT3, Loe et al.,
 *   PLoS One 2013) at 13% lower mortality per 1 MET = 3.5 ml/kg/min (Kodama et al., JAMA 2009).
 * - Resting heart rate on top of fitness: HR 1.16 per 10 bpm (Jensen et al., Heart 2013).
 * - Body: BMI above 25 or waist-to-height ratio above 0.5, attenuated because fitness carries
 *   part of the risk (Global BMI Mortality Collaboration, Lancet 2016; "fat but fit" data).
 *   With a smart scale (bioimpedance) the body fat % replaces BMI: it is turned into the BMI a
 *   person of that age and sex typically has at that fat % (Deurenberg et al., Br J Nutr 1991:
 *   fat% = 1.2·BMI + 0.23·age − 10.8·male − 5.4) and counted on the same curve, so muscle no
 *   longer looks like fat and "normal weight, high fat" is no longer missed. Visceral fat above
 *   the scale's normal 1–9 adds a little on top (HR 1.17 per SD, Jayedi et al., Int J Obes 2022;
 *   halved for its overlap with total fat). Very low fat costs a little (the J-shaped curve).
 * - Daily steps: per doubling HR 0.80 (attenuated from Paluch et al., Lancet Public Health 2022).
 * - Sleep duration: short sleep RR 1.12, long RR 1.30 (Cappuccio et al., Sleep 2010).
 * - Sleep regularity (Windred et al., Sleep 2024), proxied by the spread of the mid-sleep time.
 * - Alcohol from the private log: life years lost by grams a week (Wood et al., Lancet 2018).
 *
 * It is an estimate for motivation and trends, not a diagnosis. The page says so.
 */
import { addDays, daysBetween } from "../utils/dates";
import { clamp, round } from "../utils/num";

export type Sex = "male" | "female";

/** Gompertz slope of adult all-cause mortality, per year (doubling about every 8 years). */
export const GOMPERTZ = 0.087;
export const yearsOfHazard = (hr: number) => Math.log(hr) / GOMPERTZ;

/** HUNT3 healthy reference (Loe 2013), a straight line through the 10-year age-band means. */
const VO2_REF: Record<Sex, { at50: number; slope: number }> = {
  male: { at50: 44.63, slope: 0.371 },
  female: { at50: 35.87, slope: 0.298 },
};

/** Mean VO2max of healthy people of this age and sex, ml/kg/min. */
export function vo2Reference(age: number, sex: Sex): number {
  const r = VO2_REF[sex];
  return r.at50 - r.slope * (age - 50);
}

/** The age whose healthy mean equals this VO2max ("fitness age" in the NTNU sense). */
export function fitnessAgeOf(vo2: number, sex: Sex): number {
  const r = VO2_REF[sex];
  return clamp(50 + (r.at50 - vo2) / r.slope, 18, 90);
}

/** 13% lower mortality per 1 MET (3.5 ml/kg/min) → years per 1 ml/kg/min. */
export const YEARS_PER_VO2 = -Math.log(0.87) / 3.5 / GOMPERTZ;

// ---------------------------------------------------------------------------
// NTNU non-exercise VO2max estimate (Nes et al. 2011)
// ---------------------------------------------------------------------------

const NTNU = {
  bmi: {
    male: { c: 92.05, age: 0.327, body: 0.933, rhr: 0.167, pa: 0.257 },
    female: { c: 70.77, age: 0.244, body: 0.749, rhr: 0.107, pa: 0.213 },
  },
  waist: {
    male: { c: 100.27, age: 0.296, body: 0.369, rhr: 0.155, pa: 0.226 },
    female: { c: 74.74, age: 0.247, body: 0.259, rhr: 0.114, pa: 0.198 },
  },
} as const;

export interface Vo2Estimate {
  value: number;
  method: "bmi" | "waist";
  /** ml/kg/min that each input adds or takes away against a typical person (for the explanation). */
  parts: { body: number; rhr: number; pa: number };
}

/** Typical values the explanation compares with: «what if you had a usual weight, pulse and training». */
export const TYPICAL = { bmi: 24, waist: { male: 88, female: 76 }, rhr: 62, pa: 8.5 } as const;

export function estimateVo2(o: { sex: Sex; age: number; bmi: number | null; waistCm: number | null; rhr: number; pa: number }): Vo2Estimate | null {
  const method = o.waistCm != null ? "waist" : o.bmi != null ? "bmi" : null;
  if (!method) return null;
  const k = NTNU[method][o.sex];
  const body = method === "waist" ? o.waistCm! : o.bmi!;
  const value = k.c - k.age * o.age - k.body * body - k.rhr * o.rhr + k.pa * o.pa;
  const typicalBody = method === "waist" ? TYPICAL.waist[o.sex] : TYPICAL.bmi;
  return {
    value: round(value, 1),
    method,
    parts: {
      body: -k.body * (body - typicalBody),
      rhr: -k.rhr * (o.rhr - TYPICAL.rhr),
      pa: k.pa * (o.pa - TYPICAL.pa),
    },
  };
}

// ---------------------------------------------------------------------------
// Physical activity index (HUNT questionnaire, scored from watch workouts)
// ---------------------------------------------------------------------------

/** One day with exercise: total minutes and how hard (0 light, 5 sweat and heavy breathing, 10 near exhaustion). */
export interface ExerciseDay {
  date: string;
  minutes: number;
  intensity: 0 | 5 | 10;
}

export interface PaIndex {
  index: number;
  /** Days a week with exercise that makes you sweat. */
  perWeek: number;
  /** Typical length of those sessions, minutes. */
  minutes: number | null;
  /** Share of hard sessions (near exhaustion). */
  hardShare: number;
}

/** Piecewise-linear interpolation through (x, y) points sorted by x. */
function interp(x: number, pts: Array<[number, number]>): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x0, y0] = pts[i - 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
  }
  return pts[pts.length - 1][1];
}

/**
 * HUNT activity index: frequency (never/less than weekly 0, once a week 1, 2–3 times 2,
 * almost every day 3) + intensity (sweat 5, near exhaustion 10) + duration (under 30 min 1,
 * 30+ min 1.5). Exercise without sweating counts as no exercise (index 0). Small transitions
 * between the categories keep the trend from jumping when one workout enters or leaves the window.
 */
export function paIndexOf(days: ExerciseDay[], coverageDays: number): PaIndex {
  const sweat = days.filter((d) => d.intensity >= 5 && d.minutes >= 10);
  const weeks = Math.max(coverageDays, 7) / 7;
  const perWeek = sweat.length / weeks;
  if (!sweat.length) return { index: 0, perWeek: 0, minutes: null, hardShare: 0 };
  const freq = interp(perWeek, [[0, 0], [0.6, 0], [1, 1], [1.6, 1], [2, 2], [3.5, 2], [4.5, 3]]);
  const hardShare = sweat.filter((d) => d.intensity === 10).length / sweat.length;
  const intensity = 5 + 5 * clamp((hardShare - 0.25) / 0.5, 0, 1);
  const mins = sweat.map((d) => d.minutes).sort((a, b) => a - b);
  const minutes = mins[Math.floor(mins.length / 2)];
  const duration = 1 + 0.5 * clamp((minutes - 20) / 10, 0, 1);
  let index = freq + intensity + duration;
  // Less than one session in two weeks: fade in, so a single workout does not add 6 points at once.
  if (perWeek < 0.5) index *= perWeek / 0.5;
  return { index: round(index, 2), perWeek: round(perWeek, 2), minutes, hardShare: round(hardShare, 2) };
}

/** The questionnaire answer «how often do you train», used until the watch has 10+ days. */
export function paIndexFromAnswer(freq: string | null | undefined): number | null {
  switch (freq) {
    case "none":
      return 0;
    case "1-2":
      return 1 + 5 + 1.5;
    case "3-4":
      return 2 + 5 + 1.5;
    case "5+":
      return 3 + 5 + 1.5;
    default:
      return null;
  }
}

/** Until we know: «some exercise, less than weekly with a sweat». */
export const PA_DEFAULT = 6.5;

// ---------------------------------------------------------------------------
// Factors
// ---------------------------------------------------------------------------

export type FactorKey = "fitness" | "rhr" | "body" | "steps" | "sleep" | "rhythm" | "alcohol";
export const FACTOR_KEYS: FactorKey[] = ["fitness", "rhr", "body", "steps", "sleep", "rhythm", "alcohol"];

/** Resting pulse on top of fitness: HR 1.16 per 10 bpm, neutral at 60. */
export function rhrYears(rhr: number): number {
  return clamp((yearsOfHazard(1.16) / 10) * (rhr - 60), -1.5, 4);
}

/** BMI: neutral 18.5–25; above 25 HR ≈1.20 per 5 units (attenuated by fitness); underweight also costs. */
export function bmiYears(bmi: number): number {
  if (bmi > 25) return clamp((yearsOfHazard(1.2) / 5) * (bmi - 25), 0, 5);
  if (bmi < 18.5) return clamp(0.6 * (18.5 - bmi), 0, 3);
  return 0;
}

/** Waist-to-height ratio: neutral up to 0.5 («keep your waist under half your height»). */
export function whtrYears(ratio: number): number {
  return ratio > 0.5 ? clamp(21 * (ratio - 0.5), 0, 5) : 0;
}

/** Healthy body fat % for sex and age (Gallagher et al., Am J Clin Nutr 2000): [low, upper normal]. */
export function fatNorm(sex: Sex, age: number): [number, number] {
  if (sex === "male") return age < 40 ? [8, 20] : age < 60 ? [11, 22] : [13, 25];
  return age < 40 ? [21, 33] : age < 60 ? [23, 34] : [24, 36];
}

/** The BMI a person of this age and sex typically has at this body fat % (Deurenberg 1991, inverted). */
export function bmiEquivalent(fatPct: number, age: number, sex: Sex): number {
  return (fatPct - 0.23 * age + (sex === "male" ? 10.8 : 0) + 5.4) / 1.2;
}

/** Body fat % from a smart scale, counted on the BMI curve; very low fat costs a little. */
export function fatYears(fatPct: number, age: number, sex: Sex): number {
  const eq = bmiEquivalent(fatPct, age, sex);
  if (eq > 25) return bmiYears(eq);
  const [low] = fatNorm(sex, age);
  return fatPct < low ? clamp(0.3 * (low - fatPct), 0, 2) : 0;
}

/** Visceral fat level of the scale: 1–9 normal; above that +0.2 year a level (at most 2). */
export function visceralYears(level: number): number {
  return level > 9 ? clamp(0.2 * (level - 9), 0, 2) : 0;
}

/** Steps a day: neutral at 7 000 (6 000 from 60), benefit flattens at 12 000 (8 000 from 60). */
export function stepsYears(steps: number, age: number): number {
  const older = age >= 60;
  const ref = older ? 6000 : 7000;
  const plateau = older ? 8000 : 12000;
  const s = clamp(steps, 1500, plateau);
  return clamp(yearsOfHazard(0.8) * Math.log2(s / ref), -2, 4);
}

/** Watch-measured sleep (it reads 20–40 min shorter than people report): neutral 6:45–8:45. */
export function sleepYears(hours: number): number {
  if (hours < 6.75) return interp(hours, [[5, 2], [6.75, 0]]);
  if (hours > 8.75) return interp(hours, [[8.75, 0], [10, 1.5]]);
  return 0;
}

/** Spread (SD) of the middle of the night, minutes: under 30 is very regular, over 2 h is irregular. */
export function rhythmYears(sdMin: number): number {
  return interp(sdMin, [[30, -0.5], [60, 0], [120, 2.5]]);
}

/** Life years lost by grams of alcohol a week (Wood 2018): under 100 g none. */
export function alcoholYears(gramsWeek: number): number {
  return interp(gramsWeek, [[100, 0], [150, 0.5], [275, 1.5], [450, 4.5], [600, 5]]);
}

// ---------------------------------------------------------------------------
// The whole estimate
// ---------------------------------------------------------------------------

export interface BodyAgeInput {
  date: string;
  sex: Sex | null;
  birthYear: number | null;
  heightCm: number | null;
  weightKg: number | null;
  waistCm: number | null;
  /** The newest smart-scale reading with body fat (within ~2 months). */
  composition?: { fatPct: number; visceral: number | null; date: string } | null;
  /** The newest VO2max from the watch (within ~6 months). */
  vo2: { value: number; source: string; date: string } | null;
  rhr: { value: number; days: number } | null;
  steps: { value: number; days: number } | null;
  sleep: { hours: number; nights: number } | null;
  rhythm: { sdMin: number; nights: number } | null;
  pa: { index: number; source: "watch" | "answer" | "default"; perWeek: number | null; minutes: number | null; hardShare: number };
  /** Grams of alcohol a week from the private log; null when the person does not keep one. */
  alcohol: { gramsWeek: number } | null;
  hrv: { value: number; method: string | null; days: number } | null;
  /** Days with any watch data in the 28-day window. */
  coverageDays: number;
}

export interface BodyAgeFactor {
  key: FactorKey;
  /** Years added (+) or taken away (−). */
  years: number;
  /** The measure: VO2max, bpm, BMI or waist ratio, steps, hours, minutes of spread, g a week. */
  value: number | null;
}

export type Missing = "birth_year" | "sex" | "rhr" | "body";

export interface BodyAgeResult {
  date: string;
  chronological: number;
  bodyAge: number;
  delta: number;
  /** ± years the estimate may be off. */
  uncertainty: number;
  preliminary: boolean;
  /** Why the estimate is preliminary (for the hint under the number). */
  reasons: Array<"few_days" | "pa_answer" | "pa_default" | "vo2_estimated">;
  vo2: {
    value: number;
    source: string;
    date: string | null;
    reference: number;
    fitnessAge: number;
    method: "measured" | "bmi" | "waist";
    parts: Vo2Estimate["parts"] | null;
  };
  body: {
    bmi: number | null;
    whtr: number | null;
    by: "bmi" | "waist" | "fat" | null;
    /** Smart-scale numbers when the body is counted by fat. */
    fatPct?: number | null;
    visceral?: number | null;
    /** The BMI typical for this fat %, age and sex. */
    bmiEq?: number | null;
  };
  factors: BodyAgeFactor[];
  /** Factors without enough data yet (counted as 0). */
  missingFactors: FactorKey[];
}

/** Age on a date from the birth year alone, assuming a mid-year birthday. */
export function chronologicalAge(birthYear: number, date: string): number {
  return daysBetween(`${birthYear}-07-01`, date) / 365.25;
}

export function bmiOf(heightCm: number | null, weightKg: number | null): number | null {
  if (!heightCm || !weightKg || heightCm < 100) return null;
  return weightKg / (heightCm / 100) ** 2;
}

export function missingFor(input: BodyAgeInput): Missing[] {
  const out: Missing[] = [];
  if (!input.birthYear) out.push("birth_year");
  if (!input.sex) out.push("sex");
  if (!input.rhr) out.push("rhr");
  if (!input.vo2 && bmiOf(input.heightCm, input.weightKg) == null && input.waistCm == null) out.push("body");
  return out;
}

export function computeBodyAge(input: BodyAgeInput): BodyAgeResult | null {
  if (missingFor(input).length) return null;
  const sex = input.sex!;
  const age = chronologicalAge(input.birthYear!, input.date);
  const rhr = input.rhr!.value;
  const bmi = bmiOf(input.heightCm, input.weightKg);
  const whtr = input.waistCm != null && input.heightCm ? input.waistCm / input.heightCm : null;

  const estimate = input.vo2 ? null : estimateVo2({ sex, age, bmi, waistCm: input.waistCm, rhr, pa: input.pa.index });
  const vo2Value = input.vo2 ? input.vo2.value : estimate!.value;
  const reference = vo2Reference(age, sex);

  const factors: BodyAgeFactor[] = [];
  const missingFactors: FactorKey[] = [];
  const add = (key: FactorKey, years: number | null, value: number | null) => {
    if (years == null) {
      missingFactors.push(key);
      factors.push({ key, years: 0, value });
    } else factors.push({ key, years: round(years, 2), value: value != null ? round(value, 2) : null });
  };

  add("fitness", clamp(YEARS_PER_VO2 * (reference - vo2Value), -8, 10), vo2Value);
  add("rhr", rhrYears(rhr), rhr);
  // Body: smart-scale fat when there is a fresh reading, else waist, else BMI.
  const comp = input.composition ?? null;
  const by: BodyAgeResult["body"]["by"] = comp ? "fat" : whtr != null ? "waist" : bmi != null ? "bmi" : null;
  const bodyYears =
    by === "fat"
      ? clamp(fatYears(comp!.fatPct, age, sex) + (comp!.visceral != null ? visceralYears(comp!.visceral) : 0), 0, 6)
      : by === "waist"
        ? whtrYears(whtr!)
        : by === "bmi"
          ? bmiYears(bmi!)
          : null;
  add("body", bodyYears, by === "fat" ? comp!.fatPct : (whtr ?? bmi));
  add("steps", input.steps && input.steps.days >= 4 ? stepsYears(input.steps.value, age) : null, input.steps?.value ?? null);
  add("sleep", input.sleep && input.sleep.nights >= 4 ? sleepYears(input.sleep.hours) : null, input.sleep?.hours ?? null);
  add("rhythm", input.rhythm && input.rhythm.nights >= 7 ? rhythmYears(input.rhythm.sdMin) : null, input.rhythm?.sdMin ?? null);
  if (input.alcohol) add("alcohol", alcoholYears(input.alcohol.gramsWeek), input.alcohol.gramsWeek);

  const total = factors.reduce((s, f) => s + f.years, 0);
  const bodyAge = clamp(age + total, Math.max(16, age - 20), age + 25);

  const reasons: BodyAgeResult["reasons"] = [];
  if (input.coverageDays < 10) reasons.push("few_days");
  if (!input.vo2 && input.pa.source === "answer") reasons.push("pa_answer");
  if (!input.vo2 && input.pa.source === "default") reasons.push("pa_default");
  if (!input.vo2) reasons.push("vo2_estimated");
  const preliminary = input.coverageDays < 10 || (!input.vo2 && input.pa.source !== "watch");

  // SE of the VO2 (watch ±3.5, formula ±5.5 ml/kg/min) plus the rest of the model.
  const vo2Se = (input.vo2 ? 3.5 : 5.5) * YEARS_PER_VO2;
  const uncertainty = Math.sqrt(vo2Se ** 2 + 1.5 ** 2) * (preliminary ? 1.3 : 1);

  return {
    date: input.date,
    chronological: round(age, 2),
    bodyAge: round(bodyAge, 2),
    delta: round(bodyAge - age, 2),
    uncertainty: round(uncertainty, 1),
    preliminary,
    reasons,
    vo2: {
      value: round(vo2Value, 1),
      source: input.vo2 ? input.vo2.source : "estimate",
      date: input.vo2?.date ?? null,
      reference: round(reference, 1),
      fitnessAge: round(fitnessAgeOf(vo2Value, sex), 1),
      method: input.vo2 ? "measured" : estimate!.method,
      parts: estimate ? { body: round(estimate.parts.body, 2), rhr: round(estimate.parts.rhr, 2), pa: round(estimate.parts.pa, 2) } : null,
    },
    body: {
      bmi: bmi != null ? round(bmi, 1) : null,
      whtr: whtr != null ? round(whtr, 3) : null,
      by,
      ...(comp ? { fatPct: round(comp.fatPct, 1), visceral: comp.visceral, bmiEq: round(bmiEquivalent(comp.fatPct, age, sex), 1) } : {}),
    },
    factors,
    missingFactors,
  };
}

// ---------------------------------------------------------------------------
// Levers: what would make the body younger, and by how much
// ---------------------------------------------------------------------------

export type LeverKey = "training" | "weight" | "steps" | "sleep" | "rhythm" | "alcohol";

export interface Lever {
  key: LeverKey;
  /** Years younger if this is done. */
  gain: number;
  /** Current and target values in the lever's own units. */
  from: number;
  to: number;
  /** Weight lever counted by smart-scale fat: body fat % now and after (muscle kept). */
  fatFrom?: number;
  fatTo?: number;
}

/** Realistic gain in VO2max from 3 months of regular training (meta-analyses: +3.5–5.5 for the untrained). */
const TRAINING_VO2_GAIN = { untrained: 3.5, trained: 1.5 };

export function leversFor(input: BodyAgeInput, opts: { weightGoalKg?: number | null } = {}): { levers: Lever[]; achievable: number | null } {
  const base = computeBodyAge(input);
  if (!base) return { levers: [], achievable: null };
  const age = base.chronological;
  const tweaks: Array<{ key: LeverKey; from: number; to: number; fatFrom?: number; fatTo?: number; apply: (i: BodyAgeInput) => BodyAgeInput }> = [];

  // Training: 3–4 sessions a week with a sweat, 30+ minutes. Besides fitness it usually lowers
  // the resting pulse by about 4 bpm in a few months (not below 50).
  const pa = input.pa.index;
  const rhrNow = input.rhr!.value;
  const rhrAfter = rhrNow > 54 ? rhrNow - 4 : Math.min(rhrNow, 50);
  const withRhr = (i: BodyAgeInput): BodyAgeInput => ({ ...i, rhr: i.rhr ? { ...i.rhr, value: rhrAfter } : i.rhr });
  if (input.vo2) {
    const gain = pa < 8.5 ? TRAINING_VO2_GAIN.untrained : TRAINING_VO2_GAIN.trained;
    const to = Math.min(input.vo2.value + gain, vo2Reference(age, input.sex!) + 8);
    if (to > input.vo2.value) {
      tweaks.push({ key: "training", from: input.vo2.value, to, apply: (i) => withRhr({ ...i, vo2: i.vo2 ? { ...i.vo2, value: to } : i.vo2 }) });
    }
  } else if (pa < 9.5) {
    tweaks.push({ key: "training", from: pa, to: 9.5, apply: (i) => withRhr({ ...i, pa: { ...i.pa, index: 9.5 } }) });
  }

  // Weight: the person's goal if set, else 5% down but not below BMI 24.9. With a smart scale:
  // only when fat is above the norm, and not below the upper normal fat % with the muscle kept.
  const bmi = base.body.bmi;
  const comp = base.body.by === "fat" && input.composition ? input.composition : null;
  const bodyCosts = base.factors.find((f) => f.key === "body")?.years ?? 0;
  if (comp) {
    const [, fatHi] = fatNorm(input.sex!, age);
    const w = input.weightKg;
    if (w && bodyCosts > 0.05 && comp.fatPct > fatHi) {
      const fatKg = (w * comp.fatPct) / 100;
      const lean = w - fatKg;
      const healthy = lean / (1 - fatHi / 100);
      const goal = opts.weightGoalKg && opts.weightGoalKg < w ? opts.weightGoalKg : null;
      const to = round(Math.max(goal ?? Math.max(healthy, w * 0.95), lean * 1.05), 1);
      const lost = w - to;
      if (lost >= 0.5) {
        const fatAfter = ((fatKg - lost) / to) * 100;
        const ratio = (fatKg - lost) / fatKg;
        tweaks.push({
          key: "weight",
          from: w,
          to,
          fatFrom: comp.fatPct,
          fatTo: fatAfter,
          apply: (i) => ({
            ...i,
            weightKg: to,
            composition: i.composition
              ? { ...i.composition, fatPct: fatAfter, visceral: i.composition.visceral != null ? Math.max(1, i.composition.visceral * ratio) : null }
              : i.composition,
            waistCm: i.waistCm != null ? i.waistCm - 0.9 * lost : null,
            vo2: i.vo2 ? { ...i.vo2, value: (i.vo2.value * w) / to } : null,
          }),
        });
      }
    }
  } else if (input.weightKg && input.heightCm && bmi != null && bmi > 25) {
    const healthy = 24.9 * (input.heightCm / 100) ** 2;
    const goal = opts.weightGoalKg && opts.weightGoalKg < input.weightKg ? opts.weightGoalKg : null;
    const to = round(goal ?? Math.max(healthy, input.weightKg * 0.95), 1);
    const lost = input.weightKg - to;
    if (lost >= 0.5) {
      tweaks.push({
        key: "weight",
        from: input.weightKg,
        to,
        apply: (i) => ({
          ...i,
          weightKg: to,
          // About 1 cm of waist per kg lost.
          waistCm: i.waistCm != null ? i.waistCm - 0.9 * lost : null,
          // A measured VO2max is per kg of body weight.
          vo2: i.vo2 ? { ...i.vo2, value: (i.vo2.value * input.weightKg!) / to } : null,
        }),
      });
    }
  }

  const stepGoal = age >= 60 ? 7500 : 9000;
  if (input.steps && input.steps.days >= 4 && input.steps.value < stepGoal - 500) {
    tweaks.push({ key: "steps", from: input.steps.value, to: stepGoal, apply: (i) => ({ ...i, steps: { ...i.steps!, value: stepGoal } }) });
  }
  if (input.sleep && input.sleep.nights >= 4 && input.sleep.hours < 6.75) {
    tweaks.push({ key: "sleep", from: input.sleep.hours, to: 7.25, apply: (i) => ({ ...i, sleep: { ...i.sleep!, hours: 7.25 } }) });
  }
  if (input.rhythm && input.rhythm.nights >= 7 && input.rhythm.sdMin > 45) {
    tweaks.push({ key: "rhythm", from: input.rhythm.sdMin, to: 30, apply: (i) => ({ ...i, rhythm: { ...i.rhythm!, sdMin: 30 } }) });
  }
  if (input.alcohol && input.alcohol.gramsWeek > 100) {
    tweaks.push({ key: "alcohol", from: input.alcohol.gramsWeek, to: 70, apply: (i) => ({ ...i, alcohol: { gramsWeek: 70 } }) });
  }

  const levers: Lever[] = [];
  let all = input;
  for (const t of tweaks) {
    const r = computeBodyAge(t.apply(input));
    const gain = r ? base.bodyAge - r.bodyAge : 0;
    if (gain >= 0.15) {
      levers.push({
        key: t.key,
        gain: round(gain, 1),
        from: round(t.from, 1),
        to: round(t.to, 1),
        ...(t.fatFrom != null && t.fatTo != null ? { fatFrom: round(t.fatFrom, 1), fatTo: round(t.fatTo, 1) } : {}),
      });
    }
    all = t.apply(all);
  }
  levers.sort((a, b) => b.gain - a.gain);
  const best = computeBodyAge(all);
  const achievable = best && levers.length ? round(best.bodyAge, 1) : null;
  return { levers, achievable };
}

/** Change of body age per day between two results (for «за 4 недели −0,4 года»). */
export function changeOver(results: Array<{ date: string; bodyAge: number; delta: number }>, days: number, today: string): number | null {
  if (results.length < 2) return null;
  const last = results[results.length - 1];
  const target = addDays(today, -days);
  const past = [...results].reverse().find((r) => r.date <= target);
  if (!past) return null;
  // Compare the gap to the passport age, so the calendar year passing does not count as ageing.
  return round(last.delta - past.delta, 2);
}
