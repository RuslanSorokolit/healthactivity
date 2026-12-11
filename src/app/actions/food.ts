"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, type UserContext } from "@/lib/auth";
import { modelFor } from "@/lib/ai/models";
import { createAdminClient } from "@/lib/supabase/admin";
import { analyzeMealNow, IMAGE_TYPES, type ImageType, type MealImage } from "@/lib/food/analyze";
import { isMealType, isPortionFactor, mealTypeByHour, scaleGrams, type MealType } from "@/lib/food/rules";
import { addDays, formatTimeIn, isIsoDate } from "@/lib/utils/dates";
import { refreshGame } from "@/lib/game/refresh";
import type { FormState } from "./auth";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Claude runs after the response, so the person can take the next photo right away. */
function analyzeLater(ctx: UserContext, mealId: string, opts: { image?: MealImage | null; clarification?: string | null } = {}) {
  const user = { id: ctx.userId, timezone: ctx.profile.timezone, ai_settings: ctx.profile.ai_settings };
  after(() => analyzeMealNow(createAdminClient(), user, mealId, opts));
}

export async function addMeal(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireUser();
  const { supabase, userId, profile, today } = ctx;
  const photo = formData.get("photo");
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;
  const date = String(formData.get("date") ?? "") || today;
  const typeRaw = String(formData.get("meal_type") ?? "");
  if (!isIsoDate(date) || date > today || date < addDays(today, -30)) return { error: "Проверьте дату." };

  const file = photo instanceof File && photo.size > 0 ? photo : null;
  if (!file && !note) return { error: "Добавьте фото или опишите, что съели." };
  if (file && !IMAGE_TYPES.includes(file.type as ImageType)) return { error: "Нужна фотография в JPEG, PNG или WebP." };
  if (file && file.size > MAX_PHOTO_BYTES) return { error: "Фото слишком большое (больше 5 МБ)." };

  const now = new Date();
  const eatenAt = date === today ? now.toISOString() : `${date}T12:00:00Z`;
  const hour = Number(formatTimeIn(profile.timezone, now).slice(0, 2));
  const mealType: MealType | null = isMealType(typeRaw) ? typeRaw : date === today ? mealTypeByHour(hour) : null;

  const { data: meal, error } = await supabase
    .from("meals")
    .insert({
      user_id: userId,
      eaten_at: eatenAt,
      local_date: date,
      meal_type: mealType,
      note,
      status: "analyzing",
      ai_model: modelFor(profile.ai_settings, "food"),
    })
    .select("id")
    .single();
  if (error || !meal) return { error: error?.message ?? "Не удалось создать запись." };

  let image: MealImage | null = null;
  if (file) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${userId}/${meal.id}.${ext}`;
    const { error: upErr } = await supabase.storage.from("meal-photos").upload(path, bytes, { contentType: file.type, upsert: true });
    if (!upErr) await supabase.from("meals").update({ photo_path: path }).eq("id", meal.id);
    image = { base64: bytes.toString("base64"), mediaType: file.type as ImageType };
  }

  analyzeLater(ctx, meal.id, { image });
  refresh();
  return { ok: file ? "Фото отправлено. Claude считает калории, это около минуты." : "Записано. Claude считает калории, это около минуты." };
}

async function ownMeal(supabase: SupabaseClient, userId: string, mealId: string) {
  if (!UUID.test(mealId)) return null;
  const { data } = await supabase
    .from("meals")
    .select("id, local_date, note, photo_path, status")
    .eq("id", mealId)
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}

export async function reanalyzeMeal(mealId: string): Promise<FormState> {
  const ctx = await requireUser();
  const meal = await ownMeal(ctx.supabase, ctx.userId, mealId);
  if (!meal) return { error: "Нет такой записи." };
  if (!meal.photo_path && !meal.note) return { error: "Нет ни фото, ни описания для анализа." };
  await ctx.supabase.from("meals").update({ status: "analyzing", error: null }).eq("id", meal.id);
  analyzeLater(ctx, meal.id);
  refresh();
  return { ok: "Считаю заново…" };
}

/** "Это была гречка, без масла": Claude corrects its estimate with the person's words. */
export async function refineMeal(mealId: string, text: string): Promise<FormState> {
  const ctx = await requireUser();
  const clarification = String(text ?? "").trim().slice(0, 300);
  if (!clarification) return { error: "Напишите, что исправить." };
  const meal = await ownMeal(ctx.supabase, ctx.userId, mealId);
  if (!meal) return { error: "Нет такой записи." };
  // Keep the clarification with the meal, so a later recount remembers it.
  const note = [meal.note, `Уточнение: ${clarification}`].filter(Boolean).join("\n").slice(-500);
  await ctx.supabase.from("meals").update({ status: "analyzing", error: null, note }).eq("id", meal.id);
  analyzeLater(ctx, meal.id, { clarification });
  refresh();
  return { ok: "Пересчитываю с уточнением…" };
}

/** "Съел половину" / "порция была больше": scales every item of the meal. */
export async function scaleMeal(mealId: string, factor: number): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  if (!isPortionFactor(factor)) return { error: "Неизвестная порция." };
  const meal = await ownMeal(supabase, userId, mealId);
  if (!meal) return { error: "Нет такой записи." };
  const { data: items } = await supabase.from("meal_items").select("id, grams").eq("meal_id", meal.id).eq("user_id", userId);
  await Promise.all(
    (items ?? []).map((i) => supabase.from("meal_items").update({ grams: scaleGrams(Number(i.grams), factor), edited: true }).eq("id", i.id).eq("user_id", userId)),
  );
  await refreshGame(userId, meal.local_date);
  refresh();
  return { ok: "Порция изменена." };
}

export async function setMealType(mealId: string, type: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(mealId) || !isMealType(type)) return;
  await supabase.from("meals").update({ meal_type: type }).eq("id", mealId).eq("user_id", userId);
  refresh();
}

/** Logs a dish eaten before again, without calling Claude (and without its cost). */
export async function repeatMeal(mealId: string, date: string): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
  if (!UUID.test(mealId)) return { error: "Нет такой записи." };
  if (!isIsoDate(date) || date > today || date < addDays(today, -30)) return { error: "Проверьте дату." };
  const { data: src } = await supabase
    .from("meals")
    .select("id, title, photo_path, ai_model, ai_confidence, meal_type, meal_items(name, grams, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g, fiber_per_100g, position)")
    .eq("id", mealId)
    .eq("user_id", userId)
    .eq("status", "ready")
    .maybeSingle();
  if (!src || !src.meal_items?.length) return { error: "Это блюдо нельзя повторить." };

  const now = new Date();
  const hour = Number(formatTimeIn(profile.timezone, now).slice(0, 2));
  const { data: meal, error } = await supabase
    .from("meals")
    .insert({
      user_id: userId,
      eaten_at: date === today ? now.toISOString() : `${date}T12:00:00Z`,
      local_date: date,
      meal_type: date === today ? mealTypeByHour(hour) : src.meal_type,
      title: src.title,
      note: "Повтор",
      status: "ready",
      ai_model: src.ai_model,
      ai_confidence: src.ai_confidence,
    })
    .select("id")
    .single();
  if (error || !meal) return { error: error?.message ?? "Не удалось добавить." };
  const { error: itemsErr } = await supabase.from("meal_items").insert(
    src.meal_items.map((i) => ({ ...i, meal_id: meal.id, user_id: userId, edited: false })),
  );
  if (itemsErr) {
    await supabase.from("meals").delete().eq("id", meal.id);
    return { error: itemsErr.message };
  }
  if (src.photo_path) {
    const ext = src.photo_path.split(".").pop() ?? "jpg";
    const to = `${userId}/${meal.id}.${ext}`;
    const { error: cpErr } = await supabase.storage.from("meal-photos").copy(src.photo_path, to);
    if (!cpErr) await supabase.from("meals").update({ photo_path: to }).eq("id", meal.id);
  }
  await refreshGame(userId, date);
  refresh();
  return { ok: `Добавлено: ${src.title}.` };
}

export async function updateItemGrams(itemId: string, grams: number): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(itemId) || !Number.isFinite(grams) || grams < 0 || grams > 5000) return;
  const { data } = await supabase
    .from("meal_items")
    .update({ grams: Math.round(grams * 10) / 10, edited: true })
    .eq("id", itemId)
    .eq("user_id", userId)
    .select("meal_id");
  rescoreMealDay(userId, data?.[0]?.meal_id);
  refresh();
}

export async function deleteItem(itemId: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(itemId)) return;
  const { data } = await supabase.from("meal_items").delete().eq("id", itemId).eq("user_id", userId).select("meal_id");
  rescoreMealDay(userId, data?.[0]?.meal_id);
  refresh();
}

/** Protein totals feed the day's points: recount them after the response is sent. */
function rescoreMealDay(userId: string, mealId: string | undefined) {
  if (!mealId) return;
  after(async () => {
    const { data: meal } = await createAdminClient().from("meals").select("local_date").eq("id", mealId).eq("user_id", userId).maybeSingle();
    if (meal?.local_date) await refreshGame(userId, meal.local_date);
  });
}

export async function addItem(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  const mealId = String(formData.get("meal_id") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const n = (k: string) => Number(String(formData.get(k) ?? "").replace(",", ".") || 0);
  const grams = n("grams");
  if (!UUID.test(mealId) || !name) return { error: "Введите название." };
  if (!(grams > 0 && grams <= 5000)) return { error: "Проверьте граммы." };
  const vals = { kcal: n("kcal_per_100g"), p: n("protein_per_100g"), f: n("fat_per_100g"), c: n("carbs_per_100g") };
  if (vals.kcal < 0 || vals.kcal > 900 || [vals.p, vals.f, vals.c].some((v) => v < 0 || v > 100)) {
    return { error: "Значения на 100 г вне допустимых пределов." };
  }
  const { count } = await supabase.from("meal_items").select("id", { count: "exact", head: true }).eq("meal_id", mealId);
  const { error } = await supabase.from("meal_items").insert({
    meal_id: mealId,
    user_id: userId,
    position: count ?? 0,
    name,
    grams,
    kcal_per_100g: vals.kcal,
    protein_per_100g: vals.p,
    fat_per_100g: vals.f,
    carbs_per_100g: vals.c,
    edited: true,
  });
  if (error) return { error: error.message };
  await supabase.from("meals").update({ status: "ready", error: null }).eq("id", mealId).eq("user_id", userId);
  rescoreMealDay(userId, mealId);
  refresh();
  return { ok: "Добавлено." };
}

export async function deleteMeal(mealId: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(mealId)) return;
  const { data: meal } = await supabase.from("meals").select("photo_path, local_date").eq("id", mealId).eq("user_id", userId).maybeSingle();
  if (meal?.photo_path) await supabase.storage.from("meal-photos").remove([meal.photo_path]);
  await supabase.from("meals").delete().eq("id", mealId).eq("user_id", userId);
  if (meal?.local_date) await refreshGame(userId, meal.local_date);
  refresh();
}
