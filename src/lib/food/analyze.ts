import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { analyzeFoodPhoto, type Correction, type PreviousItem } from "../ai/food";
import { describeAiError } from "../ai/client";
import type { AiSettings } from "../ai/models";
import type { Recommendation } from "../ai/recommendation";
import { effectiveNutrition } from "../plan/nutrition";
import type { NutritionTargets } from "../plan/types";
import type { Targets } from "../learning/targets";
import { refreshGame } from "../game/refresh";
import { formatTimeIn } from "../utils/dates";
import { dayContextLines, isMealType } from "./rules";
import { healthFoodLines, healthOf } from "../profile/about";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export interface MealImage {
  base64: string;
  mediaType: ImageType;
}

/** The day's calorie and protein target: the morning advice first, then the plan. */
export async function dayTargets(db: SupabaseClient, userId: string, date: string): Promise<{ kcal: number | null; protein: number | null }> {
  const [recRes, planRes, learnRes] = await Promise.all([
    db.from("recommendations").select("content").eq("user_id", userId).eq("date", date).eq("kind", "daily").maybeSingle(),
    db.from("plans").select("targets").eq("user_id", userId).eq("status", "active").maybeSingle(),
    db.from("learning").select("targets").eq("user_id", userId).maybeSingle(),
  ]);
  const rec = (recRes.data?.content as Recommendation | undefined)?.nutrition;
  if (rec?.kcal_target) return { kcal: rec.kcal_target, protein: rec.protein_g ?? null };
  const plan = effectiveNutrition(
    (planRes.data?.targets as { nutrition?: NutritionTargets } | undefined)?.nutrition,
    (learnRes.data?.targets as Targets | undefined)?.kcal?.value,
  );
  return plan ? { kcal: plan.kcal, protein: plan.protein_g } : { kcal: null, protein: null };
}

async function recentCorrections(db: SupabaseClient, userId: string): Promise<Correction[]> {
  const { data } = await db
    .from("meal_items")
    .select("name, ai_grams, grams")
    .eq("user_id", userId)
    .eq("edited", true)
    .not("ai_grams", "is", null)
    .order("created_at", { ascending: false })
    .limit(15);
  return (data ?? []).map((c) => ({ name: c.name, ai_grams: c.ai_grams != null ? Number(c.ai_grams) : null, grams: Number(c.grams) }));
}

async function loadImage(db: SupabaseClient, path: string): Promise<MealImage | null> {
  const { data: blob } = await db.storage.from("meal-photos").download(path);
  if (!blob) return null;
  const type = (IMAGE_TYPES as readonly string[]).includes(blob.type) ? (blob.type as ImageType) : "image/jpeg";
  return { base64: Buffer.from(await blob.arrayBuffer()).toString("base64"), mediaType: type };
}

/**
 * Runs Claude on one meal and replaces its items with the estimate. Meant to run after the
 * response (inside after()) with the admin client, so every query is scoped to the user.
 * Never throws: a failure is written to the meal.
 */
export async function analyzeMealNow(
  db: SupabaseClient,
  user: { id: string; timezone: string; ai_settings: AiSettings | null },
  mealId: string,
  opts: { image?: MealImage | null; clarification?: string | null } = {},
): Promise<void> {
  const { data: meal } = await db
    .from("meals")
    .select("id, eaten_at, local_date, note, meal_type, photo_path, meal_items(name, grams, kcal_per_100g, position)")
    .eq("id", mealId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!meal) return;
  try {
    const image = opts.image ?? (meal.photo_path ? await loadImage(db, meal.photo_path) : null);
    if (!image && !meal.note) throw new Error("Нет ни фото, ни описания для анализа.");

    const [targets, othersRes, corrections, healthRes] = await Promise.all([
      dayTargets(db, user.id, meal.local_date),
      db.from("meals").select("id, kcal, protein_g, eaten_at").eq("user_id", user.id).eq("local_date", meal.local_date).eq("status", "ready").neq("id", meal.id),
      recentCorrections(db, user.id),
      // Allergies, food rules and conditions from Settings → «Здоровье и особенности».
      db.from("profiles").select("health").eq("id", user.id).maybeSingle(),
    ]);
    const before = (othersRes.data ?? []).filter((m) => m.eaten_at <= meal.eaten_at);
    const day = [
      ...dayContextLines({
        kcal_target: targets.kcal,
        protein_target: targets.protein,
        eaten_kcal: before.reduce((s, m) => s + Number(m.kcal), 0),
        eaten_protein: before.reduce((s, m) => s + Number(m.protein_g), 0),
        meals_before: before.length,
      }),
      ...healthFoodLines(healthOf(healthRes.data?.health)),
    ];
    const previous: PreviousItem[] = opts.clarification
      ? [...((meal.meal_items ?? []) as Array<PreviousItem & { position: number }>)]
          .sort((a, b) => a.position - b.position)
          .map((i) => ({ name: i.name, grams: Number(i.grams), kcal_per_100g: Number(i.kcal_per_100g) }))
      : [];

    const { analysis, model } = await analyzeFoodPhoto({
      userId: user.id,
      settings: user.ai_settings,
      image,
      note: meal.note,
      localTime: formatTimeIn(user.timezone, meal.eaten_at),
      timezone: user.timezone,
      corrections,
      day,
      clarification: opts.clarification ?? null,
      previous,
    });

    if (!analysis.is_food || analysis.items.length === 0) {
      await db
        .from("meals")
        .update({ status: "failed", error: "Claude не нашёл на фото еду. Можно описать словами или добавить продукты вручную.", ai_model: model, ai_comment: analysis.comment || null, tip: null })
        .eq("id", meal.id)
        .eq("user_id", user.id);
      return;
    }
    await db.from("meal_items").delete().eq("meal_id", meal.id).eq("user_id", user.id);
    const { error: itemsError } = await db.from("meal_items").insert(
      analysis.items.map((i, idx) => ({
        meal_id: meal.id,
        user_id: user.id,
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
    await db
      .from("meals")
      .update({
        status: "ready",
        title: analysis.title.slice(0, 120),
        meal_type: isMealType(meal.meal_type) ? meal.meal_type : analysis.meal_type_guess,
        ai_model: model,
        ai_confidence: analysis.overall_confidence,
        ai_comment: analysis.comment || null,
        tip: analysis.tip || null,
        error: null,
      })
      .eq("id", meal.id)
      .eq("user_id", user.id);
  } catch (err) {
    const message = describeAiError(err);
    await db.from("meals").update({ status: "failed", error: message.slice(0, 300) }).eq("id", meal.id).eq("user_id", user.id);
  } finally {
    await refreshGame(user.id, meal.local_date);
  }
}
