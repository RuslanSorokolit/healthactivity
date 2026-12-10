import "server-only";
import { z } from "zod";
import { callStructured } from "./client";
import { modelFor, type AiSettings } from "./models";
import { DAILY_SYSTEM } from "./prompts";

export const RecommendationSchema = z.object({
  day_type: z.enum(["hard", "moderate", "easy", "rest"]),
  headline: z.string(),
  summary: z.string(),
  /** Why today's workout differs from the plan; empty when it follows the plan (or there is none). */
  plan_note: z.string(),
  training: z.object({
    title: z.string(),
    kind: z.enum(["run", "ride", "walk", "swim", "strength", "hiit", "mobility", "rest", "other"]),
    duration_min: z.number().int(),
    intensity: z.string(),
    hr_low: z.number().int().nullable(),
    hr_high: z.number().int().nullable(),
    details: z.string(),
  }),
  nutrition: z.object({
    kcal_target: z.number().int(),
    protein_g: z.number().int(),
    advice: z.string(),
  }),
  sleep: z.object({
    bedtime: z.string(),
    advice: z.string(),
  }),
  focus: z.object({
    best_window: z.string(),
    advice: z.string(),
  }),
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      category: z.enum(["training", "nutrition", "sleep", "recovery", "focus"]),
      /** The planned workout (or its replacement): ticking it marks the plan session done. */
      plan: z.boolean(),
    }),
  ),
  warnings: z.array(z.string()),
});

export type Recommendation = z.infer<typeof RecommendationSchema>;

export async function generateDailyRecommendation(input: {
  userId: string;
  settings: AiSettings | null | undefined;
  snapshot: unknown;
}): Promise<{ content: Recommendation; model: string; costUsd: number }> {
  const { data, model, costUsd } = await callStructured({
    userId: input.userId,
    task: "daily",
    model: modelFor(input.settings, "daily"),
    settings: input.settings,
    system: DAILY_SYSTEM,
    effort: "high",
    schema: RecommendationSchema,
    content: [
      {
        type: "text",
        text: `Данные пользователя на сегодня (JSON):\n${JSON.stringify(input.snapshot)}\n\nСоставь рекомендацию на сегодня.`,
      },
    ],
  });
  return { content: data, model, costUsd };
}
