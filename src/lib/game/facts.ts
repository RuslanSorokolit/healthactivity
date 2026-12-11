/** Builds DayFacts from the unified data. Pure: the engine loads the rows. */
import type { DayRecord } from "../data/days";
import { localTimeOf } from "../utils/dates";
import { round } from "../utils/num";
import { emptyFacts, type DayFacts } from "./types";
import { isCheckedIn } from "../work/rules";

const DISTANCE_TYPES = new Set(["run", "walk", "hike", "ride", "swim"]);
const MIN_WORKOUT_S = 600;

export interface FactsInput {
  dates: string[];
  timezone: string;
  days: DayRecord[];
  activities: Array<{ local_date: string; type: string; duration_s: number | null; distance_m: number | null; start_at: string | null }>;
  meals: Array<{ local_date: string; status: string; protein_g: number | string | null }>;
  recs: Array<{ date: string; content: unknown; task_state: unknown }>;
  checkins: Array<{ date: string; energy?: number | null; mood?: number | null; focus?: number | null; drive?: number | null; productivity?: number | null; note?: string | null }>;
  weights: Array<{ date: string; weight_kg: number }>;
  scores: Array<{ date: string; readiness: number | null }>;
  /** Plan sessions the person marked done themselves (workouts the watch did not record). */
  markedSessions?: Array<{ date: string; duration_min: number; kind: string }>;
  /** The app's adaptive step goal in force on a date (wins over the tracker's goal). */
  stepGoalOn?: (date: string) => number | null;
  /** Finished focus sessions and reaction tests (stage 4). */
  focusSessions?: Array<{ date: string; actual_min: number | null }>;
  brainTestDates?: string[];
}

interface RecLike {
  day_type?: string;
  nutrition?: { protein_g?: number };
  tasks?: Array<{ id: string }>;
}

export function buildFacts(input: FactsInput): DayFacts[] {
  const dayBy = new Map(input.days.map((d) => [d.date, d]));
  const recBy = new Map(input.recs.map((r) => [r.date, r]));
  const scoreBy = new Map(input.scores.map((s) => [s.date, s.readiness]));
  const checkinDates = new Set(input.checkins.filter((c) => isCheckedIn(c)).map((c) => c.date));
  const testDates = new Set(input.brainTestDates ?? []);
  const weightBy = new Map<string, number>();
  for (const w of input.weights) weightBy.set(w.date, w.weight_kg);

  return input.dates.map((date) => {
    const f = emptyFacts(date);
    const d = dayBy.get(date);
    if (d) {
      f.steps = d.steps;
      f.step_goal = input.stepGoalOn?.(date) ?? d.step_goal;
      const active = (d.intensity_moderate_min ?? 0) + 2 * (d.intensity_vigorous_min ?? 0);
      f.active_min = d.intensity_moderate_min == null && d.intensity_vigorous_min == null ? null : active;
      f.hrv = d.hrv_ms != null ? round(d.hrv_ms, 1) : null;
      if (d.sleep) {
        f.sleep_min = d.sleep.total_min;
        f.bedtime = d.sleep.bedtime_local;
      }
    }

    let longest = 0;
    for (const a of input.activities) {
      if (a.local_date !== date || (a.duration_s ?? 0) < MIN_WORKOUT_S) continue;
      f.workouts += 1;
      f.workout_min += Math.round((a.duration_s ?? 0) / 60);
      if (DISTANCE_TYPES.has(a.type) && a.distance_m) f.workout_km = round(f.workout_km + a.distance_m / 1000, 2);
      if ((a.duration_s ?? 0) > longest) {
        longest = a.duration_s ?? 0;
        f.workout_type = a.type;
      }
      if (a.start_at) {
        const t = localTimeOf(input.timezone, a.start_at);
        if (t >= "04:00" && t < "07:00") f.early_workout = true;
      }
    }

    if (f.workouts === 0) {
      const marked = (input.markedSessions ?? []).find((s) => s.date === date && s.kind !== "rest");
      if (marked) {
        f.workouts = 1;
        f.workout_min = marked.duration_min;
        f.workout_type = marked.kind;
      }
    }

    let protein = 0;
    for (const m of input.meals) {
      if (m.local_date !== date || m.status !== "ready") continue;
      f.meals += 1;
      protein += Number(m.protein_g ?? 0);
    }
    f.protein_g = f.meals ? Math.round(protein) : null;

    const rec = recBy.get(date);
    if (rec) {
      const c = (rec.content ?? {}) as RecLike;
      const state = (rec.task_state ?? {}) as Record<string, boolean>;
      f.tasks_total = c.tasks?.length ?? 0;
      f.tasks_done = (c.tasks ?? []).filter((t) => state[t.id]).length;
      f.protein_target = typeof c.nutrition?.protein_g === "number" ? c.nutrition.protein_g : null;
      f.rest_day = c.day_type === "rest";
    }

    f.checkin = checkinDates.has(date);
    f.focus_min = (input.focusSessions ?? []).filter((s) => s.date === date).reduce((sum, s) => sum + (s.actual_min ?? 0), 0);
    f.brain_test = testDates.has(date);
    f.weight_kg = weightBy.get(date) ?? null;
    f.readiness = scoreBy.get(date) ?? null;
    return f;
  });
}
