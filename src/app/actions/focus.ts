"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { BRAIN_HABITS, type BrainHabit } from "@/lib/brain/habits";
import { clockToHour } from "@/lib/brain/day";
import { finishedMinutes, isStale, MIN_FOCUS_MIN } from "@/lib/brain/focus";
import { compareReaction, reactionBaseline, summarizeReaction, type ReactionComparison, type ReactionSummary } from "@/lib/brain/reaction";
import { refreshGame } from "@/lib/game/refresh";
import { localTimeOf } from "@/lib/utils/dates";

const ID = /^[0-9a-f-]{36}$/i;
const SESSION = "id, started_at, planned_min, status";

function localHourNow(timezone: string): number {
  return Math.min(23.99, Math.round((clockToHour(localTimeOf(timezone, new Date())) ?? 12) * 100) / 100);
}

/** Starts the deep-work timer. Only one session runs at a time. */
export async function startFocus(plannedMin: number, label: string): Promise<{ error?: string }> {
  const { supabase, userId, profile, today } = await requireUser();
  if (!Number.isInteger(plannedMin) || plannedMin < 5 || plannedMin > 180) return { error: "Длительность от 5 до 180 минут." };
  const now = Date.now();
  // A session forgotten for hours is closed with its planned length.
  const { data: open } = await supabase.from("focus_sessions").select(SESSION).eq("user_id", userId).eq("status", "running");
  for (const s of open ?? []) {
    if (!isStale(s, now)) return { error: "Сессия фокуса уже идёт." };
    await supabase
      .from("focus_sessions")
      .update({ status: "done", actual_min: s.planned_min, ended_at: new Date(Date.parse(s.started_at) + s.planned_min * 60_000).toISOString() })
      .eq("id", s.id);
  }
  const { error } = await supabase.from("focus_sessions").insert({
    user_id: userId,
    date: today,
    local_hour: localHourNow(profile.timezone),
    planned_min: plannedMin,
    label: label.trim().slice(0, 80) || null,
    status: "running",
    started_at: new Date(now).toISOString(),
  });
  if (error) return { error: error.code === "23505" ? "Сессия фокуса уже идёт." : error.message };
  refresh();
  return {};
}

/**
 * Ends the running session with the person's rating. `endedAtMs` is when they pressed
 * "Завершить" (or when the timer ran out); it is clamped to the session's own time.
 */
export async function finishFocus(
  id: string,
  input: { rating: number | null; interruptions: number | null; endedAtMs: number },
): Promise<{ error?: string; minutes?: number }> {
  const { supabase, userId, today } = await requireUser();
  if (!ID.test(id)) return { error: "Нет такой сессии." };
  const { data: s } = await supabase.from("focus_sessions").select(`${SESSION}, date`).eq("id", id).eq("user_id", userId).maybeSingle();
  if (!s || s.status !== "running") return { error: "Сессия уже закончена." };
  const end = Math.min(Date.now(), Math.max(Date.parse(s.started_at), Number(input.endedAtMs) || Date.now()));
  const minutes = finishedMinutes(s.started_at, s.planned_min, end);
  const rating = Number.isInteger(input.rating) && input.rating! >= 1 && input.rating! <= 5 ? input.rating : null;
  const interruptions = Number.isInteger(input.interruptions) && input.interruptions! >= 0 && input.interruptions! <= 20 ? input.interruptions : null;
  const { error } = await supabase
    .from("focus_sessions")
    .update({
      status: minutes >= MIN_FOCUS_MIN ? "done" : "cancelled",
      actual_min: minutes,
      ended_at: new Date(end).toISOString(),
      rating,
      interruptions,
    })
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { error: error.message };
  await refreshGame(userId, s.date > today ? today : s.date);
  refresh();
  return { minutes };
}

export async function cancelFocus(id: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!ID.test(id)) return;
  await supabase
    .from("focus_sessions")
    .update({ status: "cancelled", ended_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "running");
  refresh();
}

const TestSchema = z.object({
  rts: z.array(z.number().finite()).max(400),
  falseStarts: z.number().int().min(0).max(400),
  device: z.enum(["touch", "mouse"]),
  durationS: z.number().int().min(30).max(600),
});

export type SavedTest = { error?: string; summary?: ReactionSummary; comparison?: ReactionComparison | null; baselineMs?: number | null; testsBefore?: number };

/** Stores a reaction test. The summary is computed here from the raw reaction times. */
export async function saveReactionTest(raw: z.input<typeof TestSchema>): Promise<SavedTest> {
  const { supabase, userId, profile, today } = await requireUser();
  const parsed = TestSchema.safeParse(raw);
  if (!parsed.success) return { error: "Не удалось сохранить тест." };
  const { rts, falseStarts, device, durationS } = parsed.data;
  const summary = summarizeReaction(rts, falseStarts);
  if (!summary) return { error: "Слишком мало нажатий, результат не сохранён. Попробуйте ещё раз в спокойной обстановке." };

  const { data: prior } = await supabase
    .from("brain_tests")
    .select("date, taken_at, device, median_ms")
    .eq("user_id", userId)
    .eq("device", device)
    .order("taken_at", { ascending: false })
    .limit(30);
  const base = reactionBaseline(prior ?? [], device, today);

  const { error } = await supabase.from("brain_tests").insert({
    user_id: userId,
    date: today,
    local_hour: localHourNow(profile.timezone),
    device,
    duration_s: durationS,
    ...summary,
    rts: rts.filter((v) => v >= 100 && v <= 3000).map((v) => Math.round(v)),
  });
  if (error) return { error: error.message };
  await refreshGame(userId, today);
  refresh();
  return { summary, comparison: base ? compareReaction(summary.median_ms, base) : null, baselineMs: base?.median_ms ?? null, testsBefore: prior?.length ?? 0 };
}

export async function deleteReactionTest(id: string): Promise<void> {
  const { supabase, userId, today } = await requireUser();
  if (!ID.test(id)) return;
  await supabase.from("brain_tests").delete().eq("id", id).eq("user_id", userId);
  await refreshGame(userId, today);
  refresh();
}

/** Today's brain habits (☀️ light, ☕ late caffeine, 🧘 breathing); null clears one. */
export async function setBrainHabit(key: BrainHabit, value: boolean | null): Promise<void> {
  const { supabase, userId, today } = await requireUser();
  if (!BRAIN_HABITS.includes(key)) return;
  const { data } = await supabase.from("checkins").select("habits").eq("user_id", userId).eq("date", today).maybeSingle();
  const habits = { ...((data?.habits as Record<string, unknown> | null) ?? {}) };
  if (value == null) delete habits[key];
  else habits[key] = value;
  await supabase.from("checkins").upsert({ user_id: userId, date: today, habits }, { onConflict: "user_id,date" });
  refresh();
}
