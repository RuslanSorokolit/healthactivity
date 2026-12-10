import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, weekdayShortRu } from "../utils/dates";
import { loadPlanWindow } from "../plan/load";
import { sessionForPrompt } from "../plan/rows";
import { adherence, calendarWeek, sessionOutcome, weekOf, type ActivityLite } from "../plan/sessions";
import { GOAL_LABELS } from "../plan/types";
import { effectiveNutrition } from "../plan/nutrition";
import { feedbackSummary, taskStats } from "./stats";
import type { Targets } from "./targets";

/**
 * The "plan" and "learning" blocks of the morning snapshot: today's planned session and the
 * week around it, plus how the person has responded to past advice.
 */
export async function loadAdviceContext(db: SupabaseClient, userId: string, today: string, activities: ActivityLite[]) {
  const since = addDays(today, -28);
  const [{ plan, sessions }, recsRes, fbRes, insRes, learnRes] = await Promise.all([
    loadPlanWindow(db, userId, today),
    db.from("recommendations").select("date, content, task_state").eq("user_id", userId).eq("kind", "daily").gte("date", since).lt("date", today),
    db.from("advice_feedback").select("date, section, vote, reason, comment").eq("user_id", userId).gte("date", since),
    db.from("insights").select("title, body, kind").eq("user_id", userId).eq("status", "active").order("strength", { ascending: false }).limit(6),
    db.from("learning").select("targets, stats").eq("user_id", userId).maybeSingle(),
  ]);

  const targets = (learnRes.data?.targets ?? {}) as Targets;
  const tasks = taskStats(recsRes.data ?? [], today);
  const feedback = feedbackSummary(fbRes.data ?? []);

  const learning = {
    tasks: tasks.days ? tasks : null,
    feedback: feedback.up + feedback.down ? feedback : null,
    insights: (insRes.data ?? []).map((i) => i.body),
    targets: {
      steps: targets.steps?.value ?? null,
      kcal: targets.kcal?.value ?? null,
      recent_changes: (targets.history ?? []).slice(-3).map((h) => `${h.date}: ${h.reason}`),
    },
  };

  let planBlock: Record<string, unknown> | null = null;
  if (plan) {
    const byDate = new Map(sessions.map((s) => [s.date, s]));
    const todayS = byDate.get(today);
    const week = weekOf(plan.starts_on, today);
    const thisWeek = calendarWeek(today).map((date) => {
      const s = byDate.get(date);
      if (!s) return { date, wd: weekdayShortRu(date), session: null };
      const o = sessionOutcome(s, activities, today);
      return { date, wd: weekdayShortRu(date), kind: s.kind, title: s.title, intensity: s.intensity, state: o.state };
    });
    const adh = adherence(sessions, activities, today, addDays(today, -14));
    planBlock = {
      goal: GOAL_LABELS[plan.goal].title,
      title: plan.content?.title ?? null,
      week,
      week_focus: plan.content?.weeks?.find((w) => w.week === ((week - 1) % 4) + 1)?.focus ?? null,
      today: todayS ? { ...sessionForPrompt(todayS), mark: todayS.mark, details: todayS.details.slice(0, 600) } : null,
      tomorrow: byDate.get(addDays(today, 1)) ? sessionForPrompt(byDate.get(addDays(today, 1))!) : null,
      this_week: thisWeek,
      adherence_14d: adh.planned ? { planned: adh.planned, done: adh.done, partial: adh.partial, missed: adh.missed } : null,
      nutrition_targets: effectiveNutrition(plan.targets.nutrition, targets.kcal?.value),
      limitations: plan.params.limitations || null,
    };
  }
  return { plan: planBlock, learning, hasPlanToday: Boolean(plan && byDateHas(sessions, today)) };
}

function byDateHas(sessions: Array<{ date: string; kind: string }>, date: string) {
  return sessions.some((s) => s.date === date && s.kind !== "rest");
}
