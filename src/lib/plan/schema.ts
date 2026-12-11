/** What Claude returns when it writes a plan or reviews a week (structured outputs). */
import { z } from "zod";
import { INTENSITIES, SESSION_KINDS } from "./types";

export const ExerciseSchema = z.object({
  name: z.string(),
  sets: z.number().int().nullable(),
  reps: z.string(),
  rest_s: z.number().int().nullable(),
  note: z.string(),
});

export const SessionSchema = z.object({
  day: z.number().int(),
  kind: z.enum(SESSION_KINDS),
  title: z.string(),
  duration_min: z.number().int(),
  intensity: z.enum(INTENSITIES),
  hr_low: z.number().int().nullable(),
  hr_high: z.number().int().nullable(),
  details: z.string(),
  exercises: z.array(ExerciseSchema),
});
export type SessionOut = z.infer<typeof SessionSchema>;

/**
 * A plan is written by two parallel calls so each stays well inside the time limit:
 * strategy + nutrition, and the 28 days of training.
 */
export const PlanOverviewSchema = z.object({
  title: z.string(),
  summary: z.string(),
  principles: z.array(z.string()),
  steps_target: z.number().int(),
  nutrition: z.object({
    summary: z.string(),
    meals: z.array(
      z.object({
        name: z.string(),
        time: z.string(),
        kcal: z.number().int(),
        protein_g: z.number().int(),
        ideas: z.string(),
      }),
    ),
    sample_days: z.array(
      z.object({
        title: z.string(),
        items: z.array(z.object({ meal: z.string(), text: z.string(), kcal: z.number().int(), protein_g: z.number().int() })),
      }),
    ),
    rules: z.array(z.string()),
    swaps: z.array(z.object({ from: z.string(), to: z.string() })),
  }),
  safety: z.array(z.string()),
});

export const PlanTrainingSchema = z.object({
  weeks: z.array(z.object({ week: z.number().int(), focus: z.string() })),
  sessions: z.array(SessionSchema),
});

export const PlanSchema = PlanOverviewSchema.extend(PlanTrainingSchema.shape);
export type PlanContent = z.infer<typeof PlanSchema>;

export const WeeklyReviewSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  wins: z.array(z.string()),
  focus: z.array(z.string()),
  changes: z.array(z.string()),
  sessions: z.array(SessionSchema),
});
export type WeeklyReview = z.infer<typeof WeeklyReviewSchema>;

/** The weekly review for people without a plan (nothing to reschedule). */
export const WeeklyDigestSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  wins: z.array(z.string()),
  /** What the numbers of the week show about this person (with the numbers). */
  observations: z.array(z.string()),
  focus: z.array(z.string()),
});
