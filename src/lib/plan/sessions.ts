/**
 * How planned sessions line up with what actually happened. Pure: callers pass the rows.
 * A session counts as done when the watch recorded a fitting workout of at least 60% of
 * the planned time, or when the person marked it themselves.
 */
import { addDays, daysBetween, weekStart } from "../utils/dates";
import type { PlanSession, SessionKind } from "./types";

export type SessionState = "rest" | "done" | "partial" | "skipped" | "missed" | "today" | "upcoming";

export interface ActivityLite {
  id?: string;
  local_date: string;
  type: string;
  duration_s?: number | null;
  name?: string | null;
}

const MIN_ACTIVITY_S = 600;

/** Which recorded workout types satisfy a planned kind. */
const FITS: Record<SessionKind, string[] | "any"> = {
  run: ["run", "walk", "hike"],
  ride: ["ride"],
  walk: ["walk", "hike", "run"],
  swim: ["swim"],
  strength: ["strength", "hiit", "other"],
  hiit: ["hiit", "strength", "run", "ride", "other"],
  mobility: ["mobility", "other", "strength"],
  rest: [],
  other: "any",
};

export function fits(kind: SessionKind, activityType: string): boolean {
  const f = FITS[kind];
  return f === "any" || f.includes(activityType);
}

export interface SessionOutcome {
  state: SessionState;
  /** Minutes of fitting workouts recorded that day. */
  doneMin: number;
  activity: ActivityLite | null;
}

export function sessionOutcome(
  s: Pick<PlanSession, "date" | "kind" | "duration_min" | "mark">,
  activities: ActivityLite[],
  today: string,
): SessionOutcome {
  const sameDay = activities.filter((a) => a.local_date === s.date && (a.duration_s ?? 0) >= MIN_ACTIVITY_S);
  const fitting = sameDay.filter((a) => fits(s.kind, a.type));
  const doneMin = Math.round(fitting.reduce((m, a) => m + (a.duration_s ?? 0), 0) / 60);
  const activity = fitting.sort((a, b) => (b.duration_s ?? 0) - (a.duration_s ?? 0))[0] ?? sameDay[0] ?? null;

  if (s.kind === "rest") return { state: "rest", doneMin, activity };
  if (s.mark === "done") return { state: "done", doneMin, activity };
  if (s.mark === "skipped") return { state: "skipped", doneMin, activity };
  const planned = Math.max(s.duration_min, 10);
  if (doneMin >= planned * 0.6) return { state: "done", doneMin, activity };
  if (sameDay.length > 0) return { state: "partial", doneMin, activity };
  if (s.date < today) return { state: "missed", doneMin, activity };
  if (s.date === today) return { state: "today", doneMin, activity };
  return { state: "upcoming", doneMin, activity };
}

/** Share of the planned workouts done (partial = half), over sessions that are already due. */
export interface Adherence {
  planned: number;
  done: number;
  partial: number;
  missed: number;
  rate: number | null;
}

export function adherence(
  sessions: Array<Pick<PlanSession, "date" | "kind" | "duration_min" | "mark">>,
  activities: ActivityLite[],
  today: string,
  from?: string,
  to?: string,
): Adherence {
  const res: Adherence = { planned: 0, done: 0, partial: 0, missed: 0, rate: null };
  for (const s of sessions) {
    if (s.kind === "rest" || (from && s.date < from) || (to && s.date > to)) continue;
    const o = sessionOutcome(s, activities, today);
    // Today's session only counts once it is done; until then it is still open.
    if (o.state === "upcoming" || o.state === "today") continue;
    res.planned += 1;
    if (o.state === "done") res.done += 1;
    else if (o.state === "partial") res.partial += 1;
    else res.missed += 1;
  }
  res.rate = res.planned ? Math.round(((res.done + res.partial * 0.5) / res.planned) * 100) / 100 : null;
  return res;
}

/** The plan week (1-based) a date falls in, counted from the plan start. */
export function weekOf(startsOn: string, date: string): number {
  return Math.floor(daysBetween(startsOn, date) / 7) + 1;
}

/** Monday-to-Sunday dates of the calendar week that contains the date. */
export function calendarWeek(date: string): string[] {
  const mon = weekStart(date);
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
}
