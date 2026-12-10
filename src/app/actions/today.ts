"use server";

import { refresh, revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { runUserSync, writeRecommendation } from "@/lib/sync/run";
import { describeAiError } from "@/lib/ai/client";
import { isIsoDate } from "@/lib/utils/dates";
import { refreshGame } from "@/lib/game/refresh";
import type { FormState } from "./auth";

/** "Обновить": pull fresh tracker data now. */
export async function syncNow(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY в Vercel." };
  const outcome = await runUserSync(userId, "manual");
  revalidatePath("/", "layout");
  if (outcome.status === "error") return { error: outcome.message ?? "Синхронизация не удалась." };
  if (outcome.status === "skipped") return { error: outcome.message ?? "Синхронизация пропущена." };
  if (outcome.stats?.source === "health_connect") {
    return { ok: "Пересчитано. Свежие данные с часов присылает HC Webhook на телефоне. Чтобы прямо сейчас, нажмите в нём «Sync Now»." };
  }
  if (outcome.stats?.source === "apple_health") {
    return { ok: "Пересчитано. Свежие данные с Apple Watch присылает iPhone: команда Health Sync или Health Auto Export. Чтобы прямо сейчас, запустите команду (или «Run Now» в Health Auto Export)." };
  }
  const warn = (outcome.stats?.warnings as string[] | undefined)?.length;
  return { ok: warn ? "Данные обновлены, но часть разделов Garmin не ответила." : "Данные обновлены." };
}

/** Writes (or rewrites) today's recommendation with Claude. */
export async function generateRecommendation(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId, profile, today } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY в Vercel." };
  try {
    await writeRecommendation(createAdminClient(), { ...profile, id: userId }, today);
  } catch (err) {
    return { error: describeAiError(err) };
  }
  // A new plan changes the day's tasks, protein target and norm.
  await refreshGame(userId, today);
  refresh();
  return { ok: "Совет готов." };
}

export async function toggleTask(date: string, taskId: string, done: boolean): Promise<void> {
  const { supabase, userId, today } = await requireUser();
  if (!isIsoDate(date) || !/^t\d{1,2}$/.test(taskId) || date > today) return;
  const { data } = await supabase
    .from("recommendations")
    .select("id, task_state, content")
    .eq("user_id", userId)
    .eq("date", date)
    .eq("kind", "daily")
    .maybeSingle();
  if (!data) return;
  const state = { ...((data.task_state as Record<string, boolean>) ?? {}), [taskId]: done };
  await supabase.from("recommendations").update({ task_state: state }).eq("id", data.id);

  // The planned workout as a task: ticking it marks the plan session done as well.
  const task = ((data.content as { tasks?: Array<{ id: string; plan?: boolean }> } | null)?.tasks ?? []).find((t) => t.id === taskId);
  if (task?.plan) {
    const q = supabase
      .from("plan_sessions")
      .update({ mark: done ? "done" : null, marked_at: done ? new Date().toISOString() : null })
      .eq("user_id", userId)
      .eq("date", date)
      .neq("kind", "rest");
    await (done ? q.is("mark", null) : q.eq("mark", "done"));
  }
  await refreshGame(userId, date);
  refresh();
}

export async function saveCheckin(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const score = (k: string) => {
    const v = Number(formData.get(k));
    return Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
  };
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;
  const { data: before } = await supabase.from("daily_points").select("facts").eq("user_id", userId).eq("date", today).maybeSingle();
  const firstToday = !(before?.facts as { checkin?: boolean } | undefined)?.checkin;
  const { error } = await supabase.from("checkins").upsert(
    { user_id: userId, date: today, energy: score("energy"), mood: score("mood"), focus: score("focus"), note },
    { onConflict: "user_id,date" },
  );
  if (error) return { error: error.message };
  await refreshGame(userId, today);
  refresh();
  return { ok: firstToday ? "Сохранено: +5 очков 🎯" : "Сохранено." };
}
