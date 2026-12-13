"use server";

import { refresh, revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { runUserSync, writeRecommendation } from "@/lib/sync/run";
import { describeAiError } from "@/lib/ai/client";
import { addDays, formatDayRu, formatTimeIn, isIsoDate, localDate, localHour } from "@/lib/utils/dates";
import { RECHECK_DELAYS_S, inSeconds, stillProcessing, type GarminFreshness, type SyncState } from "@/lib/sources/garmin/freshness";
import { refreshGame } from "@/lib/game/refresh";
import type { FormState } from "./auth";

/**
 * "Обновить": pull fresh tracker data now. For Garmin it also tells whether Garmin is still working
 * on a fresh upload from the watch (Body Battery and sleep come a few minutes after steps); then the
 * button checks again by itself (see lib/sources/garmin/freshness.ts).
 */
export async function syncNow(_prev: SyncState, formData: FormData): Promise<SyncState> {
  const { userId, profile, today } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY в Vercel." };
  // 0 = pressed by the person; 1… = the button's own re-checks.
  const attempt = Math.max(0, Math.min(20, Number(formData.get("attempt")) || 0));
  const previousFp = typeof formData.get("fp") === "string" ? String(formData.get("fp")) : null;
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

  const fresh = outcome.stats?.fresh as GarminFreshness | undefined;
  if (!fresh) return { ok: "Данные обновлены." };
  const tz = profile.timezone;
  const at = (iso: string) => {
    const day = localDate(tz, new Date(iso));
    const time = formatTimeIn(tz, iso);
    return day === today ? `в ${time}` : day === addDays(today, -1) ? `вчера в ${time}` : `${formatDayRu(day)} в ${time}`;
  };
  const reason = stillProcessing(fresh, Date.now(), { previousFp, localHour: localHour(tz) });
  const uploaded = fresh.upload_at ? `Часы выгрузили данные ${at(fresh.upload_at)}. ` : "";
  if (reason && attempt < RECHECK_DELAYS_S.length) {
    const wait = RECHECK_DELAYS_S[attempt];
    const what =
      reason === "body_battery"
        ? "Garmin ещё пересчитывает Body Battery"
        : reason === "sleep"
          ? "Garmin ещё обрабатывает сон"
          : "Garmin ещё обновляет данные";
    return { ok: `${uploaded}${what}, проверю ещё раз ${inSeconds(wait)}.`, recheck: wait, attempt: attempt + 1, fp: fresh.fp };
  }
  if (reason === "body_battery") {
    const bbAt = fresh.bb_at ? ` (у него значение ${at(fresh.bb_at)})` : "";
    return { ok: `Garmin пока не пересчитал Body Battery${bbAt}. Нажмите «Обновить» через несколько минут.` };
  }
  if (reason === "sleep") return { ok: "Сна за эту ночь у Garmin пока нет. Если часы были на руке, нажмите «Обновить» через несколько минут." };
  if (attempt > 0) return { ok: "Garmin всё досчитал, данные обновлены." };
  // The watch has not uploaded for a while: fresh numbers need the phone's Garmin Connect first.
  const stale = fresh.upload_at && Date.now() - Date.parse(fresh.upload_at) > 30 * 60_000;
  if (stale) {
    return { ok: `Данные обновлены. Часы последний раз выгружали данные ${at(fresh.upload_at!)}: чтобы получить свежие, откройте Garmin Connect на телефоне, дождитесь синхронизации и нажмите «Обновить».` };
  }
  return { ok: `Данные обновлены. ${uploaded}`.trim() };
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
