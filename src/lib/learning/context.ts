import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, weekdayIndex, weekdayShortRu } from "../utils/dates";
import { loadPlanWindow } from "../plan/load";
import { sessionForPrompt } from "../plan/rows";
import { adherence, calendarWeek, sessionOutcome, weekOf, type ActivityLite } from "../plan/sessions";
import { GOAL_LABELS } from "../plan/types";
import { effectiveNutrition } from "../plan/nutrition";
import { feedbackSummary, taskStats } from "./stats";
import type { Targets } from "./targets";
import type { DayRecord } from "../data/days";
import { bedtimeMinutes } from "./patterns";
import { learnedAboutPerson } from "./preferences";
import { cycleExtrasFor, loadCycle, storedProfileOf } from "../cycle/server";
import { cycleForPrompt } from "../cycle/rules";

/**
 * The "plan" and "learning" blocks of the morning snapshot: today's planned session and the
 * week around it, plus how the person has responded to past advice.
 */
export async function loadAdviceContext(db: SupabaseClient, userId: string, today: string, activities: ActivityLite[], days: DayRecord[] = []) {
  const since = addDays(today, -28);
  const [{ plan, sessions }, recsRes, fbRes, insRes, learnRes, alcoholRes, cycle] = await Promise.all([
    loadPlanWindow(db, userId, today),
    db.from("recommendations").select("date, content, task_state").eq("user_id", userId).eq("kind", "daily").gte("date", since).lt("date", today),
    db.from("advice_feedback").select("date, section, vote, reason, comment").eq("user_id", userId).gte("date", since),
    db.from("insights").select("title, body, kind").eq("user_id", userId).eq("status", "active").order("strength", { ascending: false }).limit(6),
    db.from("learning").select("targets, stats").eq("user_id", userId).maybeSingle(),
    db.from("alcohol_drinks").select("date, std_drinks").eq("user_id", userId).gte("date", addDays(today, -56)),
    loadCycle(db, userId, today).catch((err) => {
      console.error("[advice] cycle failed", err);
      return null;
    }),
  ]);

  const targets = (learnRes.data?.targets ?? {}) as Targets;
  const tasks = taskStats(recsRes.data ?? [], today);
  const feedback = feedbackSummary(fbRes.data ?? []);
  const learned = learnedAboutPerson({
    today,
    feedback: fbRes.data ?? [],
    tasks: tasks.days ? tasks : null,
    alcohol: (alcoholRes.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })),
    sleepDays: days.map((d) => ({ date: d.date, sleep_min: d.sleep?.total_min ?? null, bedtime_min: bedtimeMinutes(d.sleep?.bedtime_local) })),
  });

  const learning = {
    tasks: tasks.days ? tasks : null,
    feedback: feedback.up + feedback.down ? feedback : null,
    insights: (insRes.data ?? []).map((i) => i.body),
    preferences: learned.preferences.map((p) => p.rule),
    alcohol_evening_likely_tonight: learned.alcohol?.tonight_likely ? true : undefined,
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
  const cycleBase = cycle ? cycleForPrompt(cycle.today, cycle.days, cycle.settings, today) : null;
  const cycleBlock =
    cycle && cycleBase && cycle.today
      ? {
          ...cycleBase,
          ...cycleExtrasFor(cycle, today, {
            stored: storedProfileOf(learnRes.data?.stats),
            losingWeight: plan?.goal === "lose_weight",
            ahead: 7,
            mentionDoctor: weekdayIndex(today) === 0,
          }),
        }
      : cycleBase;
  return { plan: planBlock, learning, cycle: cycleBlock, hasPlanToday: Boolean(plan && byDateHas(sessions, today)) };
}

function byDateHas(sessions: Array<{ date: string; kind: string }>, date: string) {
  return sessions.some((s) => s.date === date && s.kind !== "rest");
}

/** What the app has learned about the person, for the «Итоги» page (same list the advice uses). */
export async function loadLearned(db: SupabaseClient, userId: string, today: string, days: DayRecord[]) {
  const since = addDays(today, -28);
  const [recsRes, fbRes, alcoholRes] = await Promise.all([
    db.from("recommendations").select("date, content, task_state").eq("user_id", userId).eq("kind", "daily").gte("date", since).lt("date", today),
    db.from("advice_feedback").select("date, section, vote, reason, comment").eq("user_id", userId).gte("date", since),
    db.from("alcohol_drinks").select("date, std_drinks").eq("user_id", userId).gte("date", addDays(today, -56)),
  ]);
  const tasks = taskStats(recsRes.data ?? [], today);
  const learned = learnedAboutPerson({
    today,
    feedback: fbRes.data ?? [],
    tasks: tasks.days ? tasks : null,
    alcohol: (alcoholRes.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })),
    sleepDays: days.map((d) => ({ date: d.date, sleep_min: d.sleep?.total_min ?? null, bedtime_min: bedtimeMinutes(d.sleep?.bedtime_local) })),
  });
  return { ...learned, feedback: feedbackSummary(fbRes.data ?? []), tasks };
}
