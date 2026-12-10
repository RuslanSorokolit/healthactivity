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
  comment: z.string(),
});

export type FoodAnalysis = z.infer<typeof FoodAnalysisSchema>;

export interface Correction {
  name: string;
  ai_grams: number | null;
  grams: number;
}

export async function analyzeFoodPhoto(input: {
  userId: string;
  settings: AiSettings | null | undefined;
  image?: { base64: string; mediaType: "image/jpeg" | "image/png" | "image/webp" } | null;
  note?: string | null;
  localTime: string;
  corrections: Correction[];
}): Promise<{ analysis: FoodAnalysis; model: string; costUsd: number }> {
  const context = [
    `Местное время приёма пищи: ${input.localTime}.`,
    input.note ? `Комментарий пользователя: ${input.note}` : null,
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
  };
}
