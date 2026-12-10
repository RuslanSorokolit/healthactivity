"use server";

import { refresh } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/auth";
import { analyzeFoodPhoto, type Correction } from "@/lib/ai/food";
import { describeAiError } from "@/lib/ai/client";
import { modelFor, type AiSettings } from "@/lib/ai/models";
import { addDays, formatTimeIn, isIsoDate } from "@/lib/utils/dates";
import { after } from "next/server";
import { refreshGame } from "@/lib/game/refresh";
import type { FormState } from "./auth";

const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
type MealType = (typeof MEAL_TYPES)[number];
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mealTypeByHour(hour: number): MealType {
  if (hour < 11) return "breakfast";
  if (hour < 16) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

async function recentCorrections(supabase: SupabaseClient, userId: string): Promise<Correction[]> {
  const { data } = await supabase
    .from("meal_items")
    .select("name, ai_grams, grams")
    .eq("user_id", userId)
    .eq("edited", true)
    .order("created_at", { ascending: false })
    .limit(15);
  return (data ?? []).map((c) => ({ name: c.name, ai_grams: c.ai_grams != null ? Number(c.ai_grams) : null, grams: Number(c.grams) }));
}

/** Runs Claude on a meal and replaces its items with the estimate. */
async function analyzeMeal(
  supabase: SupabaseClient,
  userId: string,
  settings: AiSettings | null,
  timezone: string,
  meal: { id: string; eaten_at: string; note: string | null; meal_type: string | null },
  image: { base64: string; mediaType: ImageType } | null,
): Promise<FormState> {
  await supabase.from("meals").update({ status: "analyzing", error: null }).eq("id", meal.id);
  try {
    const { analysis, model } = await analyzeFoodPhoto({
      userId,
      settings,
      image,
      note: meal.note,
      localTime: formatTimeIn(timezone, meal.eaten_at),
      corrections: await recentCorrections(supabase, userId),
    });
    if (!analysis.is_food || analysis.items.length === 0) {
      await supabase
        .from("meals")
        .update({ status: "failed", error: "На фото не видно еды.", ai_model: model, ai_comment: analysis.comment })
        .eq("id", meal.id);
      return { error: "Claude не нашёл на фото еду. Можно добавить блюда вручную." };
    }
    await supabase.from("meal_items").delete().eq("meal_id", meal.id);
    const { error: itemsError } = await supabase.from("meal_items").insert(
      analysis.items.map((i, idx) => ({
        meal_id: meal.id,
        user_id: userId,
        position: idx,
        name: i.name,
        grams: i.grams,
        ai_grams: i.grams,
        kcal_per_100g: i.kcal_per_100g,
        protein_per_100g: i.protein_per_100g,
        fat_per_100g: i.fat_per_100g,
        carbs_per_100g: i.carbs_per_100g,
        fiber_per_100g: i.fiber_per_100g,
        confidence: i.confidence,
      })),
    );
    if (itemsError) throw new Error(itemsError.message);
    await supabase
      .from("meals")
      .update({
        status: "ready",
        title: analysis.title.slice(0, 120),
        meal_type: meal.meal_type ?? analysis.meal_type_guess,
        ai_model: model,
        ai_confidence: analysis.overall_confidence,
        ai_comment: analysis.comment.slice(0, 500),
        error: null,
      })
      .eq("id", meal.id);
    return { ok: "Готово. Проверьте граммовку: её можно поправить." };
  } catch (err) {
    const message = describeAiError(err);
    await supabase.from("meals").update({ status: "failed", error: message.slice(0, 300) }).eq("id", meal.id);
    return { error: message };
  }
}

export async function addMeal(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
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
  const mealType = (MEAL_TYPES as readonly string[]).includes(typeRaw) ? (typeRaw as MealType) : date === today ? mealTypeByHour(hour) : null;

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
    .select("id, eaten_at, note, meal_type")
    .single();
  if (error || !meal) return { error: error?.message ?? "Не удалось создать запись." };

  let image: { base64: string; mediaType: ImageType } | null = null;
  if (file) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${userId}/${meal.id}.${ext}`;
    const { error: upErr } = await supabase.storage.from("meal-photos").upload(path, bytes, { contentType: file.type, upsert: true });
    if (!upErr) await supabase.from("meals").update({ photo_path: path }).eq("id", meal.id);
    image = { base64: bytes.toString("base64"), mediaType: file.type as ImageType };
  }

  const result = await analyzeMeal(supabase, userId, profile.ai_settings, profile.timezone, meal, image);
  await refreshGame(userId, date);
  refresh();
  return result;
}

export async function reanalyzeMeal(mealId: string): Promise<FormState> {
  const { supabase, userId, profile } = await requireUser();
  if (!UUID.test(mealId)) return { error: "Нет такой записи." };
  const { data: meal } = await supabase
    .from("meals")
    .select("id, eaten_at, note, meal_type, photo_path, local_date")
    .eq("id", mealId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!meal) return { error: "Нет такой записи." };
  let image: { base64: string; mediaType: ImageType } | null = null;
  if (meal.photo_path) {
    const { data: blob } = await supabase.storage.from("meal-photos").download(meal.photo_path);
    if (blob) {
      const type = (IMAGE_TYPES as readonly string[]).includes(blob.type) ? (blob.type as ImageType) : "image/jpeg";
      image = { base64: Buffer.from(await blob.arrayBuffer()).toString("base64"), mediaType: type };
    }
  }
  if (!image && !meal.note) return { error: "Нет ни фото, ни описания для анализа." };
  const result = await analyzeMeal(supabase, userId, profile.ai_settings, profile.timezone, meal, image);
  await refreshGame(userId, meal.local_date);
  refresh();
  return result;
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
  rescoreMealDay(supabase, userId, data?.[0]?.meal_id);
  refresh();
}

export async function deleteItem(itemId: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(itemId)) return;
  const { data } = await supabase.from("meal_items").delete().eq("id", itemId).eq("user_id", userId).select("meal_id");
  rescoreMealDay(supabase, userId, data?.[0]?.meal_id);
  refresh();
}

/** Protein totals feed the day's points: recount them after the response is sent. */
function rescoreMealDay(supabase: SupabaseClient, userId: string, mealId: string | undefined) {
  if (!mealId) return;
  after(async () => {
    const { data: meal } = await supabase.from("meals").select("local_date").eq("id", mealId).maybeSingle();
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
  rescoreMealDay(supabase, userId, mealId);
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
