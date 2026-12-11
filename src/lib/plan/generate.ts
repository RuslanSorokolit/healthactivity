import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callStructured, describeAiError } from "../ai/client";
import { modelFor } from "../ai/models";
import { PLAN_SYSTEM } from "../ai/prompts";
import { dailyWeights, loadActivities, loadDays, loadWeights } from "../data/days";
import { getProfile, writeRecommendation, type Profile } from "../sync/run";
import { refreshGame } from "../game/refresh";
import { addDays, localDate, weekdayShortRu } from "../utils/dates";
import { clamp, mean, round } from "../utils/num";
import { computeTargets, trackerTdee } from "./nutrition";
import { healthOf, profileGoals, type ActivityLevel } from "../profile/about";
import { cycleExtrasFor, loadCycle, storedProfileOf } from "../cycle/server";
import { PHASES } from "../cycle/rules";
import { daySlots, sessionRows } from "./rows";
import { PlanOverviewSchema, PlanTrainingSchema, type PlanContent } from "./schema";
import {
  COOKING_LABELS,
  CUISINE_LABELS,
  DIET_LABELS,
  GOAL_LABELS,
  LEVEL_LABELS,
  LIKE_LABELS,
  PLACE_LABELS,
  WEEKDAYS_RU,
  type PlanParams,
} from "./types";

export const PLAN_DAYS = 28;

/** Conditions, medications and allergies from the profile (injuries and food rules come in the form). */
function healthPlanInput(raw: unknown) {
  const h = healthOf(raw);
  if (!h.conditions && !h.medications && !h.allergies) return null;
  return { conditions: h.conditions || null, regular_medications: h.medications || null, food_allergies: h.allergies || null };
}
/** A plan still "generating" after this long was cut off (the function timed out). */
export const GENERATING_STALE_MS = 6 * 60_000;

/** Numbers the plan is built on: calories and macros, from tracker data when there is enough. */
export async function planTargets(db: SupabaseClient, userId: string, params: PlanParams, today: string, activityLevel?: ActivityLevel | null) {
  const days = await loadDays(db, userId, addDays(today, -28), addDays(today, -1));
  const steps = days.map((d) => d.steps).filter((v): v is number => v != null && v > 300);
  const rate =
    params.goal === "lose_weight" && params.target_weight_kg && params.target_date && params.target_date > today
      ? (params.target_weight_kg - params.weight_kg) / Math.max(1, (Date.parse(params.target_date) - Date.parse(today)) / (7 * 86_400_000))
      : null;
  const nutrition = computeTargets({
    sex: params.sex,
    age: Number(today.slice(0, 4)) - params.birth_year,
    height_cm: params.height_cm,
    weight_kg: params.weight_kg,
    goal: params.goal,
    target_weight_kg: params.target_weight_kg,
    rate_kg_week: rate,
    tracker_tdee: trackerTdee(days.map((d) => d.total_kcal)),
    avg_steps: steps.length >= 5 ? mean(steps) : null,
    activity_level: activityLevel ?? null,
    sessions_per_week: params.days_per_week,
    session_min: params.session_min,
  });
  return { nutrition, avgSteps: steps.length >= 5 ? Math.round(mean(steps)!) : null, trackerDays: days.length };
}

/**
 * Writes the plan with Claude for a row in status "generating", then makes it the active
 * plan (archiving the previous one) and rewrites today's advice around it.
 */
export async function buildPlan(db: SupabaseClient, userId: string, planId: string): Promise<void> {
  const fail = async (message: string) => {
    await db.from("plans").update({ status: "failed", error: message.slice(0, 500) }).eq("id", planId);
  };
  try {
    const profile = await getProfile(db, userId);
    const { data: row } = await db.from("plans").select("params, targets, starts_on, goal").eq("id", planId).single();
    if (!profile || !row) return;
    const params = row.params as PlanParams;
    const today = localDate(profile.timezone);
    const startsOn = row.starts_on as string;

    const [days, activities, weightsRaw, cycle, learnRes] = await Promise.all([
      loadDays(db, userId, addDays(today, -28), today),
      loadActivities(db, userId, addDays(today, -60), today),
      loadWeights(db, userId, addDays(today, -60), today),
      loadCycle(db, userId, today, { sex: profile.sex ?? params.sex }).catch(() => null),
      db.from("learning").select("stats").eq("user_id", userId).maybeSingle(),
    ]);
    const age = Number(today.slice(0, 4)) - params.birth_year;
    const complete = days.filter((d) => d.date < today);
    const avg = (vals: Array<number | null | undefined>) => {
      const v = vals.filter((x): x is number => x != null);
      return v.length ? round(mean(v)!, 0) : null;
    };
    const maxObserved = activities.reduce((m, a) => Math.max(m, a.max_hr ?? 0), 0);
    const targets = row.targets as { nutrition: ReturnType<typeof computeTargets> };
    const slots = daySlots(startsOn, PLAN_DAYS);
    const weights = dailyWeights(weightsRaw);

    const input = {
      today,
      weekday: weekdayShortRu(today),
      timezone: profile.timezone,
      goal: {
        kind: GOAL_LABELS[params.goal].title,
        target_weight_kg: params.target_weight_kg,
        target_date: params.target_date,
        planned_rate_kg_week: targets.nutrition.rate_kg_week,
      },
      profile: {
        sex: params.sex === "male" ? "мужской" : "женский",
        age,
        height_cm: params.height_cm,
        weight_kg: params.weight_kg,
        bmi: round(params.weight_kg / (params.height_cm / 100) ** 2, 1),
        weight_trend: weights.length >= 2 ? { first: weights[0], last: weights.at(-1) } : null,
      },
      tracker: {
        days_with_data: complete.length,
        avg_steps: avg(complete.map((d) => d.steps)),
        resting_hr: avg(complete.map((d) => d.resting_hr)),
        hrv_ms: avg(complete.map((d) => d.hrv_ms)),
        sleep_min: avg(complete.map((d) => d.sleep?.total_min)),
        hr_max_observed: maxObserved > 100 ? maxObserved : null,
        hr_max_formula: Math.round(208 - 0.7 * age),
        workouts_last_60d: activities.slice(-20).map((a) => ({
          date: a.local_date,
          type: a.type,
          name: a.name,
          duration_min: Math.round((a.duration_s ?? 0) / 60),
          avg_hr: a.avg_hr,
        })),
        note: complete.length < 7 ? "Часы носятся недавно: данных мало, опирайся на анкету." : null,
      },
      conditions: {
        days_per_week: params.days_per_week,
        session_min: params.session_min,
        places: params.places.map((p) => PLACE_LABELS[p]),
        level: LEVEL_LABELS[params.level],
        likes: params.likes.map((l) => LIKE_LABELS[l]),
        preferred_days: params.preferred_days.map((d) => WEEKDAYS_RU[d]),
        limitations: params.limitations || "нет",
      },
      other_goals: profileGoals(profile).filter((g) => g !== params.goal).map((g) => GOAL_LABELS[g].title),
      health: healthPlanInput(profile.health),
      food: {
        meals_per_day: params.meals_per_day,
        restrictions: params.diets.map((d) => DIET_LABELS[d]),
        cuisine: CUISINE_LABELS[params.cuisine],
        cooking: COOKING_LABELS[params.cooking],
        notes: params.food_notes || null,
      },
      nutrition_targets: {
        kcal: targets.nutrition.kcal,
        protein_g: targets.nutrition.protein_g,
        fat_g: targets.nutrition.fat_g,
        carbs_g: targets.nutrition.carbs_g,
        fiber_g: targets.nutrition.fiber_g,
        energy_use_kcal: targets.nutrition.tdee,
        delta_kcal: targets.nutrition.delta_kcal,
      },
      days: slots,
      // Women's accounts (strictly private): the cycle over the plan's 4 weeks.
      cycle: cycle?.today
        ? {
            phase_today: PHASES[cycle.today.phase].label,
            cycle_len: cycle.today.cycle_len,
            confidence: cycle.today.confidence,
            hormonal_contraception: cycle.settings.hormonal,
            ...cycleExtrasFor(cycle, today, { stored: storedProfileOf(learnRes.data?.stats), losingWeight: params.goal === "lose_weight", ahead: PLAN_DAYS + 1, mentionDoctor: true }),
          }
        : null,
    };

    // Two parallel calls (strategy + nutrition, and training) instead of one long one:
    // together they finish in about half the time, well inside the function limit.
    const dataText = `Данные для плана (JSON):\n${JSON.stringify(input)}`;
    const common = {
      userId,
      task: "plan" as const,
      model: modelFor(profile.ai_settings, "plan"),
      settings: profile.ai_settings,
      system: PLAN_SYSTEM,
    };
    const [overview, training] = await Promise.all([
      callStructured({
        ...common,
        effort: "high",
        maxTokens: 16000,
        schema: PlanOverviewSchema,
        content: [{ type: "text", text: `${dataText}\n\nНапиши часть плана «стратегия и питание»: title, summary, principles, steps_target, nutrition, safety.` }],
      }),
      callStructured({
        ...common,
        effort: "medium",
        maxTokens: 20000,
        schema: PlanTrainingSchema,
        content: [{ type: "text", text: `${dataText}\n\nНапиши часть плана «тренировки»: weeks (4 недели) и sessions — ровно по одной на каждый из ${PLAN_DAYS} дней.` }],
      }),
    ]);
    const data: PlanContent = { ...overview.data, ...training.data };
    const model = training.model;

    const rows = sessionRows(slots, data.sessions, { planId, userId, startsOn });
    if (rows.filter((r) => r.kind !== "rest").length === 0) throw new Error("Claude не поставил ни одной тренировки. Попробуйте ещё раз.");
    const { error: sErr } = await db.from("plan_sessions").upsert(rows, { onConflict: "plan_id,date" });
    if (sErr) throw new Error(`plan_sessions: ${sErr.message}`);

    const stepsTarget = clamp(Math.round(data.steps_target / 500) * 500, 5000, 20000);
    await db.from("plans").update({ status: "archived" }).eq("user_id", userId).eq("status", "active");
    const { error: pErr } = await db
      .from("plans")
      .update({ status: "active", content: data, model, error: null, targets: { ...targets, steps_target: stepsTarget } })
      .eq("id", planId);
    if (pErr) throw new Error(`plans: ${pErr.message}`);

    // Today's advice should follow the new plan straight away.
    // Not when tasks are already ticked: rewriting would drop them.
    const { data: rec } = await db.from("recommendations").select("task_state").eq("user_id", userId).eq("date", today).eq("kind", "daily").maybeSingle();
    const ticked = Object.values((rec?.task_state ?? {}) as Record<string, boolean>).some(Boolean);
    if (rec && !ticked) {
      try {
        await writeRecommendation(db, profile as Profile, today);
        await refreshGame(userId, today);
      } catch (err) {
        console.error("[plan] advice rewrite failed", err);
      }
    }
  } catch (err) {
    console.error("[plan] build failed", err);
    await fail(describeAiError(err));
  }
}
