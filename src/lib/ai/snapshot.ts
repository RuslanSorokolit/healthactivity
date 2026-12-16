/**
 * The compact JSON that Claude receives each morning. Pure: callers load the data.
 * Units are in the key names so the model never has to guess them.
 */
import type { ActivityRecord, DayRecord } from "../data/days";
import { activityLoad } from "../metrics/load";
import type { ScoredDay } from "../metrics/scores";
import { addDays, daysBetween, weekdayShortRu } from "../utils/dates";
import { mean, round } from "../utils/num";

export interface SnapshotProfile {
  sex?: string | null;
  birth_year?: number | null;
  height_cm?: number | null;
  timezone: string;
  /** From the questionnaire: main goal, everyday movement, workouts per week. */
  goal?: string | null;
  goals?: string[];
  activity_level?: string | null;
  training_freq?: string | null;
  /** Private health notes (healthForPrompt): injuries, conditions, medications, food. */
  health?: unknown;
}

/** A goal from «Цели» (goalsForPrompt): the person's words, the numbers and the app's own forecast. */
export type SnapshotGoal = Record<string, unknown>;

export interface SnapshotMealDay {
  date: string;
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  meals: number;
}

export interface SnapshotInput {
  profile: SnapshotProfile;
  today: string;
  localTime: string;
  days: DayRecord[];
  scored: ScoredDay | null;
  recentReadiness: Array<{ date: string; readiness: number | null }>;
  activities: ActivityRecord[];
  hrMaxObserved: number | null;
  weights: Array<{ date: string; weight_kg: number }>;
  goals: SnapshotGoal[];
  meals: SnapshotMealDay[];
  yesterdayTasks?: Array<{ title: string; done: boolean }>;
  checkin?: { energy?: number | null; mood?: number | null; focus?: number | null; drive?: number | null; note?: string | null } | null;
  /** Today's planned session, the week around it and the nutrition targets (null without a plan). */
  plan?: unknown;
  /** How the person responds to advice, personal patterns and adapted targets. */
  learning?: unknown;
  /** Brain state, the day's focus windows, reaction tests and focus sessions. */
  brain?: unknown;
  /** Private alcohol log: last evening and the week (null when nothing logged lately). */
  alcohol?: unknown;
  /** Menstrual cycle: day, phase, symptoms (only when the person turned cycle tracking on). */
  cycle?: unknown;
  /** Body age: the estimate, what adds or takes years, and the strongest levers. */
  body_age?: unknown;
  /** Water and other drinks: today so far, yesterday, the week, the personal target, caffeine. */
  water?: unknown;
  /** Smart-scale analysis: fat %, muscle, visceral fat, water, 30-day change (null without a scale). */
  body_composition?: unknown;
  /** Waist measured with a tape (the best home sign of visceral fat): latest, zone, change over a month. */
  waist?: unknown;
  /** Energy and work: today's main task and drive, yesterday's productivity, the week's goal (private). */
  work?: unknown;
}

const r0 = (v: number | null | undefined) => (v == null ? null : Math.round(v));
const r1 = (v: number | null | undefined) => (v == null ? null : round(v, 1));

export function buildSnapshot(input: SnapshotInput) {
  const { today, profile } = input;
  const age = profile.birth_year ? Number(today.slice(0, 4)) - profile.birth_year : null;
  const dayMap = new Map(input.days.map((d) => [d.date, d]));
  const t = dayMap.get(today);
  const y = dayMap.get(addDays(today, -1));

  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 7));
  const readinessByDate = new Map(input.recentReadiness.map((r) => [r.date, r.readiness]));

  const restingHr = t?.resting_hr ?? y?.resting_hr ?? null;
  const hrMaxFormula = age ? Math.round(208 - 0.7 * age) : null;

  // Weight trend.
  const w = input.weights;
  const latestW = w.at(-1) ?? null;
  const weightAt = (daysAgo: number) => {
    const target = addDays(today, -daysAgo);
    const prior = w.filter((p) => p.date <= target);
    return prior.at(-1)?.weight_kg ?? null;
  };
  const avg7 = mean(w.filter((p) => p.date > addDays(today, -7)).map((p) => p.weight_kg));
  const avgPrev7 = mean(
    w.filter((p) => p.date > addDays(today, -14) && p.date <= addDays(today, -7)).map((p) => p.weight_kg),
  );

  // Real energy expenditure from the tracker (complete days only).
  const burn = last7.map((d) => dayMap.get(d)?.total_kcal).filter((v): v is number => v != null && v > 800);

  const meals7 = input.meals.filter((m) => m.date >= addDays(today, -7) && m.date < today);

  return {
    date: today,
    weekday: weekdayShortRu(today),
    local_time: input.localTime,
    profile: {
      sex: profile.sex ?? null,
      age,
      height_cm: profile.height_cm ?? null,
      main_goal: profile.goal ?? null,
      all_goals: profile.goals?.length ? profile.goals : null,
      everyday_activity: profile.activity_level ?? null,
      workouts_per_week: profile.training_freq ?? null,
      health: profile.health ?? null,
      hr_max_observed: input.hrMaxObserved,
      hr_max_formula: hrMaxFormula,
      resting_hr_today: restingHr,
    },
    readiness: input.scored
      ? {
          score: input.scored.readiness.score,
          calibrating: input.scored.readiness.calibrating,
          limiting: input.scored.readiness.limiting,
          // "sleep": the night hasn't arrived, the score stands on the heart alone.
          preliminary_without: input.scored.readiness.missing.length ? input.scored.readiness.missing : null,
          components: input.scored.readiness.components.map((c) => ({
            key: c.key,
            score: c.score,
            value: c.value,
            unit: c.unit,
            personal_norm: c.baseline,
            delta_pct: c.deltaPct,
            note: c.note,
          })),
          load: input.scored.load,
        }
      : null,
    last_night: t?.sleep
      ? {
          bedtime: t.sleep.bedtime_local,
          wake: t.sleep.wake_local,
          total_min: t.sleep.total_min,
          deep_min: t.sleep.deep_min,
          rem_min: t.sleep.rem_min,
          awake_min: t.sleep.awake_min,
          score: t.sleep.score,
          need_min: t.sleep.need_min,
          avg_spo2: t.sleep.avg_spo2,
          lowest_spo2: t.sleep.lowest_spo2,
          avg_respiration: t.sleep.avg_respiration,
          avg_sleep_stress: t.sleep.avg_stress,
        }
      : null,
    this_morning: {
      hrv_ms: t?.hrv_ms ?? null,
      hrv_status: t?.hrv_status ?? null,
      hrv_tracker_range: t?.hrv_baseline_low != null ? [t.hrv_baseline_low, t.hrv_baseline_high] : null,
      resting_hr: t?.resting_hr ?? null,
      body_battery_at_wake: t?.body_battery_wake ?? null,
    },
    yesterday: y
      ? {
          steps: y.steps,
          step_goal: y.step_goal,
          active_kcal: y.active_kcal,
          total_kcal: y.total_kcal,
          stress_avg: y.stress_avg,
          intensity_min: (y.intensity_moderate_min ?? 0) + 2 * (y.intensity_vigorous_min ?? 0) || null,
          body_battery_drained: y.body_battery_drained,
        }
      : null,
    last_7_days: last7.map((date) => {
      const d = dayMap.get(date);
      return {
        date,
        wd: weekdayShortRu(date),
        readiness: readinessByDate.get(date) ?? null,
        sleep_min: d?.sleep?.total_min ?? null,
        sleep_score: d?.sleep?.score ?? null,
        hrv_ms: r1(d?.hrv_ms),
        resting_hr: d?.resting_hr ?? null,
        steps: d?.steps ?? null,
        stress_avg: d?.stress_avg ?? null,
        total_kcal: d?.total_kcal ?? null,
      };
    }),
    workouts_last_14_days: input.activities
      .filter((a) => a.local_date >= addDays(today, -14) && a.local_date <= today)
      .map((a) => ({
        date: a.local_date,
        days_ago: daysBetween(a.local_date, today),
        type: a.type,
        name: a.name,
        duration_min: r0((a.duration_s ?? 0) / 60),
        distance_km: a.distance_m ? round(a.distance_m / 1000, 2) : null,
        avg_hr: a.avg_hr,
        max_hr: a.max_hr,
        load: round(activityLoad(a), 0),
        aerobic_te: a.aerobic_te,
      })),
    energy: {
      avg_total_burn_kcal_7d: burn.length >= 3 ? r0(mean(burn)) : null,
    },
    weight: latestW
      ? {
          latest_kg: latestW.weight_kg,
          latest_date: latestW.date,
          avg_7d: r1(avg7),
          avg_prev_7d: r1(avgPrev7),
          change_28d_kg: weightAt(28) != null ? r1(latestW.weight_kg - weightAt(28)!) : null,
        }
      : null,
    goals: input.goals.length ? input.goals : null,
    nutrition: {
      yesterday: input.meals.find((m) => m.date === addDays(today, -1)) ?? null,
      avg_7d:
        meals7.length > 0
          ? {
              days_logged: meals7.length,
              kcal: r0(mean(meals7.map((m) => m.kcal))),
              protein_g: r0(mean(meals7.map((m) => m.protein_g))),
            }
          : null,
      note: meals7.length === 0 ? "дневник питания пока не ведётся" : null,
    },
    yesterday_tasks: input.yesterdayTasks ?? null,
    checkin: input.checkin ?? null,
    plan: input.plan ?? null,
    learning: input.learning ?? null,
    brain: input.brain ?? null,
    alcohol: input.alcohol ?? null,
    cycle: input.cycle ?? null,
    body_age: input.body_age ?? null,
    body_composition: input.body_composition ?? null,
    waist: input.waist ?? null,
    water: input.water ?? null,
    work: input.work ?? null,
  };
}
