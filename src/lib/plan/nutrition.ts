/**
 * Daily calories and macros for a goal. Pure and deterministic: Claude never invents these
 * numbers, it only turns them into meals. Energy use comes from the tracker when there are
 * enough complete days, otherwise from the Mifflin–St Jeor formula and the person's activity.
 */
import { clamp, round } from "../utils/num";
import type { NutritionTargets, PlanGoal } from "./types";
import { ACTIVITY_FACTOR, type ActivityLevel } from "../profile/about";

export const KCAL_PER_KG = 7700;
/** Never plan below these, whatever the maths says. */
export const KCAL_FLOOR = { male: 1500, female: 1200 } as const;

export interface EnergyInput {
  sex: "male" | "female";
  age: number;
  height_cm: number;
  weight_kg: number;
  goal: PlanGoal;
  target_weight_kg?: number | null;
  /** Desired change per week, kg (negative = loss). Null = a safe default for the goal. */
  rate_kg_week?: number | null;
  /** Median total burn of complete tracker days (needs at least a week of data). */
  tracker_tdee?: number | null;
  /** An estimate the app learned from food log and weight trend; wins over everything else. */
  adaptive_tdee?: number | null;
  avg_steps?: number | null;
  /** Everyday movement from the questionnaire; used only when there are no step data. */
  activity_level?: ActivityLevel | null;
  sessions_per_week: number;
  session_min: number;
}

export function bmrOf(sex: "male" | "female", weightKg: number, heightCm: number, age: number): number {
  return Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161));
}

/** Activity factor from everyday movement, before planned training. */
export function lifestyleFactor(avgSteps: number | null | undefined, activityLevel?: ActivityLevel | null): number {
  if (avgSteps == null) return activityLevel ? ACTIVITY_FACTOR[activityLevel] : 1.35;
  if (avgSteps < 5000) return 1.3;
  if (avgSteps < 7500) return 1.4;
  if (avgSteps < 10000) return 1.5;
  return 1.6;
}

/** Weight that protein is counted from: the goal weight, or a healthy weight for the height. */
export function referenceWeight(input: Pick<EnergyInput, "weight_kg" | "height_cm" | "target_weight_kg" | "goal">): number {
  const healthy = 25 * (input.height_cm / 100) ** 2;
  if (input.goal === "lose_weight") {
    const t = input.target_weight_kg ?? null;
    return Math.max(t ?? Math.min(input.weight_kg, healthy), Math.min(input.weight_kg, healthy) * 0.9);
  }
  return Math.min(input.weight_kg, Math.max(healthy, input.weight_kg * 0.85));
}

const PROTEIN_PER_KG: Record<PlanGoal, number> = {
  lose_weight: 1.8,
  gain_muscle: 1.9,
  endurance: 1.5,
  health: 1.4,
  maintain: 1.5,
};

const round10 = (v: number) => Math.round(v / 10) * 10;
const round5 = (v: number) => Math.round(v / 5) * 5;

export function computeTargets(input: EnergyInput): NutritionTargets {
  const bmr = bmrOf(input.sex, input.weight_kg, input.height_cm, input.age);
  let tdee: number;
  let method: NutritionTargets["tdee_method"];
  if (input.adaptive_tdee && input.adaptive_tdee > bmr) {
    tdee = input.adaptive_tdee;
    method = "adaptive";
  } else if (input.tracker_tdee && input.tracker_tdee > bmr) {
    tdee = input.tracker_tdee;
    method = "tracker";
  } else {
    // About 6 kcal a minute for a mixed session, spread over the week.
    const training = (input.sessions_per_week * input.session_min * 6) / 7;
    tdee = bmr * lifestyleFactor(input.avg_steps, input.activity_level) + training;
    method = "formula";
  }
  tdee = round10(tdee);

  let rate: number | null = null;
  let delta = 0;
  if (input.goal === "lose_weight") {
    const maxLoss = input.weight_kg * 0.01;
    const wanted = input.rate_kg_week != null && input.rate_kg_week < 0 ? -input.rate_kg_week : input.weight_kg * 0.005;
    const loss = clamp(wanted, 0.1, maxLoss);
    delta = -Math.min((loss * KCAL_PER_KG) / 7, tdee * 0.25, 1000);
    rate = -round((-delta * 7) / KCAL_PER_KG, 2);
  } else if (input.goal === "gain_muscle") {
    delta = Math.min(250, tdee * 0.1);
    rate = round((delta * 7) / KCAL_PER_KG, 2);
  }

  let kcal = tdee + delta;
  const floor = Math.max(KCAL_FLOOR[input.sex], Math.round(bmr * 0.9));
  const floorApplied = kcal < floor;
  if (floorApplied) {
    kcal = floor;
    delta = kcal - tdee;
    if (input.goal === "lose_weight") rate = -round((-Math.min(delta, 0) * 7) / KCAL_PER_KG, 2);
  }
  kcal = round10(kcal);

  const ref = referenceWeight(input);
  const protein = round5(PROTEIN_PER_KG[input.goal] * ref);
  const fat = round5(Math.max((kcal * 0.27) / 9, 0.6 * ref));
  const carbs = round5(Math.max(0, (kcal - protein * 4 - fat * 9) / 4));
  const fiber = Math.round((kcal / 1000) * 14);

  return {
    kcal,
    protein_g: protein,
    fat_g: fat,
    carbs_g: carbs,
    fiber_g: fiber,
    bmr,
    tdee,
    tdee_method: method,
    delta_kcal: Math.round(kcal - tdee),
    rate_kg_week: rate,
    floor_applied: floorApplied,
  };
}

/** Median of the burn of complete days (a partial "today" would drag it down). */
export function trackerTdee(totals: Array<number | null | undefined>, minDays = 7): number | null {
  const v = totals.filter((t): t is number => t != null && t > 1000).sort((a, b) => a - b);
  if (v.length < minDays) return null;
  const mid = Math.floor(v.length / 2);
  return Math.round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2);
}

/**
 * The targets in force today: the plan's numbers, with the calorie target the app has since
 * adapted (the difference goes to carbohydrates, protein and fat stay).
 */
export function effectiveNutrition(
  plan: Pick<NutritionTargets, "kcal" | "protein_g" | "fat_g" | "carbs_g" | "fiber_g"> | null | undefined,
  adaptedKcal: number | null | undefined,
): { kcal: number; protein_g: number; fat_g: number; carbs_g: number; fiber_g: number; adapted: boolean } | null {
  if (!plan) return null;
  if (!adaptedKcal || adaptedKcal === plan.kcal) return { ...plan, adapted: false };
  const carbs = Math.max(50, Math.round((plan.carbs_g + (adaptedKcal - plan.kcal) / 4) / 5) * 5);
  return { kcal: adaptedKcal, protein_g: plan.protein_g, fat_g: plan.fat_g, carbs_g: carbs, fiber_g: Math.round((adaptedKcal / 1000) * 14), adapted: true };
}
