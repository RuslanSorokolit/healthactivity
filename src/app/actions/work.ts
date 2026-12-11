"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { refreshGame } from "@/lib/game/refresh";
import { ALLOWED, cleanGoal, dateOf, isCheckedIn, isGoalStatus, weekOfGoal, type CheckinDay, type GoalStatus, type ScaleKey } from "@/lib/work/rules";

const DAYS: CheckinDay[] = ["yesterday", "today", "tomorrow"];
const ROW = "date, energy, mood, focus, drive, productivity, note, goal, goal_status";

type Result = { error?: string };

/**
 * Writes part of a day's check-in (the person's own session, so RLS applies). The first
 * rating of a day recomputes that day's points (+5 for the check-in).
 */
async function writeCheckin(day: CheckinDay, patch: Record<string, unknown>): Promise<Result> {
  const { supabase, userId, today } = await requireUser();
  if (!DAYS.includes(day)) return { error: "Неизвестный день." };
  const date = dateOf(day, today);
  const { data: before } = await supabase.from("checkins").select(ROW).eq("user_id", userId).eq("date", date).maybeSingle();
  const { error } = await supabase.from("checkins").upsert({ user_id: userId, date, ...patch }, { onConflict: "user_id,date" });
  if (error) return { error: "Не удалось сохранить. Попробуйте ещё раз." };
  if (day !== "tomorrow" && isCheckedIn(before) !== isCheckedIn({ ...(before ?? {}), ...patch })) await refreshGame(userId, date);
  refresh();
  return {};
}

/** One rating (energy, mood, drive or productivity), 1–5; null clears it. */
export async function setCheckinScale(day: CheckinDay, key: ScaleKey, value: number | null): Promise<Result> {
  if (!ALLOWED[day]?.scales.includes(key)) return { error: "Эту отметку здесь поставить нельзя." };
  if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= 5)) return { error: "Оценка от 1 до 5." };
  return writeCheckin(day, { [key]: value });
}

/** The main task of the day (today, or tomorrow from the evening). Empty text clears it and its answer. */
export async function setDayGoal(day: CheckinDay, text: string): Promise<Result> {
  if (!ALLOWED[day]?.goal) return { error: "Главное можно задать на сегодня или на завтра." };
  const goal = cleanGoal(text);
  return writeCheckin(day, goal ? { goal } : { goal: null, goal_status: null });
}

/** Whether the main task got done (today or yesterday). */
export async function setGoalStatus(day: CheckinDay, status: GoalStatus | null): Promise<Result> {
  if (!ALLOWED[day]?.status) return { error: "Неизвестный день." };
  if (status !== null && !isGoalStatus(status)) return { error: "Неизвестный ответ." };
  return writeCheckin(day, { goal_status: status });
}

/** Today's free note (read by the morning advice). */
export async function setCheckinNote(text: string): Promise<Result> {
  const note = typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, 500) || null : null;
  return writeCheckin("today", { note });
}

/** The one main goal of this week (or of last week, while it can still be answered). Empty text deletes it. */
export async function setWeekGoal(which: "this" | "last", text: string): Promise<Result> {
  const { supabase, userId, today } = await requireUser();
  if (which !== "this" && which !== "last") return { error: "Неизвестная неделя." };
  const week = weekOfGoal(which, today);
  const goal = cleanGoal(text);
  const { error } = goal
    ? await supabase.from("week_goals").upsert({ user_id: userId, week_of: week, text: goal }, { onConflict: "user_id,week_of" })
    : await supabase.from("week_goals").delete().eq("user_id", userId).eq("week_of", week);
  if (error) return { error: "Не удалось сохранить. Попробуйте ещё раз." };
  refresh();
  return {};
}

export async function setWeekGoalStatus(which: "this" | "last", status: GoalStatus | null): Promise<Result> {
  const { supabase, userId, today } = await requireUser();
  if ((which !== "this" && which !== "last") || (status !== null && !isGoalStatus(status))) return { error: "Неизвестный ответ." };
  const { error } = await supabase.from("week_goals").update({ status }).eq("user_id", userId).eq("week_of", weekOfGoal(which, today));
  if (error) return { error: "Не удалось сохранить. Попробуйте ещё раз." };
  refresh();
  return {};
}
