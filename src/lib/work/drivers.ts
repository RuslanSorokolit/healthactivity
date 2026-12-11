/**
 * What drives the person's productivity, drive and "main task done": compares their own
 * days with each other (after 7+ hours of sleep against short nights, days with a workout
 * against days without, and so on). Honest by design:
 * - at least MIN_EACH days on each side, or the factor shows "мало данных";
 * - one test per factor: productivity (drive or "main task done" only when productivity has too
 *   few days), so the checks do not multiply;
 * - "заметно" only when the difference is big (≥ 0.4 points on the 1–5 scale, or 20 points of
 *   "главное сделано"), at least half a standard deviation, and Welch's t ≥ CLEAR_T (about
 *   p < 0.02): stricter than the usual 0.05 because several factors are checked at once. In
 *   simulations with random data about 2% of factors come out "заметно";
 * - a smaller or less certain difference is "намечается" (may still be chance), and no
 *   difference is said plainly.
 * It shows a link in the person's own data, not a proven cause. Pure: safe to test.
 */
import type { FoundInsight, LearnDay } from "../learning/patterns";
import { minutesToClock } from "../learning/patterns";
import { addDays, plural } from "../utils/dates";
import { mean, round, stdev } from "../utils/num";

export type Outcome = "productivity" | "drive" | "goal";
export type Verdict = "clear" | "hint" | "none" | "few";

export const MIN_EACH = 5;
export const CLEAR_T = 2.5;
const HINT_T = 2;
/** Rated days before the first conclusions are shown at all. */
export const MIN_RATED_DAYS = 14;

export const OUTCOME_LABEL: Record<Outcome, string> = {
  productivity: "Продуктивность",
  drive: "Драйв",
  goal: "Главное сделано",
};

/** Cycle phase on a date (women's accounts with logged periods), for one more factor. */
export type PhaseOf = (date: string) => "menstrual" | "follicular" | "ovulation" | "luteal" | "late_luteal" | null;

export interface Stats {
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  diff: number;
  /** Effect size (difference in pooled standard deviations). */
  d: number;
  /** Welch's t. */
  t: number;
}

/** Group A against group B, with effect size and Welch's t. Null when either side is empty. */
export function welch(a: number[], b: number[]): Stats | null {
  if (!a.length || !b.length) return null;
  const meanA = mean(a)!;
  const meanB = mean(b)!;
  const diff = meanA - meanB;
  const va = a.length > 1 ? stdev(a)! ** 2 : 0;
  const vb = b.length > 1 ? stdev(b)! ** 2 : 0;
  const pooledN = a.length + b.length - 2;
  const pooled = pooledN > 0 ? Math.sqrt(((a.length - 1) * va + (b.length - 1) * vb) / pooledN) : 0;
  const se = Math.sqrt(va / a.length + vb / b.length);
  const big = diff === 0 ? 0 : Math.sign(diff) * 99;
  return {
    nA: a.length,
    nB: b.length,
    meanA,
    meanB,
    diff,
    d: pooled > 0 ? diff / pooled : big,
    t: se > 0 ? diff / se : big,
  };
}

export function verdictOf(s: Stats | null, outcome: Outcome): Verdict {
  if (!s || s.nA < MIN_EACH || s.nB < MIN_EACH) return "few";
  const minAbs = outcome === "goal" ? 0.2 : 0.4;
  const ad = Math.abs(s.d);
  if (Math.abs(s.diff) >= minAbs && ad >= 0.5 && Math.abs(s.t) >= CLEAR_T) return "clear";
  if (Math.abs(s.diff) >= minAbs * 0.75 && ad >= 0.4 && Math.abs(s.t) >= HINT_T) return "hint";
  return "none";
}

interface Factor {
  key: string;
  /** Short name of the A side, for the list and the "recipe" ("Сон 7+ часов"). */
  short: string;
  /** Short name of the B side, used when B is the better side ("Трезвый вечер накануне"). */
  shortB: string;
  /** "after 7+ hours of sleep" / "after less than 6.5 hours" — phrases for the sentence. */
  a: string;
  b: string;
  split: (d: LearnDay, prev: LearnDay | null) => boolean | null;
}

function quantile(values: number[], q: number): number | null {
  const v = [...values].sort((x, y) => x - y);
  if (!v.length) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

const litresText = (ml: number) => `${String(round(ml / 1000, 1)).replace(".", ",")} л`;

/** The factors that make sense for this person's data (no alcohol factor for someone who never logs it, etc.). */
function factorsFor(days: LearnDay[], phaseOf?: PhaseOf | null): Factor[] {
  const out: Factor[] = [
    {
      key: "sleep7",
      short: "Сон 7+ часов",
      shortB: "Сон меньше 6,5 часа",
      a: "после сна 7+ часов",
      b: "после сна меньше 6,5 часа",
      split: (d) => (d.sleep_min == null ? null : d.sleep_min >= 420 ? true : d.sleep_min < 390 ? false : null),
    },
  ];
  const beds = days.map((d) => d.bedtime_min).filter((v): v is number => v != null);
  const bedMed = beds.length >= 10 ? quantile(beds, 0.5) : null;
  if (bedMed != null) {
    const early = bedMed - 30;
    const late = bedMed + 30;
    out.push({
      key: "bed_early",
      short: `Отбой до ${minutesToClock(early)}`,
      shortB: `Отбой после ${minutesToClock(late)}`,
      a: `после отбоя до ${minutesToClock(early)}`,
      b: `после отбоя позже ${minutesToClock(late)}`,
      split: (d) => (d.bedtime_min == null ? null : d.bedtime_min <= early ? true : d.bedtime_min >= late ? false : null),
    });
  }
  const workoutDays = days.filter((d) => d.workout_min >= 20).length;
  if (workoutDays > 0) {
    out.push({
      key: "workout",
      short: "Тренировка в этот день",
      shortB: "День без тренировки",
      a: "в дни с тренировкой",
      b: "без неё",
      split: (d) => (d.workout_min >= 20 ? true : d.workout_min === 0 ? false : null),
    });
    // Morning workouts as their own factor only when some workouts are later in the day.
    const morning = days.filter((d) => d.workout_min >= 15 && d.first_workout_hour != null && d.first_workout_hour < 12).length;
    const later = days.filter((d) => d.workout_min >= 15 && d.first_workout_hour != null && d.first_workout_hour >= 12).length;
    if (morning >= 3 && later >= 3) {
      out.push({
        key: "workout_morning",
        short: "Тренировка до полудня",
        shortB: "Без утренней тренировки",
        a: "в дни с тренировкой до полудня",
        b: "в дни без тренировки",
        split: (d) => (d.workout_min >= 15 && d.first_workout_hour != null && d.first_workout_hour < 12 ? true : d.workout_min === 0 ? false : null),
      });
    }
  }
  if (days.some((d) => d.alcohol != null && d.alcohol > 0)) {
    out.push({
      key: "alcohol",
      short: "Алкоголь накануне",
      shortB: "Трезвый вечер накануне",
      a: "после вечера с алкоголем (2+ порции)",
      b: "после трезвого вечера",
      split: (_d, p) => (p?.alcohol == null ? null : p.alcohol >= 2 ? true : p.alcohol === 0 ? false : null),
    });
  }
  const ready = days.map((d) => d.readiness).filter((v): v is number => v != null);
  const hi = ready.length >= 10 ? quantile(ready, 0.67) : null;
  const lo = ready.length >= 10 ? quantile(ready, 0.33) : null;
  if (hi != null && lo != null && hi - lo >= 8) {
    const h = Math.round(hi);
    const l = Math.round(lo);
    out.push({
      key: "readiness",
      short: `Готовность ${h}+`,
      shortB: `Готовность ниже ${l}`,
      a: `при готовности ${h}+`,
      b: `при готовности ниже ${l}`,
      split: (d) => (d.readiness == null ? null : d.readiness >= h ? true : d.readiness < l ? false : null),
    });
  }
  if (days.filter((d) => d.caffeine_late != null).length >= 2 * MIN_EACH) {
    out.push({
      key: "caffeine_late",
      short: "Кофеин после обеда накануне",
      shortB: "Без позднего кофеина накануне",
      a: "после позднего кофеина накануне",
      b: "без него",
      split: (_d, p) => p?.caffeine_late ?? null,
    });
  }
  if (days.filter((d) => d.morning_light != null).length >= 2 * MIN_EACH) {
    out.push({
      key: "morning_light",
      short: "Дневной свет утром",
      shortB: "Без утреннего света",
      a: "в дни с утренним светом",
      b: "без него",
      split: (d) => d.morning_light,
    });
  }
  const water = days.map((d) => d.water_ml).filter((v): v is number => v != null && v > 0);
  if (water.length >= 10) {
    const top = quantile(water, 0.6)!;
    const bottom = quantile(water, 0.4)!;
    if (top - bottom >= 300) {
      out.push({
        key: "water",
        short: `Напитков ${litresText(top)}+`,
        shortB: `Напитков меньше ${litresText(bottom)}`,
        a: `в дни, когда выпито ${litresText(top)}+`,
        b: `меньше ${litresText(bottom)}`,
        split: (d) => (d.water_ml == null || d.water_ml <= 0 ? null : d.water_ml >= top ? true : d.water_ml < bottom ? false : null),
      });
    }
  }
  if (phaseOf) {
    out.push({
      key: "cycle",
      short: "Перед месячными и первые их дни",
      shortB: "Первая половина цикла",
      a: "перед месячными и в первые их дни",
      b: "в первой половине цикла",
      split: (d) => {
        const ph = phaseOf(d.date);
        return ph === "late_luteal" || ph === "menstrual" ? true : ph === "follicular" || ph === "ovulation" ? false : null;
      },
    });
  }
  return out;
}

const VALUE: Record<Outcome, (d: LearnDay) => number | null> = {
  productivity: (d) => d.productivity ?? null,
  drive: (d) => d.drive ?? null,
  goal: (d) => d.goal_done ?? null,
};

export interface FactorResult {
  key: string;
  short: string;
  shortB: string;
  a: string;
  b: string;
  outcome: Outcome;
  verdict: Verdict;
  stats: Stats | null;
  /** A against B in per cent of B (scales), or percentage points ("главное сделано"). */
  pct: number | null;
}

const VERDICT_RANK: Record<Verdict, number> = { clear: 3, hint: 2, none: 1, few: 0 };

function compare(days: LearnDay[], f: Factor, outcome: Outcome): FactorResult {
  const by = new Map(days.map((d) => [d.date, d]));
  const a: number[] = [];
  const b: number[] = [];
  for (const d of days) {
    const y = VALUE[outcome](d);
    if (y == null) continue;
    const x = f.split(d, by.get(addDays(d.date, -1)) ?? null);
    if (x == null) continue;
    (x ? a : b).push(y);
  }
  const stats = welch(a, b);
  const verdict = verdictOf(stats, outcome);
  const pct =
    stats == null ? null : outcome === "goal" ? Math.round(stats.diff * 100) : stats.meanB > 0 ? Math.round((stats.meanA / stats.meanB - 1) * 100) : null;
  return { key: f.key, short: f.short, shortB: f.shortB, a: f.a, b: f.b, outcome, verdict, stats, pct };
}

export interface WorkDrivers {
  /** Days with a productivity or drive rating, or an answer about the main task. */
  ratedDays: number;
  /** One line per factor: the outcome where the link is clearest. Clearest first. */
  factors: FactorResult[];
  /** Two clear factors together ("сон 7+ часов + тренировка до полудня"), when that holds too. */
  recipe: Recipe | null;
}

export interface Recipe {
  parts: string[];
  stats: Stats;
  pct: number | null;
}

/**
 * Every factor against productivity. Drive, then "main task done", stand in only while
 * productivity has too few days (someone who rates drive in the morning but rarely the evening):
 * choosing the best of several outcomes would make chance look like a pattern.
 */
export function workDrivers(days: LearnDay[], opts: { phaseOf?: PhaseOf | null } = {}): WorkDrivers {
  const ratedDays = days.filter((d) => d.productivity != null || d.drive != null || d.goal_done != null).length;
  const factors = factorsFor(days, opts.phaseOf).map((f) => {
    const first = compare(days, f, "productivity");
    if (first.verdict !== "few") return first;
    for (const o of ["drive", "goal"] as Outcome[]) {
      const r = compare(days, f, o);
      if (r.verdict !== "few") return r;
    }
    return first;
  });
  // Morning workouts and workouts in general describe mostly the same days: keep the clearer one.
  const wa = factors.findIndex((f) => f.key === "workout");
  const wm = factors.findIndex((f) => f.key === "workout_morning");
  if (wa >= 0 && wm >= 0) {
    const better = (x: FactorResult, y: FactorResult) =>
      VERDICT_RANK[x.verdict] - VERDICT_RANK[y.verdict] || Math.abs(x.stats?.d ?? 0) - Math.abs(y.stats?.d ?? 0);
    factors.splice(better(factors[wa], factors[wm]) >= 0 ? wm : wa, 1);
  }
  factors.sort((x, y) => VERDICT_RANK[y.verdict] - VERDICT_RANK[x.verdict] || Math.abs(y.stats?.d ?? 0) - Math.abs(x.stats?.d ?? 0));
  return { ratedDays, factors, recipe: recipeOf(days, opts.phaseOf ?? null) };
}

/**
 * The two strongest clear factors for productivity together: days with both good sides
 * against days with neither. Shown only when that difference is clear as well.
 */
export function recipeOf(days: LearnDay[], phaseOf: PhaseOf | null = null): Recipe | null {
  const all = factorsFor(days, phaseOf).filter((f) => f.key !== "cycle" && f.key !== "readiness");
  const clear = all
    .map((f) => ({ f, r: compare(days, f, "productivity") }))
    .filter((x) => x.r.verdict === "clear")
    .sort((x, y) => Math.abs(y.r.stats!.d) - Math.abs(x.r.stats!.d));
  // Morning workouts and workouts in general describe the same days: keep only one of them.
  const picked: typeof clear = [];
  for (const c of clear) {
    if (picked.some((p) => p.f.key.startsWith("workout") && c.f.key.startsWith("workout"))) continue;
    picked.push(c);
    if (picked.length === 2) break;
  }
  if (picked.length < 2) return null;
  const by = new Map(days.map((d) => [d.date, d]));
  const good = picked.map(({ f, r }) => ({ f, wantA: r.stats!.diff > 0 }));
  const a: number[] = [];
  const b: number[] = [];
  for (const d of days) {
    if (d.productivity == null) continue;
    const prev = by.get(addDays(d.date, -1)) ?? null;
    const sides = good.map(({ f, wantA }) => {
      const x = f.split(d, prev);
      return x == null ? null : x === wantA;
    });
    if (sides.some((s) => s == null)) continue;
    if (sides.every(Boolean)) a.push(d.productivity);
    else if (sides.every((s) => !s)) b.push(d.productivity);
  }
  const stats = welch(a, b);
  if (!stats || stats.nA < 4 || stats.nB < 4 || stats.diff < 0.5 || Math.abs(stats.d) < 0.5 || stats.t < CLEAR_T) return null;
  return {
    parts: good.map(({ f, wantA }) => (wantA ? f.short : f.shortB)),
    stats,
    pct: stats.meanB > 0 ? Math.round((stats.meanA / stats.meanB - 1) * 100) : null,
  };
}

const n1 = (v: number) => String(round(v, 1)).replace(".", ",");
const pctText = (v: number) => `${Math.round(v * 100)}%`;
const daysText = (n: number) => `${n} ${plural(n, ["день", "дня", "дней"])}`;

/** "4,2 против 3,1 из 5" or "80% против 45%" for "главное сделано". */
export function valuesText(r: Pick<FactorResult, "outcome" | "stats">): string {
  const s = r.stats!;
  return r.outcome === "goal" ? `${pctText(s.meanA)} против ${pctText(s.meanB)}` : `${n1(s.meanA)} против ${n1(s.meanB)} из 5`;
}

/** "на 35% выше" / "на 20 п.п. ниже" (empty for tiny or unknown changes). */
export function changeText(r: Pick<FactorResult, "outcome" | "pct">): string {
  if (r.pct == null || Math.abs(r.pct) < 3) return "";
  const word = r.pct > 0 ? "выше" : "ниже";
  return r.outcome === "goal" ? `на ${Math.abs(r.pct)} п.п. ${word}` : `на ${Math.abs(r.pct)}% ${word}`;
}

/** One sentence with the numbers: what the person sees in the list and in «Итоги». */
export function resultSentence(r: FactorResult): string {
  const s = r.stats!;
  const counts = `${s.nA} и ${daysText(s.nB)}`;
  const change = changeText(r);
  if (r.outcome === "goal") {
    return `Главное дело дня ${r.a} выполнено в среднем на ${pctText(s.meanA)}, ${r.b} — на ${pctText(s.meanB)} (${counts}).`;
  }
  return `${OUTCOME_LABEL[r.outcome]} ${r.a} — ${n1(s.meanA)} из 5, ${r.b} — ${n1(s.meanB)}${change ? ` (${change}; ${counts})` : ` (${counts})`}.`;
}

function titleOf(r: FactorResult): string {
  const up = r.stats!.diff > 0;
  const what = r.outcome === "productivity" ? (up ? "выше продуктивность" : "ниже продуктивность") : r.outcome === "drive" ? (up ? "больше драйва" : "меньше драйва") : up ? "главное дело делается чаще" : "главное дело делается реже";
  return `${r.short} — ${what}`;
}

export function recipeSentence(r: Recipe): string {
  const change = r.pct != null && r.pct >= 3 ? `, на ${r.pct}% выше` : "";
  const parts = r.parts.map((p, i) => (i === 0 ? p : p[0].toLowerCase() + p.slice(1)));
  return `${parts.join(" + ")}: в такие дни продуктивность ${n1(r.stats.meanA)} из 5, а когда нет ни того, ни другого — ${n1(r.stats.meanB)} (${r.stats.nA} и ${daysText(r.stats.nB)}${change}).`;
}

/** Insight keys written by the weekly job (so the Focus screen and «Итоги» can find them). */
export const WORK_INSIGHT_PREFIX = "work_";

/** The clear links as personal insights for «Итоги» and the morning advice (weekly job). */
export function workPatterns(days: LearnDay[], opts: { phaseOf?: PhaseOf | null } = {}): FoundInsight[] {
  const res = workDrivers(days, opts);
  if (res.ratedDays < MIN_RATED_DAYS) return [];
  const out: FoundInsight[] = res.factors
    .filter((r) => r.verdict === "clear")
    .map((r) => ({
      key: `${WORK_INSIGHT_PREFIX}${r.key}`,
      title: titleOf(r),
      body: resultSentence(r),
      strength: round(Math.min(3, Math.abs(r.stats!.d)), 2),
      data: { outcome: r.outcome, nA: r.stats!.nA, nB: r.stats!.nB, meanA: round(r.stats!.meanA, 2), meanB: round(r.stats!.meanB, 2), d: round(r.stats!.d, 2), t: round(r.stats!.t, 2), pct: r.pct },
    }));
  if (res.recipe) {
    out.push({
      key: `${WORK_INSIGHT_PREFIX}recipe`,
      title: "Ваш рецепт продуктивного дня",
      body: recipeSentence(res.recipe),
      strength: round(Math.min(3, Math.abs(res.recipe.stats.d)) + 0.1, 2),
      data: { parts: res.recipe.parts, nA: res.recipe.stats.nA, nB: res.recipe.stats.nB, meanA: round(res.recipe.stats.meanA, 2), meanB: round(res.recipe.stats.meanB, 2), pct: res.recipe.pct },
    });
  }
  return out.sort((a, b) => b.strength - a.strength);
}

export interface WorkDay {
  date: string;
  productivity: number | null;
  drive: number | null;
  energy: number | null;
  goal_done: number | null;
  has_goal: boolean;
}

export interface WorkSummary {
  days: WorkDay[];
  productivity: number | null;
  drive: number | null;
  energy: number | null;
  goals: { set: number; done: number; partly: number; answered: number };
}

/** The last `n` days (oldest first) with averages, for the strip on the Focus screen. */
export function workSummary(days: LearnDay[], today: string, n = 14): WorkSummary {
  const by = new Map(days.map((d) => [d.date, d]));
  const list: WorkDay[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const d = by.get(date);
    list.push({
      date,
      productivity: d?.productivity ?? null,
      drive: d?.drive ?? null,
      energy: d?.energy ?? null,
      goal_done: d?.goal_done ?? null,
      has_goal: Boolean(d?.has_goal),
    });
  }
  const avg = (f: (d: WorkDay) => number | null) => {
    const v = list.map(f).filter((x): x is number => x != null);
    return v.length ? round(mean(v)!, 1) : null;
  };
  return {
    days: list,
    productivity: avg((d) => d.productivity),
    drive: avg((d) => d.drive),
    energy: avg((d) => d.energy),
    goals: {
      set: list.filter((d) => d.has_goal).length,
      done: list.filter((d) => d.goal_done === 1).length,
      partly: list.filter((d) => d.goal_done === 0.5).length,
      answered: list.filter((d) => d.goal_done != null).length,
    },
  };
}
