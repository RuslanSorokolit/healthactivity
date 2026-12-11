"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { addDays, isIsoDate } from "@/lib/utils/dates";
import { refreshGame } from "@/lib/game/refresh";
import type { FormState } from "./auth";

const num = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v == null ? null : Number(String(v).replace(",", "."))),
    z.number().min(min).max(max).nullable(),
  );

const WeightSchema = z.object({
  weight_kg: num(20, 400).refine((v) => v != null, "Введите вес"),
  body_fat_pct: num(2, 75),
  waist_cm: num(30, 250),
  date: z.string().refine(isIsoDate, "Проверьте дату"),
  note: z.string().trim().max(200).optional(),
});

export async function addWeight(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const parsed = WeightSchema.safeParse({
    weight_kg: formData.get("weight_kg"),
    body_fat_pct: formData.get("body_fat_pct"),
    waist_cm: formData.get("waist_cm"),
    date: formData.get("date") || today,
    note: formData.get("note") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const d = parsed.data;
  if (d.date > today || d.date < addDays(today, -365)) return { error: "Дата должна быть в пределах последнего года." };

  const { error } = await supabase.from("body_measurements").insert({
    user_id: userId,
    source: "manual",
    date: d.date,
    measured_at: d.date === today ? new Date().toISOString() : `${d.date}T08:00:00Z`,
    weight_kg: d.weight_kg,
    body_fat_pct: d.body_fat_pct,
    waist_cm: d.waist_cm,
    note: d.note || null,
  });
  if (error) return { error: error.message };
  await refreshGame(userId, d.date);
  refresh();
  return { ok: "Записано." };
}

export async function deleteWeight(id: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const { data } = await supabase.from("body_measurements").delete().eq("id", id).eq("user_id", userId).eq("source", "manual").select("date");
  if (data?.[0]?.date) await refreshGame(userId, data[0].date as string);
  refresh();
}

const GoalSchema = z.object({
  target: num(30, 300).refine((v) => v != null, "Введите целевой вес"),
  target_date: z.preprocess((v) => (v === "" ? null : v), z.string().refine(isIsoDate).nullable()),
});

export async function setWeightGoal(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const parsed = GoalSchema.safeParse({ target: formData.get("target"), target_date: formData.get("target_date") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const { target, target_date } = parsed.data;
  if (target_date && target_date <= today) return { error: "Дата цели должна быть в будущем." };

  const { data: last } = await supabase
    .from("body_measurements")
    .select("weight_kg")
    .eq("user_id", userId)
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const start = last?.weight_kg != null ? Number(last.weight_kg) : null;

  let rate: number | null = null;
  if (start != null && target_date) {
    const weeks = Math.max(1, (Date.parse(target_date) - Date.parse(today)) / (7 * 86_400_000));
    rate = Math.round(((target! - start) / weeks) * 100) / 100;
  }
  // Safe pace: no faster than 1% of body weight per week.
  if (rate != null && start != null && Math.abs(rate) > start * 0.01) {
    return {
      error: `Такой темп (${String(Math.round(Math.abs(rate) * 100) / 100).replace(".", ",")} кг в неделю) слишком быстрый. Безопасно до ${String(Math.round(start * 0.01 * 10) / 10).replace(".", ",")} кг в неделю: отодвиньте дату.`,
    };
  }

  await supabase.from("goals").update({ active: false }).eq("user_id", userId).eq("kind", "weight").eq("active", true);
  const { error } = await supabase.from("goals").insert({
    user_id: userId,
    kind: "weight",
    target_value: target,
    start_value: start,
    start_date: today,
    target_date,
    rate_per_week: rate,
  });
  if (error) return { error: error.message };
  refresh();
  return { ok: "Цель сохранена." };
}

export async function clearWeightGoal(): Promise<void> {
  const { supabase, userId } = await requireUser();
  await supabase.from("goals").update({ active: false }).eq("user_id", userId).eq("kind", "weight").eq("active", true);
  refresh();
}
