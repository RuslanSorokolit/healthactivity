/**
 * Effort points for one day. Every part is measured against the person's own goal
 * (their step goal, their sleep, their plan for the day), so someone who is just
 * starting can out-score a seasoned athlete by sticking to their plan.
 * The maximum is 210; a solid day is about 100.
 */
import { formatMinutes, plural } from "../utils/dates";
import { fmt } from "../utils/num";
import type { DayFacts, DayPoints, PointsPart } from "./types";

export const DAY_NORM = 100;
export const REST_DAY_NORM = 70;
export const PERFECT_DAY = 150;
export const DEFAULT_STEP_GOAL = 8000;
const MIN_STEP_GOAL = 5000;
const MAX_STEP_GOAL = 20000;
const SLEEP_FULL_MIN = 420;
const SLEEP_ZERO_MIN = 300;

export const PART_MAX = {
  steps: 45,
  active: 45,
  workout: 25,
  sleep: 25,
  tasks: 25,
  food: 15,
  protein: 10,
  checkin: 5,
  weight: 5,
  focus: 10,
} as const;
/** A focus session this long counts as a real block of deep work. */
export const FOCUS_POINTS_MIN = 25;

export function stepGoalOf(f: Pick<DayFacts, "step_goal">): number {
  const g = f.step_goal ?? DEFAULT_STEP_GOAL;
  return Math.min(MAX_STEP_GOAL, Math.max(MIN_STEP_GOAL, g));
}

const mealsWord = (n: number) => (n === 1 ? "приём" : n >= 2 && n <= 4 ? "приёма" : "приёмов");

export function dayPoints(f: DayFacts): DayPoints {
  const parts: PointsPart[] = [];

  const goal = stepGoalOf(f);
  const steps = f.steps ?? 0;
  parts.push({
    key: "steps",
    label: "Шаги",
    points: Math.round(Math.min(steps / goal, 1.5) * 30),
    max: PART_MAX.steps,
    detail: f.steps == null ? "нет данных" : `${fmt(steps)} из ${fmt(goal)}`,
  });

  const active = Math.max(0, f.active_min ?? 0);
  parts.push({
    key: "active",
    label: "Активные минуты",
    points: Math.min(Math.round(active), PART_MAX.active),
    max: PART_MAX.active,
    detail: f.active_min == null ? "нет данных" : `${Math.round(active)} мин`,
  });

  parts.push({
    key: "workout",
    label: "Тренировка",
    points: f.workouts >= 2 ? 25 : f.workouts === 1 ? 15 : 0,
    max: PART_MAX.workout,
    detail: f.workouts === 0 ? "не было" : f.workouts === 1 ? formatMinutes(f.workout_min) : `${f.workouts} ${plural(f.workouts, ["тренировка", "тренировки", "тренировок"])} · ${formatMinutes(f.workout_min)}`,
  });

  let sleepPts = 0;
  if (f.sleep_min != null) {
    if (f.sleep_min >= SLEEP_FULL_MIN) sleepPts = PART_MAX.sleep;
    else if (f.sleep_min > SLEEP_ZERO_MIN) sleepPts = Math.round(((f.sleep_min - SLEEP_ZERO_MIN) / (SLEEP_FULL_MIN - SLEEP_ZERO_MIN)) * 20);
  }
  parts.push({
    key: "sleep",
    label: "Сон 7+ часов",
    points: sleepPts,
    max: PART_MAX.sleep,
    detail: f.sleep_min == null ? "нет данных" : formatMinutes(f.sleep_min),
  });

  const allTasks = f.tasks_total >= 3 && f.tasks_done >= f.tasks_total;
  parts.push({
    key: "tasks",
    label: "Задачи дня",
    points: Math.min(f.tasks_done * 5 + (allTasks ? 5 : 0), PART_MAX.tasks),
    max: PART_MAX.tasks,
    detail: f.tasks_total ? `${f.tasks_done} из ${f.tasks_total}` : "нет плана",
  });

  parts.push({
    key: "food",
    label: "Дневник еды",
    points: Math.min(f.meals * 5, PART_MAX.food),
    max: PART_MAX.food,
    detail: f.meals ? `${f.meals} ${mealsWord(f.meals)}` : "пусто",
  });

  const proteinOk = f.protein_target != null && f.protein_g != null && f.protein_g >= f.protein_target * 0.9;
  parts.push({
    key: "protein",
    label: "Белок по плану",
    points: proteinOk ? PART_MAX.protein : 0,
    max: PART_MAX.protein,
    detail: f.protein_target == null ? "нет цели" : `${Math.round(f.protein_g ?? 0)} из ${f.protein_target} г`,
  });

  parts.push({
    key: "checkin",
    label: "Самочувствие",
    points: f.checkin ? PART_MAX.checkin : 0,
    max: PART_MAX.checkin,
    detail: f.checkin ? "отмечено" : "не отмечено",
  });

  parts.push({
    key: "weight",
    label: "Взвешивание",
    points: f.weight_kg != null ? PART_MAX.weight : 0,
    max: PART_MAX.weight,
    detail: f.weight_kg != null ? "записано" : "не было",
  });

  const focusMin = f.focus_min ?? 0;
  const deepWork = focusMin >= FOCUS_POINTS_MIN;
  parts.push({
    key: "focus",
    label: "Фокус и мозг",
    points: (deepWork ? 5 : 0) + (f.brain_test ? 5 : 0),
    max: PART_MAX.focus,
    detail: [focusMin ? `фокус ${formatMinutes(focusMin)}` : null, f.brain_test ? "тест реакции" : null].filter(Boolean).join(" · ") || "не было",
  });

  return {
    date: f.date,
    points: parts.reduce((s, p) => s + p.points, 0),
    goal: f.rest_day ? REST_DAY_NORM : DAY_NORM,
    parts,
  };
}

/** Short tips for the parts that still have points left today. */
export function pointsTips(p: DayPoints): Array<{ key: string; text: string; gain: number }> {
  const tips: Array<{ key: string; text: string; gain: number }> = [];
  const part = (k: string) => p.parts.find((x) => x.key === k)!;
  if (part("checkin").points === 0) tips.push({ key: "checkin", text: "Отметьте самочувствие на экране «Сегодня»", gain: PART_MAX.checkin });
  if (part("food").points < PART_MAX.food) tips.push({ key: "food", text: "Сфотографируйте приём пищи", gain: 5 });
  if (part("tasks").points < PART_MAX.tasks && part("tasks").detail !== "нет плана") tips.push({ key: "tasks", text: "Выполните задачи дня из совета", gain: PART_MAX.tasks - part("tasks").points });
  if (part("steps").points < 30) tips.push({ key: "steps", text: "Доберите шаги до цели (засчитаются после синхронизации часов)", gain: 30 - part("steps").points });
  if (part("workout").points === 0) tips.push({ key: "workout", text: "Сделайте тренировку от 10 минут", gain: 15 });
  if (part("weight").points === 0) tips.push({ key: "weight", text: "Взвесьтесь утром и запишите вес", gain: PART_MAX.weight });
  if (part("focus").points < PART_MAX.focus) tips.push({ key: "focus", text: `Сессия фокуса от ${FOCUS_POINTS_MIN} минут или тест реакции в разделе «Фокус»`, gain: 5 });
  return tips;
}
