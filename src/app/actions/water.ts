"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { WATER_KIND_KEYS, WATER_PRESETS, drinkFacts, type WaterKind } from "@/lib/water/rules";
import { addDays, isIsoDate, tzOffsetMinutes } from "@/lib/utils/dates";
import type { FormState } from "./auth";

export interface WaterInput {
  preset?: string;
  kind?: WaterKind;
  volume_ml?: number;
  /** A past day (YYYY-MM-DD) to log afterwards; today by default. */
  date?: string;
}

const AddSchema = z.object({
  preset: z.string().max(20).optional(),
  kind: z.enum(WATER_KIND_KEYS as [WaterKind, ...WaterKind[]]).optional(),
  volume_ml: z.coerce.number().int().min(10, "Объём: от 10 мл").max(3000, "Объём: до 3 л за раз").optional(),
  date: z.string().max(10).optional(),
});

/** Local noon on a date → UTC ISO string (for drinks logged afterwards). */
function noonOf(date: string, timeZone: string): string {
  const naive = Date.parse(`${date}T12:00:00Z`);
  return new Date(naive - tzOffsetMinutes(timeZone, naive) * 60_000).toISOString();
}

export async function addWater(input: WaterInput): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
  const parsed = AddSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте объём." };
  const f = parsed.data;
  const preset = WATER_PRESETS.find((p) => p.key === f.preset);
  const kind = preset?.kind ?? f.kind;
  const volume = preset?.volume_ml ?? f.volume_ml;
  if (!kind || !volume) return { error: "Выберите напиток и объём." };
  const past = f.date && isIsoDate(f.date) && f.date < today && f.date >= addDays(today, -30) ? f.date : null;
  const { error } = await supabase.from("water_log").insert({
    user_id: userId,
    date: past ?? today,
    logged_at: past ? noonOf(past, profile.timezone) : new Date().toISOString(),
    kind,
    volume_ml: volume,
    ...drinkFacts(kind, volume),
    source: "manual",
  });
  if (error) return { error: "Не получилось сохранить. Попробуйте ещё раз." };
  revalidatePath("/food");
  revalidatePath("/");
  return { ok: "Записано" };
}

export async function deleteWater(id: string): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Не найдено." };
  await supabase.from("water_log").delete().eq("id", id).eq("user_id", userId);
  revalidatePath("/food");
  revalidatePath("/");
  return { ok: "Удалено" };
}
