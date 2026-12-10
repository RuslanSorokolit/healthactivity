/**
 * Game layer: everything here works on DayFacts, a small per-day summary built from
 * the unified health model, so points, streaks and awards are the same for Garmin,
 * Apple Watch or manual data.
 */

export interface DayFacts {
  date: string;
  steps: number | null;
  /** The tracker's own daily step goal, if it has one. */
  step_goal: number | null;
  /** Intensity minutes: moderate + 2 × vigorous (Garmin's definition). */
  active_min: number | null;
  /** Workouts of 10+ minutes. */
  workouts: number;
  workout_min: number;
  /** Distance of runs, walks, hikes, rides and swims, km. */
  workout_km: number;
  /** Type of the longest workout (run, strength…). */
  workout_type: string | null;
  /** A workout started before 7:00 local time. */
  early_workout: boolean;
  sleep_min: number | null;
  /** Local bedtime "HH:MM" of the night that ended this morning. */
  bedtime: string | null;
  hrv: number | null;
  readiness: number | null;
  /** Meals logged (analysed) that day. */
  meals: number;
  protein_g: number | null;
  /** Protein target from the day's recommendation. */
  protein_target: number | null;
  checkin: boolean;
  weight_kg: number | null;
  tasks_done: number;
  tasks_total: number;
  /** Claude planned a rest day: the daily norm is lower. */
  rest_day: boolean;
  /** Deep-work minutes from focus sessions (missing in rows stored before stage 4). */
  focus_min?: number;
  /** A reaction test was taken. */
  brain_test?: boolean;
}

export interface PointsPart {
  key: PartKey;
  label: string;
  points: number;
  max: number;
  /** Short human detail: "8 432 из 8 000", "2 приёма". */
  detail: string;
}

export type PartKey = "steps" | "active" | "workout" | "sleep" | "tasks" | "food" | "protein" | "checkin" | "weight" | "focus";

export interface DayPoints {
  date: string;
  points: number;
  /** Points that close the day in the streak. */
  goal: number;
  parts: PointsPart[];
}

/** What a stored daily_points row looks like to the game logic. */
export interface PointsRow {
  date: string;
  points: number;
  goal: number;
  facts: DayFacts;
}

export function emptyFacts(date: string): DayFacts {
  return {
    date,
    steps: null,
    step_goal: null,
    active_min: null,
    workouts: 0,
    workout_min: 0,
    workout_km: 0,
    workout_type: null,
    early_workout: false,
    sleep_min: null,
    bedtime: null,
    hrv: null,
    readiness: null,
    meals: 0,
    protein_g: null,
    protein_target: null,
    checkin: false,
    weight_kg: null,
    tasks_done: 0,
    tasks_total: 0,
    rest_day: false,
    focus_min: 0,
    brain_test: false,
  };
}

/** True when the day has anything at all (data from a tracker or the user's own actions). */
export function hasAnyData(f: DayFacts): boolean {
  return (
    f.steps != null ||
    f.sleep_min != null ||
    f.active_min != null ||
    f.workouts > 0 ||
    f.meals > 0 ||
    f.checkin ||
    f.weight_kg != null ||
    f.tasks_done > 0 ||
    (f.focus_min ?? 0) > 0 ||
    Boolean(f.brain_test)
  );
}
