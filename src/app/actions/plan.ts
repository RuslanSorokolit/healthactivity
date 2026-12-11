"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { hasAiKey } from "@/lib/ai/client";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { buildPlan, GENERATING_STALE_MS, planTargets } from "@/lib/plan/generate";
import { COOKING, CUISINES, DIETS, LEVELS, LIKES, PLACES, PLAN_GOALS, type PlanParams } from "@/lib/plan/types";
import { refreshGame } from "@/lib/game/refresh";
import { healthOf, isActivityLevel, profileGoals, withGoal } from "@/lib/profile/about";
import { addDays, isIsoDate, localHour } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const num = (min: number, max: number) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(String(v).replace(",", "."))), z.number().min(min).max(max).nullable());

const ParamsSchema = z.object({
  goal: z.enum(PLAN_GOALS),
  sex: z.enum(["male", "female"], { message: "Укажите пол" }),
  birth_year: num(1920, 2015).refine((v) => v != null, "Укажите год рождения"),
  height_cm: num(120, 230).refine((v) => v != null, "Укажите рост"),
  weight_kg: num(30, 300).refine((v) => v != null, "Укажите текущий вес"),
  target_weight_kg: num(30, 300),
  target_date: z.preprocess((v) => (v === "" || v == null ? null : v), z.string().refine(isIsoDate, "Проверьте дату цели").nullable()),
  days_per_week: z.coerce.number().int().min(1).max(7),
  session_min: z.coerce.number().int().min(15).max(120),
  places: z.array(z.enum(PLACES)).min(1, "Выберите, где будете тренироваться"),
  level: z.enum(LEVELS),
  likes: z.array(z.enum(LIKES)),
  preferred_days: z.array(z.coerce.number().int().min(0).max(6)),
  limitations: z.string().trim().max(500),
  meals_per_day: z.coerce.number().int().min(2).max(6),
  diets: z.array(z.enum(DIETS)),
  cuisine: z.enum(CUISINES),
  cooking: z.enum(COOKING),
  food_notes: z.string().trim().max(500),
});

/** Saves the answers, starts Claude in the background and opens the plan page. */
export async function createPlan(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY в Vercel." };
  if (!hasAiKey()) return { error: "Claude пока не подключён: нужен ANTHROPIC_API_KEY в настройках Vercel." };

  const parsed = ParamsSchema.safeParse({
    goal: formData.get("goal"),
    sex: formData.get("sex"),
    birth_year: formData.get("birth_year"),
    height_cm: formData.get("height_cm"),
    weight_kg: formData.get("weight_kg"),
    target_weight_kg: formData.get("target_weight_kg"),
    target_date: formData.get("target_date"),
    days_per_week: formData.get("days_per_week"),
    session_min: formData.get("session_min"),
    places: formData.getAll("places"),
    level: formData.get("level"),
    likes: formData.getAll("likes"),
    preferred_days: formData.getAll("preferred_days"),
    limitations: formData.get("limitations") ?? "",
    meals_per_day: formData.get("meals_per_day"),
    diets: formData.getAll("diets"),
    cuisine: formData.get("cuisine"),
    cooking: formData.get("cooking"),
    food_notes: formData.get("food_notes") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля формы." };
  const p = parsed.data;
  const params: PlanParams = {
    ...p,
    birth_year: p.birth_year!,
    height_cm: p.height_cm!,
    weight_kg: p.weight_kg!,
    target_weight_kg: p.goal === "lose_weight" || p.goal === "gain_muscle" ? p.target_weight_kg : null,
    target_date: p.goal === "lose_weight" || p.goal === "gain_muscle" ? p.target_date : null,
  };

  // The weight goal must be in the right direction and at a safe pace.
  if (params.target_weight_kg != null) {
    if (params.goal === "lose_weight" && params.target_weight_kg >= params.weight_kg) return { error: "Целевой вес должен быть меньше текущего." };
    if (params.goal === "gain_muscle" && params.target_weight_kg <= params.weight_kg) return { error: "Для набора целевой вес должен быть больше текущего." };
    if (params.target_date) {
      if (params.target_date <= addDays(today, 13)) return { error: "Дата цели должна быть хотя бы через 2 недели." };
      const weeks = (Date.parse(params.target_date) - Date.parse(today)) / (7 * 86_400_000);
      const pace = Math.abs(params.target_weight_kg - params.weight_kg) / weeks;
      const safe = params.goal === "lose_weight" ? params.weight_kg * 0.01 : params.weight_kg * 0.005;
      if (pace > safe) {
        const need = Math.ceil(Math.abs(params.target_weight_kg - params.weight_kg) / safe);
        return {
          error: `Такой темп (${pace.toFixed(1).replace(".", ",")} кг в неделю) слишком быстрый и небезопасный. Отодвиньте дату хотя бы на ${addDays(today, need * 7).split("-").reverse().join(".")}.`,
        };
      }
    }
  }

  const admin = createAdminClient();
  await admin
    .from("plans")
    .update({ status: "failed", error: "Составление прервалось." })
    .eq("user_id", userId)
    .eq("status", "generating")
    .lt("created_at", new Date(Date.now() - GENERATING_STALE_MS).toISOString());
  const { data: busy } = await admin.from("plans").select("id").eq("user_id", userId).eq("status", "generating").maybeSingle();
  if (busy) return { error: "План уже составляется: подождите минуту-две." };

  // The plan form edits the same injuries and food rules as Settings → «Здоровье и особенности».
  const health = healthOf({ ...healthOf(profile.health), limitations: params.limitations, diets: params.diets });
  await supabase.from("profiles").update({ sex: params.sex, birth_year: params.birth_year, height_cm: params.height_cm, goal: params.goal, goals: withGoal(profileGoals(profile), params.goal), health }).eq("id", userId);

  // Record the weight if it differs from the last one.
  const { data: last } = await supabase
    .from("body_measurements")
    .select("weight_kg")
    .eq("user_id", userId)
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last?.weight_kg == null || Math.abs(Number(last.weight_kg) - params.weight_kg) >= 0.1) {
    await supabase.from("body_measurements").insert({ user_id: userId, source: "manual", date: today, weight_kg: params.weight_kg });
  }

  // Keep the weight goal (used by the "Вес" page and the morning advice) in step with the plan.
  if (params.target_weight_kg != null) {
    const weeks = params.target_date ? Math.max(1, (Date.parse(params.target_date) - Date.parse(today)) / (7 * 86_400_000)) : null;
    await supabase.from("goals").update({ active: false }).eq("user_id", userId).eq("kind", "weight").eq("active", true);
    await supabase.from("goals").insert({
      user_id: userId,
      kind: "weight",
      target_value: params.target_weight_kg,
      start_value: params.weight_kg,
      start_date: today,
      target_date: params.target_date,
      rate_per_week: weeks ? Math.round(((params.target_weight_kg - params.weight_kg) / weeks) * 100) / 100 : null,
    });
  }

  const { nutrition, avgSteps } = await planTargets(admin, userId, params, today, isActivityLevel(profile.activity_level) ? profile.activity_level : null);
  // Late in the day the plan starts tomorrow, so today's session is not "missed" at once.
  const startsOn = localHour(profile.timezone) >= 15 ? addDays(today, 1) : today;
  const { data: plan, error } = await admin
    .from("plans")
    .insert({ user_id: userId, status: "generating", goal: params.goal, params, targets: { nutrition, avg_steps: avgSteps }, starts_on: startsOn })
    .select("id")
    .single();
  if (error || !plan) return { error: `Не удалось начать: ${error?.message ?? "нет ответа базы"}` };

  after(() => buildPlan(admin, userId, plan.id as string));
  redirect("/plan");
}

/** Runs Claude again for a plan that failed, with the same answers. */
export async function retryPlan(): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey() || !hasAiKey()) return { error: "Сервер или Claude не настроены." };
  const admin = createAdminClient();
  const { data: failed } = await admin.from("plans").select("id").eq("user_id", userId).eq("status", "failed").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!failed) return { error: "Нечего повторять." };
  const { error } = await admin.from("plans").update({ status: "generating", error: null, created_at: new Date().toISOString() }).eq("id", failed.id);
  if (error) return { error: error.message.includes("plans_one_generating") ? "План уже составляется." : error.message };
  after(() => buildPlan(admin, userId, failed.id as string));
  refresh();
  return { ok: "Составляю заново…" };
}

/** The person's own mark on a session: done, skipped, or cleared. */
export async function markSession(sessionId: string, mark: "done" | "skipped" | null): Promise<void> {
  const { supabase, userId, today } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || ![null, "done", "skipped"].includes(mark)) return;
  const { data } = await supabase
    .from("plan_sessions")
    .update({ mark, marked_at: mark ? new Date().toISOString() : null })
    .eq("id", sessionId)
    .eq("user_id", userId)
    .lte("date", today)
    .select("date");
  if (data?.[0]?.date) await refreshGame(userId, data[0].date as string);
  refresh();
}

/** Stops the current plan; the history stays. */
export async function archivePlan(): Promise<void> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return;
  await createAdminClient().from("plans").update({ status: "archived" }).eq("user_id", userId).eq("status", "active");
  refresh();
}
