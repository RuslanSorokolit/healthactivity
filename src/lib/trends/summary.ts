/**
 * "What changed" on the Trends screen: this week against last week (month against last month, and so on),
 * with a tone per measure and a one-line verdict. Pure, so it is tested without a database.
 */
import { addDays, daysBetween, plural } from "../utils/dates";
import type { Period, Window } from "./periods";

export type MetricKey = "readiness" | "sleep" | "hrv" | "rhr" | "steps" | "workouts" | "weight";
/** good/bad: a real change for the better or worse; same: within everyday noise; neutral: changed, but no side is better. */
export type Tone = "good" | "bad" | "same" | "neutral";

interface Rule {
  /** Smaller differences are noise ("same"). */
  threshold: number;
  /** Threshold is a share of the earlier value (steps: 10%). */
  relative?: boolean;
  /** Which way is better; null = depends (weight follows the goal). */
  goodWhenUp: boolean | null;
  /** Name in the verdict sentence. */
  name: string;
}

export const RULES: Record<MetricKey, Rule> = {
  readiness: { threshold: 4, goodWhenUp: true, name: "готовность" },
  sleep: { threshold: 15, goodWhenUp: true, name: "сон" },
  hrv: { threshold: 3, goodWhenUp: true, name: "HRV" },
  rhr: { threshold: 1.5, goodWhenUp: false, name: "пульс покоя" },
  steps: { threshold: 0.1, relative: true, goodWhenUp: true, name: "шаги" },
  workouts: { threshold: 1, goodWhenUp: true, name: "тренировки" },
  weight: { threshold: 0.3, goodWhenUp: null, name: "вес" },
};

export interface Comparison {
  /** The stretch the summary describes. */
  now: Window;
  /** The stretch it is compared with; null = nothing to compare with yet. */
  prev: Window | null;
  /** "на прошлой неделе", "3 месяца назад": ends "Лучше, чем …" and "Всё примерно как …". */
  than: string;
  /** Minimum days with data in each stretch for a fair comparison. */
  minDays: number;
}

/**
 * Week, month and 3 months are compared with the same stretch just before them. The year compares
 * the last 30 days with the first 30 days that have data, once they are at least 3 months apart.
 */
export function comparisonFor(p: Period, firstDataDate: string | null): Comparison {
  const all = { from: p.start, to: p.end };
  switch (p.key) {
    case "week":
      return { now: all, prev: p.prev, than: "на прошлой неделе", minDays: 3 };
    case "month":
      return { now: all, prev: p.prev, than: "в прошлом месяце", minDays: 7 };
    case "quarter":
      return { now: all, prev: p.prev, than: "в прошлые 3 месяца", minDays: 14 };
    case "year": {
      const now = { from: addDays(p.end, -29), to: p.end };
      const first = firstDataDate && firstDataDate > p.start ? firstDataDate : p.start;
      if (!firstDataDate || daysBetween(first, p.end) < 89) return { now, prev: null, than: "", minDays: 10 };
      const prev = { from: first, to: addDays(first, 29) };
      const months = Math.max(2, Math.round(daysBetween(prev.from, now.from) / 30.44));
      return { now, prev, than: `${months} ${plural(months, ["месяц", "месяца", "месяцев"])} назад`, minDays: 10 };
    }
  }
}

export interface Change {
  key: MetricKey;
  now: number | null;
  prev: number | null;
  diff: number | null;
  /** null when there is nothing to compare. */
  tone: Tone | null;
}

/** Which way weight should go: towards the goal. No goal (or already there) = no side is better. */
export function weightGoodWhenUp(goalKg: number | null | undefined, currentKg: number | null | undefined): boolean | null {
  if (goalKg == null || currentKg == null) return null;
  if (goalKg < currentKg - RULES.weight.threshold) return false;
  if (goalKg > currentKg + RULES.weight.threshold) return true;
  return null;
}

export function change(key: MetricKey, now: number | null, prev: number | null, goodWhenUp: boolean | null = RULES[key].goodWhenUp): Change {
  if (now == null || prev == null) return { key, now, prev, diff: null, tone: null };
  const rule = RULES[key];
  const diff = now - prev;
  const threshold = rule.relative ? Math.abs(prev) * rule.threshold : rule.threshold;
  let tone: Tone;
  if (Math.abs(diff) < threshold || diff === 0) tone = "same";
  else if (goodWhenUp == null) tone = "neutral";
  else tone = diff > 0 === goodWhenUp ? "good" : "bad";
  return { key, now, prev, diff, tone };
}

function list(keys: MetricKey[]): string {
  const names = keys.map((k) => RULES[k].name);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} и ${names.at(-1)}`;
}

/** One sentence for the top of the summary. */
export function verdict(changes: Change[], cmp: Comparison, period: Period["key"]): string {
  if (!cmp.prev || changes.every((c) => c.tone == null)) {
    if (period === "year") return "Сравнение за год появится, когда данных наберётся больше чем на 3 месяца.";
    const what = period === "week" ? "прошлую неделю" : period === "month" ? "прошлый месяц" : "прошлые 3 месяца";
    return `Сравнить пока не с чем: за ${what} данных мало.`;
  }
  const good = changes.filter((c) => c.tone === "good").map((c) => c.key);
  const bad = changes.filter((c) => c.tone === "bad").map((c) => c.key);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (good.length && bad.length) return `Лучше, чем ${cmp.than}: ${list(good)}. Хуже: ${list(bad)}.`;
  if (good.length) return `Лучше, чем ${cmp.than}: ${list(good)}.`;
  if (bad.length) return `${cap(list(bad))} хуже, чем ${cmp.than}. Стоит присмотреться.`;
  return `Всё примерно как ${cmp.than}.`;
}
