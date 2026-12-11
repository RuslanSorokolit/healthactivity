/**
 * Personal patterns: compares the person's own days with each other ("after evenings with a
 * late bedtime your sleep score is lower") and keeps only clear, repeated differences.
 * Pure and deterministic, so every insight can be explained with its numbers.
 */
import type { DayRecord } from "../data/days";
import { activityLoad, type LoadActivity } from "../metrics/load";
import { addDays, formatMinutes, localTimeOf, plural, weekdayIndex } from "../utils/dates";
import { mean, round, stdev } from "../utils/num";

export interface LearnDay {
  date: string;
  steps: number | null;
  sleep_min: number | null;
  sleep_score: number | null;
  /** Bedtime as minutes after 18:00 (23:30 → 330, 01:00 → 420). */
  bedtime_min: number | null;
  hrv: number | null;
  rhr: number | null;
  readiness: number | null;
  stress: number | null;
  workout_min: number;
  workout_load: number;
  /** Local start hour of the latest workout of the day (decimal). */
  workout_hour: number | null;
  energy: number | null;
  mood: number | null;
  focus: number | null;
  /** Local hour of the last meal logged that day (decimal). */
  last_meal_hour: number | null;
  /** Median reaction time of the day's first test, ms (one kind of screen only). */
  reaction_ms: number | null;
  /** Deep-work minutes from focus sessions. */
  focus_min: number;
  /** Average rating of the day's focus sessions, 1–5. */
  focus_rating: number | null;
  /** Brain habits from the check-in (null = not answered). */
  caffeine_late: boolean | null;
  morning_light: boolean | null;
  breath: boolean | null;
  /** Standard drinks that evening (null when the person does not log alcohol at all). */
  alcohol: number | null;
  /** Drive (desire to act), 1–5, from the morning check-in. */
  drive?: number | null;
  /** How productive the day was, 1–5 (evening check-in or the next morning). */
  productivity?: number | null;
  /** A main task was set for the day. */
  has_goal?: boolean;
  /** The main task: done 1, partly 0.5, not done 0 (null: no task or not answered). */
  goal_done?: number | null;
  /** Local start hour of the earliest workout of the day (decimal). */
  first_workout_hour?: number | null;
  /** Drinks logged that day, ml (null: nothing logged that day). */
  water_ml?: number | null;
}

export interface LearnInput {
  dates: string[];
  timezone: string;
  days: DayRecord[];
  activities: Array<LoadActivity & { start_at: string | null }>;
  checkins: Array<{
    date: string;
    energy?: number | null;
    mood?: number | null;
    focus?: number | null;
    habits?: unknown;
    drive?: number | null;
    productivity?: number | null;
    goal?: string | null;
    goal_status?: string | null;
  }>;
  meals: Array<{ local_date: string; eaten_at: string; status: string }>;
  scores: Array<{ date: string; readiness: number | null }>;
  brainTests?: Array<{ date: string; taken_at: string; device: string; median_ms: number }>;
  focusSessions?: Array<{ date: string; status: string; actual_min: number | null; rating: number | null }>;
  /** Private alcohol log rows (evening date, standard drinks). */
  alcohol?: Array<{ date: string; std_drinks: number }>;
  /** Water and other drinks (only rows; days without rows stay null). */
  water?: Array<{ date: string; volume_ml: number }>;
}

const GOAL_SCORE: Record<string, number> = { done: 1, partly: 0.5, not: 0 };

const habit = (habits: unknown, key: string): boolean | null => {
  const v = (habits as Record<string, unknown> | null | undefined)?.[key];
  return typeof v === "boolean" ? v : null;
};

const hourOf = (tz: string, at: string) => {
  const [h, m] = localTimeOf(tz, at).split(":").map(Number);
  return h + m / 60;
};

export function bedtimeMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const mins = h * 60 + m - 18 * 60;
  return mins < 0 ? mins + 24 * 60 : mins;
}

export function minutesToClock(minAfter18: number): string {
  const total = (Math.round(minAfter18 / 15) * 15 + 18 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function buildLearnDays(input: LearnInput): LearnDay[] {
  const dayBy = new Map(input.days.map((d) => [d.date, d]));
  const scoreBy = new Map(input.scores.map((s) => [s.date, s.readiness]));
  const checkinBy = new Map(input.checkins.map((c) => [c.date, c]));
  // Touch and mouse results differ by tens of ms: learn from the screen used most.
  const tests = input.brainTests ?? [];
  const touch = tests.filter((t) => t.device === "touch").length;
  const device = touch >= tests.length - touch ? "touch" : "mouse";
  const firstTest = new Map<string, number>();
  for (const t of [...tests].filter((t) => t.device === device).sort((a, b) => (a.taken_at < b.taken_at ? -1 : 1))) {
    if (!firstTest.has(t.date)) firstTest.set(t.date, t.median_ms);
  }
  const focusBy = new Map<string, { min: number; ratings: number[] }>();
  for (const f of input.focusSessions ?? []) {
    if (f.status !== "done") continue;
    const e = focusBy.get(f.date) ?? { min: 0, ratings: [] };
    e.min += f.actual_min ?? 0;
    if (f.rating != null) e.ratings.push(f.rating);
    focusBy.set(f.date, e);
  }
  // Someone who logs alcohol at all is taken as sober on the evenings without entries.
  const drinks = new Map<string, number>();
  for (const a of input.alcohol ?? []) drinks.set(a.date, (drinks.get(a.date) ?? 0) + Number(a.std_drinks));
  const logsAlcohol = drinks.size > 0;
  const waterBy = new Map<string, number>();
  for (const w of input.water ?? []) waterBy.set(w.date, (waterBy.get(w.date) ?? 0) + Number(w.volume_ml));
  return input.dates.map((date) => {
    const d = dayBy.get(date);
    const acts = input.activities.filter((a) => a.local_date === date && (a.duration_s ?? 0) >= 600);
    const latest = acts.filter((a) => a.start_at).map((a) => hourOf(input.timezone, a.start_at!));
    const meals = input.meals.filter((m) => m.local_date === date && m.status === "ready").map((m) => hourOf(input.timezone, m.eaten_at));
    const c = checkinBy.get(date);
    return {
      date,
      steps: d?.steps ?? null,
      sleep_min: d?.sleep?.total_min ?? null,
      sleep_score: d?.sleep?.score ?? null,
      bedtime_min: bedtimeMinutes(d?.sleep?.bedtime_local),
      hrv: d?.hrv_ms ?? null,
      rhr: d?.resting_hr ?? null,
      readiness: scoreBy.get(date) ?? null,
      stress: d?.stress_avg ?? null,
      workout_min: Math.round(acts.reduce((s, a) => s + (a.duration_s ?? 0), 0) / 60),
      workout_load: round(acts.reduce((s, a) => s + activityLoad(a), 0), 1),
      workout_hour: latest.length ? Math.max(...latest) : null,
      energy: c?.energy ?? null,
      mood: c?.mood ?? null,
      focus: c?.focus ?? null,
      last_meal_hour: meals.length ? Math.max(...meals) : null,
      reaction_ms: firstTest.get(date) ?? null,
      focus_min: focusBy.get(date)?.min ?? 0,
      focus_rating: focusBy.get(date)?.ratings.length ? round(mean(focusBy.get(date)!.ratings)!, 2) : null,
      caffeine_late: habit(c?.habits, "caffeine_late"),
      morning_light: habit(c?.habits, "morning_light"),
      breath: habit(c?.habits, "breath"),
      alcohol: logsAlcohol ? round(drinks.get(date) ?? 0, 1) : null,
      drive: c?.drive ?? null,
      productivity: c?.productivity ?? null,
      has_goal: Boolean(c?.goal?.trim()),
      goal_done: c?.goal?.trim() && c.goal_status && c.goal_status in GOAL_SCORE ? GOAL_SCORE[c.goal_status] : null,
      first_workout_hour: latest.length ? Math.min(...latest) : null,
      water_ml: waterBy.get(date) ?? null,
    };
  });
}

export interface Comparison {
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  diff: number;
  /** Effect size: difference in pooled standard deviations. */
  d: number;
}

/** Group A (x = true) against group B (x = false); pairs with a null side are ignored. */
export function compareGroups(
  pairs: Array<[boolean | null, number | null]>,
  opts: { minEach?: number; minAbs: number; minD?: number },
): Comparison | null {
  const a: number[] = [];
  const b: number[] = [];
  for (const [x, y] of pairs) {
    if (x == null || y == null || !Number.isFinite(y)) continue;
    (x ? a : b).push(y);
  }
  const minEach = opts.minEach ?? 4;
  if (a.length < minEach || b.length < minEach) return null;
  const meanA = mean(a)!;
  const meanB = mean(b)!;
  const diff = meanA - meanB;
  const sa = stdev(a) ?? 0;
  const sb = stdev(b) ?? 0;
  const pooled = Math.sqrt(((a.length - 1) * sa ** 2 + (b.length - 1) * sb ** 2) / (a.length + b.length - 2));
  const d = pooled > 0 ? diff / pooled : diff !== 0 ? 9 : 0;
  if (Math.abs(diff) < opts.minAbs || Math.abs(d) < (opts.minD ?? 0.5)) return null;
  return { nA: a.length, nB: b.length, meanA, meanB, diff, d: round(d, 2) };
}

export interface FoundInsight {
  key: string;
  title: string;
  body: string;
  strength: number;
  data: Record<string, unknown>;
}

const n1 = (v: number) => round(v, 1).toString().replace(".", ",");
const n0 = (v: number) => Math.round(v).toLocaleString("ru-RU");
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const nights = (n: number) => `${n} ${plural(n, ["ночь", "ночи", "ночей"])}`;

function quantile(values: number[], q: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

const WEEKDAY_IN = ["по понедельникам", "по вторникам", "по средам", "по четвергам", "по пятницам", "по субботам", "по воскресеньям"];

/** Minimum days of data before patterns are searched at all. */
export const MIN_LEARN_DAYS = 14;

/**
 * All patterns that hold in these days, strongest first. `stepGoal` is the person's current
 * step target, used to split active and quiet days.
 */
export function findPatterns(daysIn: LearnDay[], stepGoal: number): FoundInsight[] {
  const by = new Map(daysIn.map((d) => [d.date, d]));
  const withData = daysIn.filter((d) => d.steps != null || d.sleep_min != null || d.hrv != null);
  if (withData.length < MIN_LEARN_DAYS) return [];
  const next = (d: LearnDay) => by.get(addDays(d.date, 1)) ?? null;
  const prev = (d: LearnDay) => by.get(addDays(d.date, -1)) ?? null;
  const out: FoundInsight[] = [];
  const push = (key: string, title: string, body: string, c: Comparison, extra: Record<string, unknown> = {}) =>
    out.push({ key, title, body, strength: Math.abs(c.d), data: { ...c, meanA: round(c.meanA, 1), meanB: round(c.meanB, 1), diff: round(c.diff, 1), ...extra } });

  // 1. Bedtime → sleep score and HRV of the same night.
  const beds = daysIn.map((d) => d.bedtime_min).filter((v): v is number => v != null);
  const bedMed = quantile(beds, 0.5);
  if (bedMed != null && beds.length >= 10) {
    const early = bedMed - 30;
    const late = bedMed + 30;
    const split = (d: LearnDay) => (d.bedtime_min == null ? null : d.bedtime_min <= early ? true : d.bedtime_min >= late ? false : null);
    const c = compareGroups(daysIn.map((d) => [split(d), d.sleep_score]), { minAbs: 5 });
    if (c) {
      const better = c.diff > 0;
      push(
        "bedtime_sleep",
        better ? "Ранний отбой — сон лучше" : "Поздний отбой вам не мешает",
        `Когда вы ложитесь до ${minutesToClock(early)}, оценка сна в среднем ${n0(c.meanA)}, а после ${minutesToClock(late)} — ${n0(c.meanB)} (${nights(c.nA)} и ${nights(c.nB)}).`,
        c,
        { early: minutesToClock(early), late: minutesToClock(late) },
      );
    }
    const h = compareGroups(daysIn.map((d) => [split(d), d.hrv]), { minAbs: 3 });
    if (h) {
      push(
        "bedtime_hrv",
        h.diff > 0 ? "Ранний отбой поднимает HRV" : "HRV выше после позднего отбоя",
        `После отбоя до ${minutesToClock(early)} HRV утром в среднем ${n0(h.meanA)} мс, после ${minutesToClock(late)} — ${n0(h.meanB)} мс.`,
        h,
      );
    }
  }

  // 2. Yesterday's steps → today's readiness.
  {
    const split = (d: LearnDay) => {
      const p = prev(d);
      if (p?.steps == null) return null;
      return p.steps >= stepGoal ? true : p.steps < stepGoal * 0.7 ? false : null;
    };
    const c = compareGroups(daysIn.map((d) => [split(d), d.readiness]), { minAbs: 5 });
    if (c) {
      push(
        "steps_readiness",
        c.diff > 0 ? "Шаги вчера — готовность сегодня" : "После очень активных дней нужен отдых",
        `После дней с ${n0(stepGoal)}+ шагами ваша готовность на следующее утро в среднем ${n0(c.meanA)}, после дней меньше ${n0(stepGoal * 0.7)} шагов — ${n0(c.meanB)}.`,
        c,
      );
    }
  }

  // 3. Steps → sleep the next night.
  {
    const split = (d: LearnDay) => (d.steps == null ? null : d.steps >= stepGoal ? true : d.steps < stepGoal * 0.7 ? false : null);
    const c = compareGroups(daysIn.map((d) => [split(d), next(d)?.sleep_score ?? null]), { minAbs: 5 });
    if (c) {
      push(
        "steps_sleep",
        c.diff > 0 ? "Активный день — крепче сон" : "Активные дни мешают сну",
        `В ночи после дней с ${n0(stepGoal)}+ шагами оценка сна в среднем ${n0(c.meanA)}, после спокойных дней — ${n0(c.meanB)}.`,
        c,
      );
    }
  }

  // 4. Evening workouts → sleep that night.
  {
    const split = (d: LearnDay) => (d.workout_min < 15 ? false : d.workout_hour == null ? null : d.workout_hour >= 19 ? true : null);
    const c = compareGroups(daysIn.map((d) => [split(d), next(d)?.sleep_score ?? null]), { minAbs: 5, minEach: 3 });
    if (c) {
      push(
        "evening_workout_sleep",
        c.diff < 0 ? "Вечерние тренировки ухудшают сон" : "Вечерние тренировки сну не мешают",
        `После тренировок, начатых после 19:00, оценка сна в среднем ${n0(c.meanA)}, в остальные ночи — ${n0(c.meanB)}.`,
        c,
      );
    }
  }

  // 5. Hard training → HRV next morning.
  {
    const loads = daysIn.map((d) => d.workout_load).filter((v) => v > 0);
    const hard = quantile(loads, 0.6);
    if (hard != null && loads.length >= 6) {
      const split = (d: LearnDay) => (d.workout_load >= hard && d.workout_load > 0 ? true : d.workout_load === 0 ? false : null);
      const c = compareGroups(daysIn.map((d) => [split(d), next(d)?.hrv ?? null]), { minAbs: 3, minEach: 3 });
      if (c) {
        push(
          "hard_day_hrv",
          c.diff < 0 ? "Тяжёлые тренировки снижают HRV на сутки" : "После тренировок HRV растёт",
          `Утром после тяжёлых тренировок HRV в среднем ${n0(c.meanA)} мс, после дней отдыха — ${n0(c.meanB)} мс. ${c.diff < 0 ? "Ставьте после них лёгкий день." : "Ваш организм хорошо переносит нагрузку."}`,
          c,
        );
      }
    }
  }

  // 6. Sleep length → energy and focus that day (from the check-in).
  {
    const split = (d: LearnDay) => (d.sleep_min == null ? null : d.sleep_min >= 420 ? true : d.sleep_min < 390 ? false : null);
    const e = compareGroups(daysIn.map((d) => [split(d), d.energy]), { minAbs: 0.5, minEach: 3 });
    if (e) {
      push(
        "sleep_energy",
        "Сон 7+ часов — больше энергии",
        `В дни после сна 7+ часов вы оцениваете энергию в среднем на ${n1(e.meanA)} из 5, после сна меньше 6,5 часа — на ${n1(e.meanB)}.`,
        e,
      );
    }
    const f = compareGroups(daysIn.map((d) => [split(d), d.focus]), { minAbs: 0.5, minEach: 3 });
    if (f) {
      push(
        "sleep_focus",
        "Сон 7+ часов — лучше фокус",
        `Фокус после сна 7+ часов в среднем ${n1(f.meanA)} из 5, после короткого сна — ${n1(f.meanB)}.`,
        f,
      );
    }
    const s = compareGroups(daysIn.map((d) => [split(d), d.stress]), { minAbs: 4 });
    if (s) {
      push(
        "sleep_stress",
        s.diff < 0 ? "Выспались — меньше стресса" : "Стресс не зависит от сна",
        `После сна 7+ часов средний стресс за день ${n0(s.meanA)}, после короткого сна — ${n0(s.meanB)}.`,
        s,
      );
    }
  }

  // 7. Workout days → mood.
  {
    const split = (d: LearnDay) => (d.workout_min >= 20 ? true : d.workout_min === 0 ? false : null);
    const c = compareGroups(daysIn.map((d) => [split(d), d.mood]), { minAbs: 0.5, minEach: 3 });
    if (c && c.diff > 0) {
      push("workout_mood", "Тренировка поднимает настроение", `В дни с тренировкой настроение в среднем ${n1(c.meanA)} из 5, без неё — ${n1(c.meanB)}.`, c);
    }
  }

  // 8. Late dinner → sleep that night.
  {
    const split = (d: LearnDay) => (d.last_meal_hour == null ? null : d.last_meal_hour >= 21 ? true : d.last_meal_hour < 20 ? false : null);
    const c = compareGroups(daysIn.map((d) => [split(d), next(d)?.sleep_score ?? null]), { minAbs: 5, minEach: 3 });
    if (c) {
      push(
        "late_meal_sleep",
        c.diff < 0 ? "Поздний ужин мешает сну" : "Поздний ужин сну не мешает",
        `Когда последний приём пищи после 21:00, оценка сна в среднем ${n0(c.meanA)}, если до 20:00 — ${n0(c.meanB)}.`,
        c,
      );
    }
  }

  // 9. High stress → readiness the next morning.
  {
    const stresses = daysIn.map((d) => d.stress).filter((v): v is number => v != null);
    const hi = quantile(stresses, 0.7);
    const lo = quantile(stresses, 0.3);
    if (hi != null && lo != null && hi - lo >= 6) {
      const split = (d: LearnDay) => (d.stress == null ? null : d.stress >= hi ? true : d.stress <= lo ? false : null);
      const c = compareGroups(daysIn.map((d) => [split(d), next(d)?.readiness ?? null]), { minAbs: 5, minEach: 3 });
      if (c && c.diff < 0) {
        push(
          "stress_readiness",
          "Стресс днём — ниже готовность утром",
          `После дней со стрессом ${n0(hi)}+ готовность утром в среднем ${n0(c.meanA)}, после спокойных дней — ${n0(c.meanB)}. В такие вечера помогают прогулка и дыхание.`,
          c,
        );
      }
    }
  }

  // 11. Sleep → reaction time and focus quality (brain).
  {
    const split = (d: LearnDay) => (d.sleep_min == null ? null : d.sleep_min >= 420 ? true : d.sleep_min < 390 ? false : null);
    const r = compareGroups(daysIn.map((d) => [split(d), d.reaction_ms]), { minAbs: 15, minEach: 3 });
    if (r && r.diff < 0) {
      push(
        "sleep_reaction",
        "Выспались — реакция быстрее",
        `После сна 7+ часов ваша реакция в среднем ${n0(r.meanA)} мс, после сна меньше 6,5 часа — ${n0(r.meanB)} мс. Медленная реакция — честный признак усталости мозга.`,
        r,
      );
    }
    const q = compareGroups(daysIn.map((d) => [split(d), d.focus_rating]), { minAbs: 0.5, minEach: 3 });
    if (q && q.diff > 0) {
      push(
        "sleep_focus_sessions",
        "Выспались — глубже работа",
        `Сессии фокуса после сна 7+ часов вы оцениваете в среднем на ${n1(q.meanA)} из 5, после короткого сна — на ${n1(q.meanB)}.`,
        q,
      );
    }
  }

  // 12. Brain habits → the night after (score when the tracker gives one, else minutes).
  const nightAfter = (key: "caffeine_late" | "morning_light", minAbs: number) => {
    const pairs = (v: (d: LearnDay) => number | null) => daysIn.map((d): [boolean | null, number | null] => [d[key], v(d)]);
    const byScore = compareGroups(pairs((d) => next(d)?.sleep_score ?? null), { minAbs, minEach: 3 });
    if (byScore) return { c: byScore, unit: "score" as const };
    const byMin = compareGroups(pairs((d) => next(d)?.sleep_min ?? null), { minAbs: 15, minEach: 3 });
    return byMin ? { c: byMin, unit: "min" as const } : null;
  };
  const sleepVal = (v: number, unit: "score" | "min") => (unit === "score" ? `оценка сна ${n0(v)}` : `сон ${formatMinutes(v)}`);
  {
    const res = nightAfter("caffeine_late", 5);
    if (res) {
      const { c, unit } = res;
      push(
        "caffeine_sleep",
        c.diff < 0 ? "Поздний кофеин ухудшает сон" : "Поздний кофеин вашему сну не мешает",
        `В ночи после кофеина во второй половине дня ${sleepVal(c.meanA, unit)}, без него — ${sleepVal(c.meanB, unit)}.`,
        c,
        { unit },
      );
    }
  }
  {
    const res = nightAfter("morning_light", 5);
    if (res && res.c.diff > 0) {
      const { c, unit } = res;
      push(
        "light_sleep",
        "Утренний свет — лучше сон",
        `После дней, когда вы утром были на дневном свету, ${sleepVal(c.meanA, unit)}, в остальные — ${sleepVal(c.meanB, unit)}.`,
        c,
        { unit },
      );
    }
  }

  // 14. Alcohol (2+ standard drinks against a sober evening) → the night and the morning after.
  {
    const split = (d: LearnDay) => (d.alcohol == null ? null : d.alcohol >= 2 ? true : d.alcohol === 0 ? false : null);
    const pairs = (v: (d: LearnDay) => number | null) => daysIn.map((d): [boolean | null, number | null] => [split(d), v(d)]);
    const hrv = compareGroups(pairs((d) => next(d)?.hrv ?? null), { minAbs: 3, minEach: 3 });
    if (hrv && hrv.diff < 0) {
      push(
        "alcohol_hrv",
        "Алкоголь снижает восстановление",
        `Утром после вечеров с алкоголем (2+ порции) ваш HRV в среднем ${n0(hrv.meanA)} мс, после вечеров без него — ${n0(hrv.meanB)} мс.`,
        hrv,
      );
    }
    const sleep = compareGroups(pairs((d) => next(d)?.sleep_score ?? null), { minAbs: 5, minEach: 3 });
    if (sleep && sleep.diff < 0) {
      push(
        "alcohol_sleep",
        "После алкоголя сон хуже",
        `В ночи после алкоголя оценка сна в среднем ${n0(sleep.meanA)}, в трезвые ночи — ${n0(sleep.meanB)}, даже если спите столько же.`,
        sleep,
      );
    }
    const rhr = compareGroups(pairs((d) => next(d)?.rhr ?? null), { minAbs: 3, minEach: 3 });
    if (rhr && rhr.diff > 0) {
      push(
        "alcohol_rhr",
        "После алкоголя пульс покоя выше",
        `Утром после вечеров с алкоголем пульс покоя в среднем ${n0(rhr.meanA)}, после трезвых — ${n0(rhr.meanB)} уд/мин. Сердце дольше восстанавливается.`,
        rhr,
      );
    }
  }

  // 13. Workout → focus (check-in).
  {
    const split = (d: LearnDay) => (d.workout_min >= 20 ? true : d.workout_min === 0 ? false : null);
    const c = compareGroups(daysIn.map((d) => [split(d), d.focus]), { minAbs: 0.5, minEach: 3 });
    if (c && c.diff > 0) {
      push("workout_focus", "Тренировка — яснее голова", `В дни с тренировкой вы оцениваете фокус в среднем на ${n1(c.meanA)} из 5, без неё — на ${n1(c.meanB)}.`, c);
    }
  }

  // 10. The quietest weekday for steps.
  {
    const groups: number[][] = Array.from({ length: 7 }, () => []);
    for (const d of daysIn) if (d.steps != null && d.steps > 300) groups[weekdayIndex(d.date)].push(d.steps);
    const means = groups.map((g) => (g.length >= 3 ? mean(g)! : null));
    let worst = -1;
    for (let i = 0; i < 7; i++) if (means[i] != null && (worst < 0 || means[i]! < means[worst]!)) worst = i;
    if (worst >= 0) {
      const rest = groups.filter((_, i) => i !== worst).flat();
      const restMean = mean(rest);
      if (restMean && rest.length >= 9 && means[worst]! <= restMean * 0.75) {
        const drop = Math.round((1 - means[worst]! / restMean) * 100);
        out.push({
          key: "weekday_steps",
          title: `${cap(WEEKDAY_IN[worst])} меньше движения`,
          body: `${cap(WEEKDAY_IN[worst])} вы проходите в среднем ${n0(means[worst]!)} шагов — на ${drop}% меньше, чем в другие дни. Хороший день для запланированной прогулки.`,
          strength: round(drop / 25, 2),
          data: { weekday: worst, mean: Math.round(means[worst]!), others: Math.round(restMean), n: groups[worst].length },
        });
      }
    }
  }

  return out.sort((a, b) => b.strength - a.strength);
}

/** How many days of data the app has to learn from (for the "learning…" progress). */
export function learnDataDays(daysIn: LearnDay[]): number {
  return daysIn.filter((d) => d.steps != null || d.sleep_min != null || d.hrv != null).length;
}
