/**
 * Focus sessions: a deep-work timer (25, 50 or 90 minutes) that the person rates when it
 * ends. Over time the ratings show the hours of the day when they concentrate best.
 * Pure: no I/O.
 */
import { addDays } from "../utils/dates";
import { mean, round } from "../utils/num";

export const FOCUS_PRESETS = [25, 50, 90] as const;
/** A session shorter than this does not count as deep work. */
export const MIN_FOCUS_MIN = 10;
/** A session left running this long after its end is closed automatically. */
export const STALE_AFTER_MIN = 180;

export interface FocusSessionLite {
  id: string;
  date: string;
  started_at: string;
  local_hour: number;
  planned_min: number;
  status: "running" | "done" | "cancelled" | string;
  actual_min: number | null;
  rating: number | null;
  interruptions?: number | null;
  label?: string | null;
}

/** Minutes the session has run (running sessions count up to their planned length). */
export function sessionMinutes(s: FocusSessionLite, nowMs: number): number {
  if (s.status === "done") return s.actual_min ?? 0;
  if (s.status !== "running") return 0;
  const elapsed = (nowMs - Date.parse(s.started_at)) / 60_000;
  return Math.max(0, Math.min(s.planned_min, Math.floor(elapsed)));
}

/** Minutes to store when a session ends now. Ending late (came back after the timer) counts the plan. */
export function finishedMinutes(startedAt: string, plannedMin: number, nowMs: number): number {
  const elapsed = Math.floor((nowMs - Date.parse(startedAt)) / 60_000);
  return Math.max(0, Math.min(plannedMin, elapsed));
}

export function isStale(s: Pick<FocusSessionLite, "status" | "started_at" | "planned_min">, nowMs: number): boolean {
  return s.status === "running" && nowMs - Date.parse(s.started_at) > (s.planned_min + STALE_AFTER_MIN) * 60_000;
}

export interface FocusDay {
  date: string;
  minutes: number;
  sessions: number;
}

/** Deep-work minutes per day for the last `count` days ending today (oldest first). */
export function focusDays(sessions: FocusSessionLite[], today: string, count: number, nowMs: number): FocusDay[] {
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(today, i - count + 1);
    const own = sessions.filter((s) => s.date === date && (s.status === "done" || s.status === "running"));
    const minutes = own.reduce((sum, s) => sum + sessionMinutes(s, nowMs), 0);
    return { date, minutes, sessions: own.filter((s) => sessionMinutes(s, nowMs) >= MIN_FOCUS_MIN).length };
  });
}

export interface BestHours {
  /** Start and end hour of the best two-hour slot, e.g. 9 and 11. */
  from: number;
  to: number;
  rating: number;
  overall: number;
  n: number;
}

/** Fewer rated sessions than this and best hours are not guessed. */
export const BEST_HOURS_MIN_SESSIONS = 8;

/**
 * The two-hour slot of the day with the best focus ratings, when it clearly stands out
 * (at least 3 sessions in it and +0.3 above the person's average).
 */
export function bestFocusHours(sessions: Array<Pick<FocusSessionLite, "status" | "rating" | "actual_min" | "local_hour">>): BestHours | null {
  const rated = sessions.filter((s) => s.status === "done" && s.rating != null && (s.actual_min ?? 0) >= MIN_FOCUS_MIN);
  if (rated.length < BEST_HOURS_MIN_SESSIONS) return null;
  const overall = mean(rated.map((s) => s.rating!))!;
  const slots = new Map<number, number[]>();
  for (const s of rated) {
    const slot = Math.floor(Number(s.local_hour) / 2) * 2;
    slots.set(slot, [...(slots.get(slot) ?? []), s.rating!]);
  }
  let best: BestHours | null = null;
  for (const [slot, ratings] of slots) {
    if (ratings.length < 3) continue;
    const r = mean(ratings)!;
    if (r < overall + 0.3) continue;
    if (!best || r > best.rating) best = { from: slot, to: slot + 2, rating: round(r, 1), overall: round(overall, 1), n: ratings.length };
  }
  return best;
}

/** "9:00–11:00" */
export function hoursLabel(b: Pick<BestHours, "from" | "to">): string {
  return `${b.from}:00–${b.to}:00`;
}
