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
    return { ok: "Пересчитано. Свежие данные с часов присылает HC Webhook на телефоне. Чтобы получить их прямо сейчас, нажмите в нём «Sync Now»." };
  }
  if (outcome.stats?.source === "apple_health") {
    return { ok: "Пересчитано. Свежие данные с Apple Watch присылает iPhone: команда Health Sync или Health Auto Export. Чтобы получить их прямо сейчас, запустите команду (или «Run Now» в Health Auto Export)." };
  }
  if (outcome.status === "partial" && outcome.message) return { ok: `Данные обновлены не полностью. ${outcome.message}` };
  return { ok: "Данные обновлены." };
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
