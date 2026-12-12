/**
 * Goals in the person's own words: is the target realistic, by when, and what it takes. Pure.
 *
 * Claude only reads the text (which measure, which number, which date). Everything below is
 * arithmetic on the person's own data with rates taken from studies, so the forecast is the
 * same every time and never invented:
 *
 * - Weight: losing 0.5% of body weight a week is the sustainable pace, 1% the fastest safe one
 *   (NHLBI and NICE guidance of 0.5–1 kg a week). Gaining muscle: 0.25–0.5% a week
 *   (Iraki et al., Sports 2019). About 80% of what is lost is fat when people keep strength
 *   training and eat enough protein.
 * - VO2max: previously untrained adults gained a median 16% (upper quartile 20%) in a year of
 *   regular endurance training, 52/65/79% of it by months 3/6/9 (Scharhag-Rosenberger et al.,
 *   Med Sci Sports Exerc 2009). Interval training adds about 0.5 L/min in 6–13 weeks
 *   (Bacon et al., PLoS One 2013), so the fastest pace is set a bit above the upper quartile.
 *   A VO2max is per kg, so losing weight raises it by itself.
 * - Resting pulse: endurance training lowered it by about 6% in a median of 12 weeks
 *   (Reimers et al., J Clin Med 2018).
 * - Steps, sleep, workouts, water and alcohol are habits: the pace is how fast people can
 *   change a habit without dropping it (+500–1000 steps a week, 10–20 minutes more sleep a week).
 * - Body age: the same model as the «Возраст тела» page, moved forward week by week with
 *   all of the above at once.
 *
 * Two paces are computed: «realistic» (the median person who sticks to it) and «fastest»
 * (the upper end, everything done right). The verdict compares the target and the deadline
 * with both.
 */
import { addDays, daysBetween } from "../utils/dates";
import { clamp, round } from "../utils/num";
import { computeBodyAge, fatNorm, type BodyAgeInput, type BodyAgeResult, type FactorKey } from "../body-age/model";
import { shownAge } from "../body-age/texts";

export const GOAL_KINDS = ["body_age", "weight", "body_fat", "vo2max", "rhr", "hrv", "steps", "sleep", "training", "alcohol", "water", "custom"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export const MEASURED_KINDS = GOAL_KINDS.filter((k) => k !== "custom");

export function isGoalKind(v: unknown): v is GoalKind {
  return typeof v === "string" && (GOAL_KINDS as readonly string[]).includes(v);
}

export type Pace = "real" | "fast";
export type Direction = "down" | "up";

/** How far ahead the forecast looks. */
export const HORIZON_WEEKS = 156;
/** Measures counted over 28 days lag behind a change by about two weeks. */
const WINDOW_LAG_WEEKS = 2;

export interface KindInfo {
  /** Default direction («lower is better» for body age, pulse, fat, alcohol). Weight and sleep follow the target. */
  dir: Direction | "target";
  digits: number;
  /** Plausible range of a target, outside it the number is a typo. */
  min: number;
  max: number;
  /** A gap smaller than this counts as «on schedule» (noise of the measure). */
  tolerance: number;
}

export const KIND_INFO: Record<GoalKind, KindInfo> = {
  body_age: { dir: "down", digits: 0, min: 14, max: 100, tolerance: 0.7 },
  weight: { dir: "target", digits: 1, min: 30, max: 250, tolerance: 0.7 },
  body_fat: { dir: "down", digits: 1, min: 3, max: 60, tolerance: 0.7 },
  vo2max: { dir: "up", digits: 1, min: 15, max: 90, tolerance: 1.5 },
  rhr: { dir: "down", digits: 0, min: 30, max: 110, tolerance: 2 },
  hrv: { dir: "up", digits: 0, min: 5, max: 250, tolerance: 4 },
  steps: { dir: "up", digits: 0, min: 1000, max: 60000, tolerance: 700 },
  sleep: { dir: "target", digits: 2, min: 4, max: 12, tolerance: 0.25 },
  training: { dir: "up", digits: 1, min: 0, max: 14, tolerance: 0.5 },
  alcohol: { dir: "down", digits: 1, min: 0, max: 100, tolerance: 1.5 },
  water: { dir: "up", digits: 1, min: 0.5, max: 8, tolerance: 0.2 },
  custom: { dir: "target", digits: 1, min: -1e9, max: 1e9, tolerance: 0 },
};

/** What the person has now, collected by the caller from the same data the other pages use. */
export interface GoalData {
  today: string;
  /** Body-age inputs on today (28-day window): weight, fat, VO2max, pulse, steps, sleep, alcohol, HRV. */
  input: BodyAgeInput;
  bodyAge: BodyAgeResult | null;
  /** Workouts of 10+ minutes a week over the last 28 days. */
  trainingPerWeek: number | null;
  /** Litres a day on days with entries, last 7 days. */
  waterL: number | null;
  /** The active weight goal (the body-age forecast loses weight towards it). */
  weightGoalKg: number | null;
}

export interface GoalSpec {
  kind: GoalKind;
  target: number | null;
  deadline: string | null;
  /** Custom goals: lower is better (e.g. «пробежать 5 км быстрее 25 минут»). */
  lowerIsBetter?: boolean | null;
}

export type Verdict =
  /** Already there. */
  | "done"
  /** Reached at the realistic pace (by the deadline, if there is one). */
  | "realistic"
  /** Only at the fastest pace. */
  | "ambitious"
  /** Not even at the fastest pace by the deadline, or not within three years. */
  | "unrealistic"
  /** The target itself would harm health. */
  | "unsafe"
  /** No data to forecast: custom goals, HRV, or a measure the watch does not send yet. */
  | "unknown";

export type UnsafeReason = "bmi_low" | "fat_low" | "sleep_short" | "sleep_long" | "water_high" | "steps_extreme" | "rhr_low" | "training_rest";

export interface Milestone {
  date: string;
  weeks: number;
  value: number;
}

export interface Assessment {
  kind: GoalKind;
  dir: Direction;
  now: number | null;
  target: number | null;
  verdict: Verdict;
  unsafe?: UnsafeReason;
  /** Weeks to the target at each pace (null = not within the horizon). */
  weeksReal: number | null;
  weeksFast: number | null;
  etaReal: string | null;
  etaFast: string | null;
  /** On the realistic path: in a month, 3 months, half a year, a year (until the target). */
  milestones: Milestone[];
  /** At the deadline on the realistic path, and the best in a year / three years (for «реально — вот столько»). */
  atDeadline: number | null;
  bestYear: number | null;
  bestEver: number | null;
  /** Body age: how many years each factor gives by the target date or in a year. */
  contributions?: Array<{ key: FactorKey; years: number }>;
  /** The estimate behind the forecast is rough (preliminary body age, VO2max without a measurement). */
  rough: boolean;
}

// ---------------------------------------------------------------------------
// Paces
// ---------------------------------------------------------------------------

function interp(x: number, pts: Array<[number, number]>): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x0, y0] = pts[i - 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
  }
  return pts[pts.length - 1][1];
}

/** Share of the first-year VO2max gain reached after w weeks (Scharhag-Rosenberger 2009), slower after the year. */
const VO2_SHAPE: Array<[number, number]> = [[0, 0], [13, 0.52], [26, 0.65], [39, 0.79], [52, 1], [104, 1.2], [156, 1.3]];
const VO2_YEAR_GAIN: Record<Pace, number> = { real: 0.16, fast: 0.22 };

/** Relative VO2max gain after w weeks of regular endurance training; trained people gain less. */
export function vo2Gain(weeks: number, pace: Pace, trained: boolean): number {
  return VO2_YEAR_GAIN[pace] * (trained ? 0.4 : 1) * interp(weeks, VO2_SHAPE);
}

/** Relative drop of the resting pulse after w weeks of endurance training (Reimers 2018: −6% in ~12 weeks). */
const RHR_SHAPE: Array<[number, number]> = [[0, 0], [12, 0.06], [26, 0.075], [52, 0.085], [104, 0.09]];
export function rhrDrop(weeks: number, pace: Pace, trained: boolean): number {
  return interp(weeks, RHR_SHAPE) * (pace === "fast" ? 1.6 : 1) * (trained ? 0.5 : 1);
}
const RHR_FLOOR: Record<Pace, number> = { real: 50, fast: 45 };

/** Weekly share of body weight: losing (sustainable / fastest safe) and gaining (lean gain). */
export const WEIGHT_RATE = { down: { real: 0.005, fast: 0.01 }, up: { real: 0.0025, fast: 0.005 } } as const;
/** Share of lost weight that is fat (with strength training and enough protein). */
export const FAT_SHARE = 0.8;

/** Habit paces per week. */
export const HABIT_RATE = {
  steps: { real: 500, fast: 1000 },
  sleep: { real: 1 / 6, fast: 1 / 3 },
  training: { real: 1 / 3, fast: 2 / 3 },
  water: { real: 0.25, fast: 0.5 },
  /** Alcohol: weeks until the new habit is steady. */
  alcohol: { real: 2, fast: 0 },
} as const;

function towards(now: number, target: number, step: number): number {
  return target >= now ? Math.min(target, now + step) : Math.max(target, now - step);
}

/** Is the person trained already (smaller gains): regular hard exercise, or VO2max well above the norm for age. */
function isTrained(input: BodyAgeInput, bodyAge: BodyAgeResult | null): boolean {
  if (input.pa.source === "watch" && input.pa.index >= 8.5) return true;
  if (bodyAge && bodyAge.vo2.value >= bodyAge.vo2.reference + 5) return true;
  return false;
}

/** Weight after w weeks moving towards `target` at the pace (a share of the current weight each week). */
export function weightAt(now: number, target: number, weeks: number, pace: Pace): number {
  if (target < now) return Math.max(target, now * (1 - WEIGHT_RATE.down[pace]) ** weeks);
  if (target > now) return Math.min(target, now * (1 + WEIGHT_RATE.up[pace]) ** weeks);
  return now;
}

/** Body fat % after losing `lost` kg of which FAT_SHARE is fat. */
export function fatAfter(weightKg: number, fatPct: number, lost: number): number {
  const fatKg = (weightKg * fatPct) / 100;
  return (100 * Math.max(0, fatKg - FAT_SHARE * lost)) / (weightKg - lost);
}

/** Weight at which the fat % reaches `targetPct` (losing FAT_SHARE fat). */
export function weightForFat(weightKg: number, fatPct: number, targetPct: number): number {
  const t = targetPct / 100;
  const fatKg = (weightKg * fatPct) / 100;
  const lost = (fatKg - t * weightKg) / (FAT_SHARE - t);
  return weightKg - Math.max(0, lost);
}

/** A healthy weight to aim at when the person set none: the upper normal fat % with the muscle kept, else BMI 24.9. */
export function healthyWeight(input: BodyAgeInput, age: number): number | null {
  const w = input.weightKg;
  if (!w) return null;
  if (input.composition && input.sex) {
    const [, hi] = fatNorm(input.sex, age);
    if (input.composition.fatPct <= hi) return null;
    return weightForFat(w, input.composition.fatPct, hi);
  }
  if (!input.heightCm) return null;
  const top = 24.9 * (input.heightCm / 100) ** 2;
  return w > top ? top : null;
}

// ---------------------------------------------------------------------------
// Body age moved forward
// ---------------------------------------------------------------------------

/** Where the body-age forecast takes the weight: the person's weight goal if lower, else a healthy weight. */
export function bodyAgeWeightTarget(data: GoalData): number | null {
  const w = data.input.weightKg;
  if (!w || !data.bodyAge) return null;
  if (data.weightGoalKg && data.weightGoalKg < w) return data.weightGoalKg;
  return healthyWeight(data.input, data.bodyAge.chronological);
}

/** Body-age inputs after w weeks of doing everything at the pace. */
export function projectedInput(data: GoalData, weeks: number, pace: Pace): BodyAgeInput | null {
  const input = data.input;
  const base = data.bodyAge;
  if (!base) return null;
  const trained = isTrained(input, base);
  const date = addDays(data.today, Math.round(weeks * 7));
  const next: BodyAgeInput = { ...input, date };

  // Weight (and fat, waist) towards the goal or a healthy weight.
  const w0 = input.weightKg;
  const wTarget = bodyAgeWeightTarget(data);
  let w = w0;
  if (w0 && wTarget) {
    w = weightAt(w0, wTarget, weeks, pace);
    const lost = w0 - w;
    next.weightKg = w;
    if (input.composition) {
      const fat = fatAfter(w0, input.composition.fatPct, lost);
      const ratio = input.composition.fatPct > 0 ? fat / input.composition.fatPct : 1;
      next.composition = { ...input.composition, fatPct: fat, visceral: input.composition.visceral != null ? Math.max(1, input.composition.visceral * ratio) : null };
    }
    if (input.waistCm != null) next.waistCm = input.waistCm - 0.9 * lost;
  }

  // VO2max: per kg (rises as weight drops) and from training. A formula estimate becomes the starting point.
  const vo2Now = base.vo2.value;
  const perKg = w0 && w ? w0 / w : 1;
  next.vo2 = { value: vo2Now * perKg * (1 + vo2Gain(weeks, pace, trained)), source: input.vo2?.source ?? "estimate", date };

  // Pulse, steps, sleep and alcohol are counted over the last 28 days, so a change shows with
  // a lag: on average the window sees the habit as it was two weeks earlier.
  const lagged = Math.max(0, weeks - WINDOW_LAG_WEEKS);

  // Resting pulse.
  if (input.rhr) {
    const r = input.rhr.value;
    const floor = Math.min(r, RHR_FLOOR[pace]);
    next.rhr = { ...input.rhr, value: Math.max(floor, r * (1 - rhrDrop(lagged, pace, trained))) };
  }

  // Habits only where they are measured now (a factor without data stays out, as on the page).
  const age = base.chronological;
  if (input.steps && input.steps.days >= 4) {
    const goal = age >= 60 ? 8000 : pace === "real" ? 10000 : 12000;
    if (input.steps.value < goal) next.steps = { ...input.steps, value: towards(input.steps.value, goal, HABIT_RATE.steps[pace] * lagged) };
  }
  if (input.sleep && input.sleep.nights >= 4) {
    const h = input.sleep.hours;
    if (h < 6.75) next.sleep = { ...input.sleep, hours: towards(h, 7.25, HABIT_RATE.sleep[pace] * lagged) };
    else if (h > 8.75) next.sleep = { ...input.sleep, hours: towards(h, 8.25, HABIT_RATE.sleep[pace] * lagged) };
  }
  if (input.rhythm && input.rhythm.nights >= 7 && input.rhythm.sdMin > 30) {
    next.rhythm = { ...input.rhythm, sdMin: towards(input.rhythm.sdMin, 30, (pace === "real" ? 5 : 10) * lagged) };
  }
  if (input.alcohol && input.alcohol.gramsWeek > 70) {
    const settle = HABIT_RATE.alcohol[pace];
    const goal = pace === "real" ? 70 : 0;
    const share = Math.min(1, lagged / (settle + 1));
    next.alcohol = { gramsWeek: input.alcohol.gramsWeek + (goal - input.alcohol.gramsWeek) * share };
  }
  return next;
}

export function bodyAgeAt(data: GoalData, weeks: number, pace: Pace): BodyAgeResult | null {
  const i = projectedInput(data, weeks, pace);
  return i ? computeBodyAge(i) : null;
}

/** The body age as the pages show it (whole years). */
const shown = (r: BodyAgeResult) => shownAge(r.bodyAge, r.delta);

// ---------------------------------------------------------------------------
// One measure moved forward
// ---------------------------------------------------------------------------

/** Today's value of a measure (null when there is no data for it). */
export function currentValue(kind: GoalKind, data: GoalData): number | null {
  const i = data.input;
  switch (kind) {
    case "body_age":
      return data.bodyAge ? shown(data.bodyAge) : null;
    case "weight":
      return i.weightKg;
    case "body_fat":
      return i.composition?.fatPct ?? null;
    case "vo2max":
      return data.bodyAge?.vo2.value ?? i.vo2?.value ?? null;
    case "rhr":
      return i.rhr?.value ?? null;
    case "hrv":
      return i.hrv?.value ?? null;
    case "steps":
      return i.steps?.value ?? null;
    case "sleep":
      return i.sleep?.hours ?? null;
    case "training":
      return data.trainingPerWeek;
    case "alcohol":
      return i.alcohol ? i.alcohol.gramsWeek / 10 : null;
    case "water":
      return data.waterL;
    case "custom":
      return null;
  }
}

export function directionOf(spec: GoalSpec, now: number | null): Direction {
  const info = KIND_INFO[spec.kind];
  if (spec.kind === "custom") return spec.lowerIsBetter ? "down" : "up";
  if (info.dir !== "target") return info.dir;
  if (now == null || spec.target == null) return spec.kind === "weight" ? "down" : "up";
  return spec.target < now ? "down" : "up";
}

/** Value of the measure after w weeks at the pace (null = no forecast for this measure). */
export function valueAt(kind: GoalKind, data: GoalData, target: number, weeks: number, pace: Pace): number | null {
  const now = currentValue(kind, data);
  if (now == null) return null;
  const i = data.input;
  const trained = isTrained(i, data.bodyAge);
  switch (kind) {
    case "body_age": {
      const r = bodyAgeAt(data, weeks, pace);
      return r ? shown(r) : null;
    }
    case "weight":
      return weightAt(now, target, weeks, pace);
    case "body_fat": {
      if (!i.weightKg) return null;
      if (target >= now) return now;
      const wTarget = weightForFat(i.weightKg, now, target);
      const w = weightAt(i.weightKg, wTarget, weeks, pace);
      return Math.max(target, fatAfter(i.weightKg, now, i.weightKg - w));
    }
    case "vo2max": {
      // Losing weight towards the person's weight goal adds to a per-kg VO2max.
      const w0 = i.weightKg;
      const w = w0 && data.weightGoalKg && data.weightGoalKg < w0 ? weightAt(w0, data.weightGoalKg, weeks, pace) : w0;
      const v = now * (w0 && w ? w0 / w : 1) * (1 + vo2Gain(weeks, pace, trained));
      return target > now ? Math.min(target, v) : now;
    }
    case "rhr": {
      const floor = Math.min(now, RHR_FLOOR[pace]);
      const v = Math.max(floor, now * (1 - rhrDrop(weeks, pace, trained)));
      return target < now ? Math.max(target, v) : now;
    }
    case "hrv":
      return null;
    case "steps":
      return towards(now, target, HABIT_RATE.steps[pace] * weeks);
    case "sleep":
      return towards(now, target, HABIT_RATE.sleep[pace] * weeks);
    case "training":
      return towards(now, target, HABIT_RATE.training[pace] * weeks);
    case "water":
      return towards(now, target, HABIT_RATE.water[pace] * weeks);
    case "alcohol": {
      const settle = HABIT_RATE.alcohol[pace];
      const share = settle === 0 ? 1 : Math.min(1, weeks / settle);
      return now + (target - now) * share;
    }
    case "custom":
      return null;
  }
}

// ---------------------------------------------------------------------------
// Safety: targets that would harm
// ---------------------------------------------------------------------------

export function unsafeReason(spec: GoalSpec, data: GoalData): UnsafeReason | null {
  const t = spec.target;
  if (t == null) return null;
  const i = data.input;
  const age = data.bodyAge?.chronological ?? (i.birthYear ? Number(data.today.slice(0, 4)) - i.birthYear : 40);
  switch (spec.kind) {
    case "weight":
      return i.heightCm && t / (i.heightCm / 100) ** 2 < 18.5 ? "bmi_low" : null;
    case "body_fat": {
      if (!i.sex) return t < 10 ? "fat_low" : null;
      const [low] = fatNorm(i.sex, age);
      return t < low ? "fat_low" : null;
    }
    case "sleep":
      if (t < 6.5) return "sleep_short";
      if (t > 9.5) return "sleep_long";
      return null;
    case "water":
      return t > 4.5 ? "water_high" : null;
    case "steps":
      return t > 40000 ? "steps_extreme" : null;
    case "rhr":
      return t < 40 ? "rhr_low" : null;
    case "training":
      return t > 10 ? "training_rest" : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// The assessment
// ---------------------------------------------------------------------------

const reachedBy = (dir: Direction, target: number, eps: number) => (v: number) => (dir === "down" ? v <= target + eps : v >= target - eps);

/** First week (0…horizon) when the value reaches the target, or null. */
function weeksTo(spec: GoalSpec, data: GoalData, dir: Direction, pace: Pace, eps: number): number | null {
  const ok = reachedBy(dir, spec.target!, eps);
  for (let w = 1; w <= HORIZON_WEEKS; w++) {
    const v = valueAt(spec.kind, data, spec.target!, w, pace);
    if (v == null) return null;
    if (ok(v)) return w;
  }
  return null;
}

const MILESTONE_WEEKS = [4, 13, 26, 52, 104];

/** The best value anywhere on the path within the horizon (body age climbs again as the years pass). */
function bestOnPath(kind: GoalKind, data: GoalData, target: number, dir: Direction, pace: Pace): number | null {
  let best: number | null = null;
  for (let w = 0; w <= HORIZON_WEEKS; w += 4) {
    const v = valueAt(kind, data, target, w, pace);
    if (v == null) return best;
    if (best == null || (dir === "down" ? v < best : v > best)) best = v;
  }
  return best;
}

export function assessGoal(spec: GoalSpec, data: GoalData): Assessment {
  const now = currentValue(spec.kind, data);
  const dir = directionOf(spec, now);
  const base: Assessment = {
    kind: spec.kind,
    dir,
    now: now != null ? round(now, KIND_INFO[spec.kind].digits) : null,
    target: spec.target,
    verdict: "unknown",
    weeksReal: null,
    weeksFast: null,
    etaReal: null,
    etaFast: null,
    milestones: [],
    atDeadline: null,
    bestYear: null,
    bestEver: null,
    rough: spec.kind === "body_age" ? Boolean(data.bodyAge?.preliminary) : spec.kind === "vo2max" ? !data.input.vo2 : false,
  };
  if (spec.kind === "custom" || spec.kind === "hrv" || spec.target == null) return base;

  const unsafe = unsafeReason(spec, data);
  if (unsafe) return { ...base, verdict: "unsafe", unsafe };
  if (now == null) return base;

  const target = spec.target;
  // Half the display step: a body age of 35,4 shows as 35.
  const eps = spec.kind === "body_age" ? 0 : 0.5 * 10 ** -KIND_INFO[spec.kind].digits;
  if (reachedBy(dir, target, eps)(now)) return { ...base, verdict: "done" };

  const weeksReal = weeksTo(spec, data, dir, "real", eps);
  const weeksFast = weeksTo(spec, data, dir, "fast", eps);
  const at = (w: number, pace: Pace) => valueAt(spec.kind, data, target, w, pace);
  const deadlineWeeks = spec.deadline ? Math.max(0, daysBetween(data.today, spec.deadline) / 7) : null;

  let verdict: Verdict;
  if (deadlineWeeks != null) {
    if (weeksReal != null && weeksReal <= deadlineWeeks + 0.5) verdict = "realistic";
    else if (weeksFast != null && weeksFast <= deadlineWeeks + 0.5) verdict = "ambitious";
    else verdict = "unrealistic";
  } else {
    verdict = weeksReal != null ? "realistic" : weeksFast != null ? "ambitious" : "unrealistic";
  }
  const digits = KIND_INFO[spec.kind].digits;
  const milestones: Milestone[] = [];
  for (const w of MILESTONE_WEEKS) {
    if (weeksReal != null && w >= weeksReal) break;
    const v = at(w, "real");
    if (v == null) break;
    const value = round(v, digits);
    if (milestones.length && milestones[milestones.length - 1].value === value) continue;
    if (value === base.now) continue;
    milestones.push({ date: addDays(data.today, w * 7), weeks: w, value });
  }
  if (weeksReal != null) milestones.push({ date: addDays(data.today, weeksReal * 7), weeks: weeksReal, value: target });

  const result: Assessment = {
    ...base,
    verdict,
    weeksReal,
    weeksFast,
    etaReal: weeksReal != null ? addDays(data.today, weeksReal * 7) : null,
    etaFast: weeksFast != null ? addDays(data.today, weeksFast * 7) : null,
    milestones,
    atDeadline: deadlineWeeks != null ? round(at(deadlineWeeks, "real") ?? now, digits) : null,
    bestYear: round(at(52, "real") ?? now, digits),
    bestEver: round(bestOnPath(spec.kind, data, target, dir, "fast") ?? now, digits),
  };

  if (spec.kind === "body_age" && data.bodyAge) {
    // What each factor gives by the realistic date (or in a year, if the target is out of reach).
    const w = weeksReal ?? 52;
    const later = bodyAgeAt(data, Math.min(w, 104), "real");
    if (later) {
      const nowF = new Map(data.bodyAge.factors.map((f) => [f.key, f.years]));
      result.contributions = later.factors
        .map((f) => ({ key: f.key, years: round(f.years - (nowF.get(f.key) ?? 0), 1) }))
        .filter((c) => c.years <= -0.2)
        .sort((a, b) => a.years - b.years);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Following the plan
// ---------------------------------------------------------------------------

/** The realistic path from the start, saved with the goal, so later we can say «по плану» or «отстаёте». */
export function planPath(spec: GoalSpec, data: GoalData): Array<{ d: string; v: number }> {
  const now = currentValue(spec.kind, data);
  if (now == null || spec.target == null || spec.kind === "custom" || spec.kind === "hrv") return [];
  const digits = KIND_INFO[spec.kind].digits;
  const out: Array<{ d: string; v: number }> = [{ d: data.today, v: round(now, digits) }];
  const dir = directionOf(spec, now);
  const ok = reachedBy(dir, spec.target, 0);
  for (let w = 2; w <= 104; w += 2) {
    const v = valueAt(spec.kind, data, spec.target, w, "real");
    if (v == null) break;
    out.push({ d: addDays(data.today, w * 7), v: round(v, digits + 1) });
    if (ok(v)) break;
  }
  return out;
}

/** The planned value on a date (linear between the saved points). */
export function plannedOn(path: Array<{ d: string; v: number }>, date: string): number | null {
  if (path.length < 2 || date < path[0].d) return null;
  for (let i = 1; i < path.length; i++) {
    if (date <= path[i].d) {
      const a = path[i - 1];
      const b = path[i];
      const span = daysBetween(a.d, b.d) || 1;
      return a.v + ((b.v - a.v) * daysBetween(a.d, date)) / span;
    }
  }
  return path[path.length - 1].v;
}

export type PaceStatus = "early" | "ahead" | "on_track" | "behind";

/** Compared with the saved plan: ahead, on schedule or behind (needs two weeks since the start). */
export function paceStatus(kind: GoalKind, dir: Direction, path: Array<{ d: string; v: number }>, now: number | null, today: string): { status: PaceStatus; planned: number | null } {
  const planned = plannedOn(path, today);
  if (planned == null || now == null || daysBetween(path[0].d, today) < 14) return { status: "early", planned };
  const tol = KIND_INFO[kind].tolerance;
  const better = dir === "down" ? planned - now : now - planned;
  return { status: better > tol ? "ahead" : better < -tol ? "behind" : "on_track", planned: round(planned, KIND_INFO[kind].digits) };
}

/** Share of the way from the start to the target (0…1), null without numbers. */
export function progressShare(start: number | null, now: number | null, target: number | null): number | null {
  if (start == null || now == null || target == null || start === target) return null;
  return clamp((now - start) / (target - start), 0, 1);
}

/**
 * Body age: the VO2max it would take to get to the target, with everything else at its best in
 * three years. null = no VO2max gets there (the model caps what fitness can give).
 */
export function vo2NeededFor(data: GoalData, target: number): number | null {
  const i = projectedInput(data, HORIZON_WEEKS, "fast");
  if (!i) return null;
  const ok = (v: number) => {
    const r = computeBodyAge({ ...i, vo2: { value: v, source: "need", date: i.date } });
    return r != null && shown(r) <= target;
  };
  if (!ok(90)) return null;
  let lo = 10;
  let hi = 90;
  for (let k = 0; k < 30; k++) {
    const m = (lo + hi) / 2;
    if (ok(m)) hi = m;
    else lo = m;
  }
  return Math.ceil(hi);
}
