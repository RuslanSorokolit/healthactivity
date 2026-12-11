"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { ACTIVITY_LEVELS, DEVICES, DEVICE_ANCHOR, DEVICE_SOURCE, TRAINING_FREQS } from "@/lib/profile/about";
import { PLAN_GOALS } from "@/lib/plan/types";
import { applyCycleSetup, rescoreCycle } from "@/lib/cycle/write";
import { isIsoDate, isValidTimeZone } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const blank = (v: unknown) => (v === "" || v == null ? null : v);
const num = (min: number, max: number, msg: string) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(String(v).replace(",", "."))), z.number({ message: msg }).min(min, msg).max(max, msg).nullable());
const oneOf = <T extends readonly [string, ...string[]]>(values: T) => z.preprocess(blank, z.enum(values).nullable());

const AboutSchema = z.object({
  display_name: z.string().trim().min(1, "Как к вам обращаться?").max(60),
  sex: oneOf(["male", "female"] as const),
  birth_year: num(1920, new Date().getFullYear() - 10, "Проверьте год рождения"),
  height_cm: num(100, 250, "Рост: от 100 до 250 см"),
  weight_kg: num(30, 300, "Вес: от 30 до 300 кг"),
  goal: oneOf(PLAN_GOALS),
  target_weight_kg: num(30, 300, "Целевой вес: от 30 до 300 кг"),
  activity_level: oneOf(ACTIVITY_LEVELS),
  training_freq: oneOf(TRAINING_FREQS),
  device: oneOf(DEVICES),
  timezone: z.string().refine(isValidTimeZone, "Неизвестный часовой пояс"),
  // Women's accounts only; every answer can be skipped.
  last_start: z.preprocess(blank, z.string().refine(isIsoDate, "Проверьте дату начала месячных").nullable()),
  cycle_len: num(15, 60, "Длина цикла: от 15 до 60 дней"),
  period_len: num(1, 12, "Месячные: от 1 до 12 дней"),
  contraception: oneOf(["none", "hormonal"] as const),
  cycle_off: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

/**
 * Saves the questionnaire: profile fields, today's weight, the weight goal and, for women,
 * the cycle basics. Then opens the watch card the person picked (new accounts) or «Сегодня».
 */
export async function saveAbout(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const parsed = AboutSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте ответы." };
  const f = parsed.data;
  const weightGoal = f.goal === "lose_weight" || f.goal === "gain_muscle";
  if (weightGoal && f.target_weight_kg != null && f.weight_kg != null) {
    if (f.goal === "lose_weight" && f.target_weight_kg >= f.weight_kg) return { error: "Целевой вес должен быть меньше текущего." };
    if (f.goal === "gain_muscle" && f.target_weight_kg <= f.weight_kg) return { error: "Для набора целевой вес должен быть больше текущего." };
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      display_name: f.display_name,
      sex: f.sex,
      birth_year: f.birth_year,
      height_cm: f.height_cm,
      goal: f.goal,
      activity_level: f.activity_level,
      training_freq: f.training_freq,
      device: f.device,
      timezone: f.timezone,
      onboarded_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (error) return { error: `Не получилось сохранить: ${error.message}` };

  // Today's weight, if it differs from the last one.
  const { data: last } = await supabase
    .from("body_measurements")
    .select("weight_kg")
    .eq("user_id", userId)
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const weightNow = f.weight_kg ?? (last?.weight_kg != null ? Number(last.weight_kg) : null);
  if (f.weight_kg != null && (last?.weight_kg == null || Math.abs(Number(last.weight_kg) - f.weight_kg) >= 0.1)) {
    await supabase.from("body_measurements").insert({ user_id: userId, source: "manual", date: today, weight_kg: f.weight_kg });
  }

  // The weight goal (used by «Вес», the plan and the morning advice), when it changed.
  if (weightGoal && f.target_weight_kg != null) {
    const { data: current } = await supabase.from("goals").select("target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle();
    if (!current || Math.abs(Number(current.target_value) - f.target_weight_kg) >= 0.1) {
      await supabase.from("goals").update({ active: false }).eq("user_id", userId).eq("kind", "weight").eq("active", true);
      await supabase.from("goals").insert({ user_id: userId, kind: "weight", target_value: f.target_weight_kg, start_value: weightNow, start_date: today });
    }
  }

  // Cycle basics. Nothing answered = on by default with typical numbers until she logs a period.
  if (f.sex === "female") {
    if (f.cycle_off) {
      await supabase.from("cycle_settings").upsert({ user_id: userId, enabled: false }, { onConflict: "user_id" });
      rescoreCycle(userId, today);
    } else if (f.last_start || f.cycle_len != null || f.period_len != null || f.contraception) {
      const cycleError = await applyCycleSetup(supabase, userId, today, {
        last_start: f.last_start,
        cycle_len: f.cycle_len,
        period_len: f.period_len,
        hormonal: f.contraception === "hormonal",
      });
      if (cycleError) return { error: cycleError };
      rescoreCycle(userId, today);
    }
  }

  revalidatePath("/", "layout");
  // Next: connect the watch the person picked, unless it already sends data.
  const anchor = f.device ? DEVICE_ANCHOR[f.device] : null;
  const source = f.device ? DEVICE_SOURCE[f.device] : null;
  const { data: conn } = source
    ? await supabase.from("source_connections").select("status").eq("user_id", userId).eq("source", source).neq("status", "disconnected").maybeSingle()
    : { data: null };
  if (formData.get("welcome") === "1" || (anchor && !conn)) redirect(`/settings?welcome=1${anchor && !conn ? `#${anchor}` : ""}`);
  redirect("/?about=saved");
}

/** «Не сейчас» on «Сегодня»: stop asking (everything stays editable in Settings). */
export async function dismissAbout(): Promise<void> {
  const { supabase, userId } = await requireUser();
  await supabase.from("profiles").update({ onboarded_at: new Date().toISOString() }).eq("id", userId);
  revalidatePath("/", "layout");
}
