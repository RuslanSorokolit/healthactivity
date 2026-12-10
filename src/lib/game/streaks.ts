/**
 * Streak of days that reached the daily norm. One missed day a week is covered by a
 * "freeze" automatically, so a single bad day doesn't wipe weeks of effort.
 * Today never breaks the streak: it is still in progress until midnight.
 */
import { addDays, weekStart } from "../utils/dates";

export interface StreakInput {
  date: string;
  points: number;
  goal: number;
}

export interface StreakResult {
  current: number;
  best: number;
  todayDone: boolean;
  /** Missed days covered by a freeze. */
  freezes: string[];
  /** A freeze is still available this week. */
  freezeAvailable: boolean;
  /** First day of the current streak. */
  startedOn: string | null;
  /** Streak length at the end of each day, for awards. */
  runByDate: Map<string, number>;
}

export function computeStreak(rows: StreakInput[], today: string): StreakResult {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const first = rows
    .filter((r) => r.points > 0 && r.date <= today)
    .map((r) => r.date)
    .sort()[0];

  const result: StreakResult = {
    current: 0,
    best: 0,
    todayDone: false,
    freezes: [],
    freezeAvailable: true,
    startedOn: null,
    runByDate: new Map(),
  };
  if (!first) return result;

  const frozenWeeks = new Set<string>();
  let run = 0;
  let start: string | null = null;
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const r = byDate.get(d);
    const reached = r != null && r.points >= r.goal;
    if (d === today) {
      if (reached) {
        run += 1;
        start ??= d;
        result.todayDone = true;
      }
    } else if (reached) {
      run += 1;
      start ??= d;
    } else if (run > 0 && !frozenWeeks.has(weekStart(d))) {
      frozenWeeks.add(weekStart(d));
      result.freezes.push(d);
    } else {
      run = 0;
      start = null;
    }
    result.runByDate.set(d, run);
    if (run > result.best) result.best = run;
  }

  result.current = run;
  result.startedOn = run > 0 ? start : null;
  result.freezeAvailable = !frozenWeeks.has(weekStart(today));
  return result;
}

/** Consecutive-day run lengths for any condition (no freezes): used by awards like "7 nights of 7h sleep". */
export function runLengths(dates: string[], ok: (date: string, i: number) => boolean): number[] {
  const out: number[] = [];
  let run = 0;
  let prev: string | null = null;
  dates.forEach((d, i) => {
    if (!ok(d, i)) run = 0;
    else run = prev != null && addDays(prev, 1) === d ? run + 1 : 1;
    out.push(run);
    prev = d;
  });
  return out;
}
