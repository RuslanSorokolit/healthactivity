import type { DayRecord } from "../data/days";
import { toReadinessDay } from "../data/days";
import { loadSummary, type LoadActivity, type LoadSummary } from "./load";
import { computeReadiness, type CycleShift, type ReadinessResult } from "./readiness";

export interface ScoredDay {
  date: string;
  readiness: ReadinessResult;
  load: LoadSummary;
}

/**
 * Readiness for each requested date, each against the 28 days before it.
 * `days` must include those prior days; dates without any data are skipped.
 * `cycleShift` (women's accounts): what is normal on that date because of the cycle.
 */
export function scoreDays(
  days: DayRecord[],
  activities: LoadActivity[],
  dates: string[],
  cycleShift?: ((date: string) => CycleShift | null) | null,
): ScoredDay[] {
  const history = days.map(toReadinessDay);
  const byDate = new Map(history.map((d) => [d.date, d]));
  const out: ScoredDay[] = [];
  for (const date of dates) {
    const today = byDate.get(date);
    if (!today) continue;
    const load = loadSummary(activities, date);
    const readiness = computeReadiness(today, history, load, cycleShift?.(date) ?? null);
    if (readiness.score == null && readiness.components.length === 0) continue;
    out.push({ date, readiness, load });
  }
  return out;
}

/** Row for the daily_scores table. */
export function scoreRow(userId: string, s: ScoredDay) {
  return {
    user_id: userId,
    date: s.date,
    readiness: s.readiness.score,
    calibrating: s.readiness.calibrating,
    components: { list: s.readiness.components, limiting: s.readiness.limiting, missing: s.readiness.missing },
    baseline: s.readiness.baseline,
    load: s.load,
    computed_at: new Date().toISOString(),
  };
}
