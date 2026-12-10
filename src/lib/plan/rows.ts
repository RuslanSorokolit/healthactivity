/** Turns Claude's sessions into plan_sessions rows. Pure. */
import { addDays, weekdayShortRu } from "../utils/dates";
import { clamp } from "../utils/num";
import type { SessionOut } from "./schema";
import { weekOf } from "./sessions";
import type { PlanSession } from "./types";

export interface DaySlot {
  day: number;
  date: string;
  weekday: string;
}

export function daySlots(from: string, count: number): DaySlot[] {
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(from, i);
    return { day: i + 1, date, weekday: weekdayShortRu(date) };
  });
}

const hr = (v: number | null) => (v != null && v >= 40 && v <= 230 ? Math.round(v) : null);

export interface SessionRow {
  plan_id: string;
  user_id: string;
  date: string;
  week: number;
  kind: SessionOut["kind"];
  title: string;
  duration_min: number;
  intensity: SessionOut["intensity"];
  hr_low: number | null;
  hr_high: number | null;
  details: string;
  exercises: SessionOut["exercises"];
  revised: boolean;
}

/** One row per slot; a slot Claude skipped becomes a rest day. */
export function sessionRows(
  slots: DaySlot[],
  sessions: SessionOut[],
  ctx: { planId: string; userId: string; startsOn: string; revised?: boolean },
): SessionRow[] {
  const byDay = new Map<number, SessionOut>();
  for (const s of sessions) if (!byDay.has(s.day)) byDay.set(s.day, s);
  return slots.map((slot) => {
    const s = byDay.get(slot.day);
    const rest = !s || s.kind === "rest";
    let low = s ? hr(s.hr_low) : null;
    let high = s ? hr(s.hr_high) : null;
    if (low != null && high != null && low > high) [low, high] = [high, low];
    return {
      plan_id: ctx.planId,
      user_id: ctx.userId,
      date: slot.date,
      week: weekOf(ctx.startsOn, slot.date),
      kind: s?.kind ?? "rest",
      title: (s?.title?.trim() || "Отдых").slice(0, 120),
      duration_min: rest ? 0 : clamp(Math.round(s!.duration_min), 5, 600),
      intensity: rest ? "rest" : s!.intensity === "rest" ? "easy" : s!.intensity,
      hr_low: rest ? null : low,
      hr_high: rest ? null : high,
      details: (s?.details ?? "").slice(0, 2000),
      exercises: rest ? [] : (s!.exercises ?? []).slice(0, 12).map((e) => ({
        name: e.name.slice(0, 80),
        sets: e.sets != null ? clamp(Math.round(e.sets), 1, 12) : null,
        reps: e.reps.slice(0, 40),
        rest_s: e.rest_s != null ? clamp(Math.round(e.rest_s), 0, 600) : null,
        note: e.note.slice(0, 200),
      })),
      revised: ctx.revised ?? false,
    };
  });
}

/** Rows that repeat a past week (same weekdays), used when a new week has no sessions yet. */
export function repeatWeek(
  past: Array<Pick<PlanSession, "date" | "kind" | "title" | "duration_min" | "intensity" | "hr_low" | "hr_high" | "details" | "exercises">>,
  dates: string[],
  ctx: { planId: string; userId: string; startsOn: string },
): SessionRow[] {
  const byDate = new Map(past.map((s) => [s.date, s]));
  return dates.map((date) => {
    const src = byDate.get(addDays(date, -7)) ?? byDate.get(addDays(date, -14));
    return {
      plan_id: ctx.planId,
      user_id: ctx.userId,
      date,
      week: weekOf(ctx.startsOn, date),
      kind: src?.kind ?? "rest",
      title: src?.title ?? "Отдых",
      duration_min: src?.duration_min ?? 0,
      intensity: src?.intensity ?? "rest",
      hr_low: src?.hr_low ?? null,
      hr_high: src?.hr_high ?? null,
      details: src?.details ?? "",
      exercises: src?.exercises ?? [],
      revised: false,
    };
  });
}

/** A session as Claude sees it in a prompt (compact). */
export function sessionForPrompt(s: Pick<PlanSession, "date" | "kind" | "title" | "duration_min" | "intensity" | "hr_low" | "hr_high" | "details" | "exercises">) {
  return {
    date: s.date,
    wd: weekdayShortRu(s.date),
    kind: s.kind,
    title: s.title,
    duration_min: s.duration_min,
    intensity: s.intensity,
    hr: s.hr_low != null && s.hr_high != null ? `${s.hr_low}–${s.hr_high}` : null,
    exercises: s.exercises.length ? s.exercises.map((e) => `${e.name} ${e.sets ?? ""}×${e.reps}`.replace(" ×", " ")) : undefined,
    details: s.exercises.length ? undefined : s.details.slice(0, 300) || undefined,
  };
}
