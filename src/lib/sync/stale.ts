/**
 * Finding days whose readiness is older than their data. Pure, safe anywhere.
 *
 * Readiness and points are computed right after new data is saved, but data can also change
 * later: a late upload from the watch, a parser fix that recounts old nights, a correction by
 * hand. Those days keep showing the old readiness (and the old sleep points) until something
 * rescores them. Every sync checks the last two weeks and rescores from the earliest such day.
 */

/** How far back a sync looks for days with outdated readiness. */
export const STALE_LOOKBACK_DAYS = 14;

/** The database and the app server have separate clocks; ignore differences smaller than this. */
const CLOCK_SLACK_MS = 2000;

export interface ScoredDay {
  date: string;
  computed_at: string | null;
}

export interface ChangedDay {
  date: string | null;
  updated_at: string | null;
}

/**
 * The earliest day whose sleep, day totals or workouts were saved after its readiness was
 * computed, or null when every scored day is current. Days without a score are left alone:
 * some days have too little data to score, and that does not change by rescoring.
 */
export function earliestStale(scores: ScoredDay[], changes: ChangedDay[]): string | null {
  const computed = new Map<string, number>();
  for (const s of scores) {
    const t = s.computed_at ? Date.parse(s.computed_at) : NaN;
    if (!Number.isNaN(t)) computed.set(s.date, t);
  }
  let earliest: string | null = null;
  for (const c of changes) {
    if (!c.date || !c.updated_at) continue;
    const at = computed.get(c.date);
    const changed = Date.parse(c.updated_at);
    if (at == null || Number.isNaN(changed)) continue;
    if (changed > at + CLOCK_SLACK_MS && (earliest == null || c.date < earliest)) earliest = c.date;
  }
  return earliest;
}
