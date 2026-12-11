"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { recomputeScores } from "@/lib/sync/run";
import { endPeriodRows, isFlow, isSymptom, startPeriodRow, type CycleDay } from "@/lib/cycle/rules";
import { addDays, isIsoDate } from "@/lib/utils/dates";
import type { FormState } from "./auth";

// Cycle data is strictly private: these actions use the person's own session (RLS: own rows
// only) and nothing here reaches feeds, groups, «Люди» or notifications.

type Db = Awaited<ReturnType<typeof requireUser>>["supabase"];

async function loadDays(supabase: Db, userId: string, from: string, to: string): Promise<CycleDay[]> {
  const { data } = await supabase.from("cycle_days").select("date, flow, symptoms, ended").eq("user_id", userId).gte("date", from).lte("date", to).order("date");
  return (data ?? []).map((d) => ({
    date: d.date as string,
    flow: isFlow(d.flow) ? d.flow : null,
    symptoms: Array.isArray(d.symptoms) ? (d.symptoms as string[]) : [],
    ended: Boolean(d.ended),
  }));
}

async function ensureSettings(supabase: Db, userId: string) {
  await supabase.from("cycle_settings").upsert({ user_id: userId, enabled: true }, { onConflict: "user_id", ignoreDuplicates: true });
}

/**
 * Readiness allows for the normal shifts of the cycle, so after a change to periods or
 * settings the last five weeks are scored again, in the background. Deleting everything also
 * forgets the personal phase numbers the weekly run saved.
 */
function rescore(userId: string, today: string, opts: { forgetProfile?: boolean } = {}) {
  if (!hasAdminKey()) return;
  after(async () => {
    const admin = createAdminClient();
    try {
      if (opts.forgetProfile) {
        const { data } = await admin.from("learning").select("stats").eq("user_id", userId).maybeSingle();
        const stats = (data?.stats ?? null) as Record<string, unknown> | null;
        if (stats && "cycle" in stats) {
          delete stats.cycle;
          await admin.from("learning").update({ stats }).eq("user_id", userId);
        }
      }
      await recomputeScores(admin, userId, addDays(today, -34), today);
    } catch (err) {
      console.error("[cycle] rescore failed", err);
    }
  });
}

function rowOf(userId: string, d: CycleDay) {
  return { user_id: userId, date: d.date, flow: d.flow, symptoms: d.symptoms.slice(0, 16), ended: Boolean(d.ended), source: "manual" };
}

const SetupSchema = z.object({
  last_start: z.string().refine((v) => v === "" || isIsoDate(v), "Проверьте дату").optional(),
  cycle_len: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(15, "Цикл: от 15 до 60 дней").max(60, "Цикл: от 15 до 60 дней").nullable()),
  period_len: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(1, "Месячные: от 1 до 12 дней").max(12, "Месячные: от 1 до 12 дней").nullable()),
  hormonal: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

/** First setup and later changes: typical lengths, contraception, and (optionally) the last period start. */
export async function saveCycleSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const parsed = SetupSchema.safeParse({
    last_start: formData.get("last_start") ?? "",
    cycle_len: formData.get("cycle_len"),
    period_len: formData.get("period_len"),
    hormonal: formData.get("hormonal"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const f = parsed.data;
  const { error } = await supabase
    .from("cycle_settings")
    .upsert({ user_id: userId, enabled: true, cycle_len: f.cycle_len, period_len: f.period_len, hormonal: f.hormonal }, { onConflict: "user_id" });
  if (error) return { error: "Не получилось сохранить. Попробуйте ещё раз." };
  if (f.last_start) {
    if (f.last_start > today || f.last_start < addDays(today, -120)) return { error: "Дата начала: за последние 4 месяца и не позже сегодня." };
    const days = await loadDays(supabase, userId, f.last_start, f.last_start);
    if (!days[0]?.flow) await supabase.from("cycle_days").upsert(rowOf(userId, { date: f.last_start, flow: "medium", symptoms: days[0]?.symptoms ?? [] }), { onConflict: "user_id,date" });
  }
  rescore(userId, today);
  refresh();
  return { ok: "Сохранено. Советы будут учитывать цикл." };
}

/** «Начались»: today is the first day of a period. */
export async function startPeriod(): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  await ensureSettings(supabase, userId);
  const days = await loadDays(supabase, userId, today, today);
  const { error } = await supabase.from("cycle_days").upsert(rowOf(userId, startPeriodRow(days, today)), { onConflict: "user_id,date" });
  if (error) return { error: "Не получилось сохранить." };
  rescore(userId, today);
  refresh();
  return { ok: "Отмечено" };
}

/** «Закончились»: the period is over (its last day was today or yesterday). */
export async function endPeriod(): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const days = await loadDays(supabase, userId, addDays(today, -20), today);
  const rows = endPeriodRows(days, today);
  if (!rows.length) return { error: "Не нашла начала месячных за последние две недели." };
  // Clear an older «last day» mark inside this period first.
  await supabase.from("cycle_days").update({ ended: false }).eq("user_id", userId).gte("date", addDays(today, -20)).eq("ended", true);
  const { error } = await supabase.from("cycle_days").upsert(rows.map((r) => rowOf(userId, r)), { onConflict: "user_id,date" });
  if (error) return { error: "Не получилось сохранить." };
  rescore(userId, today);
  refresh();
  return { ok: "Отмечено" };
}

/** Turns one symptom on or off for a day (the chips on «Сегодня» and the calendar). */
export async function toggleSymptom(date: string, symptom: string): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  if (!isIsoDate(date) || date > today || date < addDays(today, -400) || !isSymptom(symptom)) return { error: "Не найдено." };
  const [row] = await loadDays(supabase, userId, date, date);
  let symptoms = row?.symptoms ?? [];
  if (symptoms.includes(symptom)) symptoms = symptoms.filter((s) => s !== symptom);
  else symptoms = symptom === "none" ? ["none"] : [...symptoms.filter((s) => s !== "none"), symptom];
  if (!row?.flow && !row?.ended && symptoms.length === 0) {
    await supabase.from("cycle_days").delete().eq("user_id", userId).eq("date", date);
  } else {
    const { error } = await supabase.from("cycle_days").upsert(rowOf(userId, { date, flow: row?.flow ?? null, symptoms, ended: row?.ended }), { onConflict: "user_id,date" });
    if (error) return { error: "Не получилось сохранить." };
  }
  refresh();
  return { ok: "Сохранено" };
}

/** Sets bleeding for a day from the calendar ("" = none). */
export async function setFlow(date: string, flow: string): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  if (!isIsoDate(date) || date > today || date < addDays(today, -400)) return { error: "Не найдено." };
  const value = isFlow(flow) ? flow : null;
  const [row] = await loadDays(supabase, userId, date, date);
  await ensureSettings(supabase, userId);
  if (!value && !(row?.symptoms.length ?? 0)) {
    await supabase.from("cycle_days").delete().eq("user_id", userId).eq("date", date);
  } else {
    const { error } = await supabase
      .from("cycle_days")
      .upsert(rowOf(userId, { date, flow: value, symptoms: row?.symptoms ?? [], ended: value ? row?.ended : false }), { onConflict: "user_id,date" });
    if (error) return { error: "Не получилось сохранить." };
  }
  if (Boolean(value) !== Boolean(row?.flow)) rescore(userId, today);
  refresh();
  return { ok: "Сохранено" };
}

/** Turns cycle tracking on or off (off keeps the data; the advice stops using it). */
export async function setCycleEnabled(enabled: boolean): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const { error } = await supabase.from("cycle_settings").upsert({ user_id: userId, enabled }, { onConflict: "user_id" });
  if (error) return { error: "Не получилось сохранить." };
  rescore(userId, today);
  refresh();
  return { ok: enabled ? "Включено" : "Выключено" };
}

/** Deletes every logged day and the settings. */
export async function deleteCycleData(): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  await supabase.from("cycle_days").delete().eq("user_id", userId);
  await supabase.from("cycle_settings").update({ enabled: false, cycle_len: null, period_len: null, hormonal: false }).eq("user_id", userId);
  rescore(userId, today, { forgetProfile: true });
  refresh();
  return { ok: "Все записи о цикле удалены." };
}

/** The one-tap «Укажите ваш пол» card on «Сегодня». For women the cycle is then on by default. */
export async function setSex(sex: string): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  if (sex !== "male" && sex !== "female") return { error: "Выберите вариант." };
  const { error } = await supabase.from("profiles").update({ sex }).eq("id", userId);
  if (error) return { error: "Не получилось сохранить." };
  refresh();
  return { ok: "Сохранено" };
}
