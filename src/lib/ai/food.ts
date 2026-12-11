import "server-only";
import { z } from "zod";
import { callStructured } from "./client";
import { modelFor, type AiSettings } from "./models";
import { FOOD_SYSTEM } from "./prompts";

export const FoodAnalysisSchema = z.object({
  is_food: z.boolean(),
  title: z.string(),
  meal_type_guess: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  items: z.array(
    z.object({
      name: z.string(),
      grams: z.number(),
      kcal_per_100g: z.number(),
      protein_per_100g: z.number(),
      fat_per_100g: z.number(),
      carbs_per_100g: z.number(),
      fiber_per_100g: z.number(),
      confidence: z.number(),
    }),
  ),
  overall_confidence: z.number(),
  /** What to check or clarify about this estimate (empty when nothing). */
  comment: z.string(),
  /** How this meal fits the person's day and what to add or watch next. */
  tip: z.string(),
});

export type FoodAnalysis = z.infer<typeof FoodAnalysisSchema>;

export interface Correction {
  name: string;
  ai_grams: number | null;
  grams: number;
}

export interface PreviousItem {
  name: string;
  grams: number;
  kcal_per_100g: number;
}

export async function analyzeFoodPhoto(input: {
  userId: string;
  settings: AiSettings | null | undefined;
  image?: { base64: string; mediaType: "image/jpeg" | "image/png" | "image/webp" } | null;
  note?: string | null;
  localTime: string;
  timezone: string;
  corrections: Correction[];
  /** Lines about the day (target, eaten so far) from dayContextLines. */
  day: string[];
  /** The person's clarification of an earlier estimate ("это гречка, без масла"). */
  clarification?: string | null;
  previous?: PreviousItem[];
}): Promise<{ analysis: FoodAnalysis; model: string; costUsd: number }> {
  const context = [
    `Местное время приёма пищи: ${input.localTime} (часовой пояс ${input.timezone}).`,
    ...input.day,
    input.note ? `Комментарий пользователя: ${input.note}` : null,
    input.previous?.length
      ? `Твоя прошлая оценка этого приёма пищи:\n${input.previous.map((i) => `- ${i.name}: ${Math.round(i.grams)} г, ${Math.round(i.kcal_per_100g)} ккал/100 г`).join("\n")}`
      : null,
    input.clarification ? `Пользователь уточняет: «${input.clarification}». Исправь оценку с учётом уточнения; что он не упомянул, оставь как было.` : null,
    input.corrections.length
      ? `История исправлений пользователя (оценка ИИ → как было на самом деле):\n${input.corrections
          .map((c) => `- ${c.name}: ${c.ai_grams ?? "?"} г → ${c.grams} г`)
          .join("\n")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const { data, model, costUsd } = await callStructured({
    userId: input.userId,
    task: "food",
    model: modelFor(input.settings, "food"),
    settings: input.settings,
    system: FOOD_SYSTEM,
    effort: "high",
    schema: FoodAnalysisSchema,
    maxTokens: 8000,
    content: input.image
      ? [
          { type: "image", source: { type: "base64", media_type: input.image.mediaType, data: input.image.base64 } },
          { type: "text", text: `${context}\n\nОцени еду на фото.` },
        ]
      : [{ type: "text", text: `${context}\n\nФото нет: оцени еду по описанию пользователя.` }],
  });
  return { analysis: sanitize(data), model, costUsd };
}

function clampNum(v: number, min: number, max: number) {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

/** Guards against impossible values before they reach the diary. */
function sanitize(a: FoodAnalysis): FoodAnalysis {
  return {
    ...a,
    overall_confidence: clampNum(a.overall_confidence, 0, 1),
    items: a.items
      .filter((i) => i.name.trim() && i.grams > 0)
      .map((i) => ({
        ...i,
        name: i.name.trim().slice(0, 120),
        grams: Math.round(clampNum(i.grams, 1, 3000)),
        kcal_per_100g: clampNum(i.kcal_per_100g, 0, 900),
        protein_per_100g: clampNum(i.protein_per_100g, 0, 100),
        fat_per_100g: clampNum(i.fat_per_100g, 0, 100),
        carbs_per_100g: clampNum(i.carbs_per_100g, 0, 100),
        fiber_per_100g: clampNum(i.fiber_per_100g, 0, 100),
        confidence: clampNum(i.confidence, 0, 1),
      })),
    comment: a.comment.trim().slice(0, 500),
    tip: a.tip.trim().slice(0, 400),
  };
}
