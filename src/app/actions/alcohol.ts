"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { DRINK_KIND_KEYS, PRESETS, drinkKcal, eveningOf, standardDrinks, type DrinkKind } from "@/lib/alcohol/rules";
import { addDays, isIsoDate, tzOffsetMinutes } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const AddSchema = z.object({
  preset: z.string().max(20).optional(),
  kind: z.enum(DRINK_KIND_KEYS as [DrinkKind, ...DrinkKind[]]).optional(),
  volume_ml: z.coerce.number().int().min(10).max(3000).optional(),
  abv: z.coerce.number().gt(0).max(80).optional(),
  count: z.coerce.number().int().min(1).max(30).catch(1),
  /** "now", or an evening (YYYY-MM-DD) to log afterwards. */
  when: z.string().max(10).catch("now"),
});

/** Local wall time on a date → UTC ISO string. */
function atLocal(date: string, hhmm: string, timeZone: string): string {
  const naive = Date.parse(`${date}T${hhmm}:00Z`);
  return new Date(naive - tzOffsetMinutes(timeZone, naive) * 60_000).toISOString();
}

/** Adds a drink (a preset or a custom one). Private to the person. */
export interface DrinkInput {
  preset?: string;
  kind?: DrinkKind;
  volume_ml?: number;
  abv?: number;
  count?: number;
  when?: string;
}

export async function addDrink(input: DrinkInput): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
  const parsed = AddSchema.safeParse(input);
  if (!parsed.success) return { error: "Проверьте объём и крепость." };
  const f = parsed.data;
  const preset = PRESETS.find((p) => p.key === f.preset);
  const kind = preset?.kind ?? f.kind;
  const volume = preset?.volume_ml ?? f.volume_ml;
  const abv = preset?.abv ?? f.abv;
  if (!kind || !volume || !abv) return { error: "Выберите напиток." };

  let date: string;
  let drankAt: string;
  if (f.when !== "now" && isIsoDate(f.when) && f.when <= today && f.when >= addDays(today, -30)) {
    date = f.when;
    drankAt = atLocal(f.when, "21:00", profile.timezone);
  } else {
    const now = new Date();
    date = eveningOf(profile.timezone, now);
    drankAt = now.toISOString();
  }

  const { error } = await supabase.from("alcohol_drinks").insert({
    user_id: userId,
    date,
    drank_at: drankAt,
    kind,
    volume_ml: volume,
    abv,
    count: f.count,
    std_drinks: standardDrinks(volume, abv, f.count),
    kcal: drinkKcal(kind, volume, abv, f.count),
  });
  if (error) return { error: "Не получилось сохранить. Попробуйте ещё раз." };
  revalidatePath("/food");
  revalidatePath("/");
  return { ok: "Записано" };
}

export async function deleteDrink(id: string): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Не найдено." };
  await supabase.from("alcohol_drinks").delete().eq("id", id).eq("user_id", userId);
  revalidatePath("/food");
  revalidatePath("/");
  return { ok: "Удалено" };
}
