import "server-only";
import { bodyAgeForPrompt, readBodyAgeCache } from "../body-age/cache";
import { compositionForPrompt, loadComposition } from "../body/composition";
import { loadWaist, waistForPrompt } from "../body/waist";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callStructured, describeAiError, hasAiKey } from "../ai/client";
import { WEEKLY_DIGEST_SYSTEM, WEEKLY_SYSTEM } from "../ai/prompts";
import { dailyWeights, loadActivities, loadDays, loadWeights } from "../data/days";
import { loadActivePlan, loadSessions } from "../plan/load";
import { KCAL_FLOOR } from "../plan/nutrition";
import { daySlots, repeatWeek, sessionForPrompt, sessionRows } from "../plan/rows";
import { WeeklyDigestSchema, WeeklyReviewSchema } from "../plan/schema";
import { adherence, sessionOutcome } from "../plan/sessions";
import { GOAL_LABELS } from "../plan/types";
import type { Profile } from "../sync/run";
import { addDays, dateRange, daysBetween, weekStart, weekdayShortRu } from "../utils/dates";
import { mean, round } from "../utils/num";
import { bestFocusHours, hoursLabel } from "../brain/focus";
import { buildLearnDays, findPatterns, learnDataDays, minutesToClock, type LearnDay } from "./patterns";
import { learnedAboutPerson } from "./preferences";
import { cycleWeekNote, weekNumbers, type WeekNumbers } from "./week-numbers";
import { computeCycleProfile, cycleExtrasFor, loadCycle } from "../cycle/server";
import { waterRetentionLikely } from "../cycle/rules";
import { sendPush } from "../push/server";
import { workPatterns } from "../work/drivers";
import { phaseOfState } from "../work/server";
import { weeklyMessage } from "../push/texts";
import { feedbackSummary, taskStats } from "./stats";
import { adaptStepGoal, adaptiveTdee, nudgeKcalByTrend, weightTrendKgWeek, type TargetChange, type Targets } from "./targets";

const WINDOW_DAYS = 63;

/**
 * Once a week (the first sync from Monday on): personal patterns, adapted targets, plan
 * adherence and — with an active plan — Claude's review that adjusts the coming days.
 * Returns a short status for the sync log. Never throws.
 */
export interface WeeklyOpts {
  allowAi: boolean;
  /** Scheduled runs tell the phone that the weekly review is ready. */
  notify?: boolean;
}

export async function maybeRunWeekly(db: SupabaseClient, profile: Profile, today: string, opts: WeeklyOpts): Promise<string> {
  try {
    const week = weekStart(today);
    const { data: row } = await db.from("learning").select("week_of, targets").eq("user_id", profile.id).maybeSingle();
    if (row?.week_of === week) return "done_this_week";
    return await runWeekly(db, profile, today, (row?.targets ?? {}) as Targets, opts);
  } catch (err) {
    console.error("[learning] weekly failed", err);
    return `error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export async function runWeekly(db: SupabaseClient, profile: Profile, today: string, prev: Targets, opts: WeeklyOpts): Promise<string> {
  const userId = profile.id;
  const week = weekStart(today);
  const from = addDays(today, -WINDOW_DAYS);
  const yesterday = addDays(today, -1);

  const [days, activities, weightsRaw, checkinsRes, mealsRes, scoresRes, recsRes, fbRes, plan, insightsRes, testsRes, focusRes, alcoholRes, waterRes] = await Promise.all([
    loadDays(db, userId, from, today),
    loadActivities(db, userId, from, today),
    loadWeights(db, userId, addDays(today, -90), today),
    db.from("checkins").select("date, energy, mood, focus, habits, drive, productivity, goal, goal_status").eq("user_id", userId).gte("date", from),
    db.from("meals").select("local_date, eaten_at, status, kcal").eq("user_id", userId).gte("local_date", from),
    db.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", from),
    db.from("recommendations").select("date, content, task_state").eq("user_id", userId).eq("kind", "daily").gte("date", addDays(today, -28)),
    db.from("advice_feedback").select("date, section, vote, reason, comment").eq("user_id", userId).gte("date", addDays(today, -28)),
    loadActivePlan(db, userId),
    db.from("insights").select("key, status").eq("user_id", userId),
    db.from("brain_tests").select("date, taken_at, device, median_ms").eq("user_id", userId).gte("date", from),
    db.from("focus_sessions").select("date, status, actual_min, rating, local_hour").eq("user_id", userId).gte("date", from),
    db.from("alcohol_drinks").select("date, std_drinks, kcal").eq("user_id", userId).gte("date", from),
    db.from("water_log").select("date, volume_ml").eq("user_id", userId).gte("date", from).lt("date", today),
  ]);
  const weekGoalsRes = await db.from("week_goals").select("week_of, text, status").eq("user_id", userId).in("week_of", [addDays(week, -7), week]);
  const lastWeekGoal = (weekGoalsRes.data ?? []).find((g) => g.week_of === addDays(week, -7));
  const thisWeekGoal = (weekGoalsRes.data ?? []).find((g) => g.week_of === week);
  const cycle = await loadCycle(db, userId, today).catch(() => null);
  // Women's accounts: her own pattern by phase (pulse, HRV, sleep, energy, symptoms) for
  // readiness and advice, and what the coming days of the cycle look like.
  const cycleProfile = cycle
    ? await computeCycleProfile(db, userId, today, cycle).catch((err) => {
        console.error("[learning] cycle profile failed", err);
        return null;
      })
    : null;
  const cycleBlock = cycle?.today
    ? { now: cycleWeekNote(cycle.today), hormonal_contraception: cycle.settings.hormonal, ...cycleExtrasFor(cycle, today, { stored: cycleProfile, losingWeight: plan?.goal === "lose_weight", ahead: 8, mentionDoctor: true }) }
    : null;
  const tests = testsRes.data ?? [];
  const focus = (focusRes.data ?? []).map((f) => ({ ...f, local_hour: Number(f.local_hour) }));
  const weights = dailyWeights(weightsRaw);
  const meals = mealsRes.data ?? [];
  const water = (waterRes.data ?? []).map((w) => ({ date: w.date as string, volume_ml: Number(w.volume_ml) }));

  // 1. Days to learn from (today is incomplete, so it is left out).
  const learnDays = buildLearnDays({
    dates: dateRange(from, yesterday),
    timezone: profile.timezone,
    days,
    activities,
    checkins: checkinsRes.data ?? [],
    meals,
    scores: scoresRes.data ?? [],
    brainTests: tests,
    focusSessions: focus,
    alcohol: (alcoholRes.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })),
    water,
  });

  // 2. Targets.
  const targets: Targets = { ...prev, history: [...(prev.history ?? [])] };
  const changes: TargetChange[] = [];
  const goals = days.filter((d) => d.date < today && d.step_goal != null).map((d) => d.step_goal!);
  const step = adaptStepGoal({
    current: prev.steps?.value ?? null,
    trackerGoal: goals.length ? goals.sort((a, b) => a - b)[Math.floor(goals.length / 2)] : null,
    planTarget: plan?.targets.steps_target ?? null,
    days,
    today,
  });
  if (step.changed || !prev.steps) {
    targets.steps = { value: step.value, since: today, reason: step.reason };
    changes.push({ date: today, key: "steps", from: prev.steps?.value ?? null, to: step.value, reason: step.reason });
  } else {
    targets.steps = { ...prev.steps, note: step.reason };
  }

  const nutrition = plan?.targets.nutrition;
  if (nutrition) {
    const current = prev.kcal?.value ?? nutrition.kcal;
    const floor = Math.max(KCAL_FLOOR[plan.params.sex], Math.round(nutrition.bmr * 0.9));
    const intakeBy = new Map<string, { date: string; kcal: number; meals: number }>();
    for (const m of meals) {
      if (m.status !== "ready") continue;
      const d = intakeBy.get(m.local_date) ?? { date: m.local_date, kcal: 0, meals: 0 };
      d.kcal += Number(m.kcal);
      d.meals += 1;
      intakeBy.set(m.local_date, d);
    }
    // Drinks count as eaten energy on days with food logged.
    for (const a of alcoholRes.data ?? []) {
      const d = intakeBy.get(a.date as string);
      if (d) d.kcal += Number(a.kcal ?? 0);
    }
    const adaptive = adaptiveTdee({ intake: [...intakeBy.values()], weights, today, prior: prev.kcal?.tdee ?? nutrition.tdee });
    let next: { kcal: number; reason: string; tdee?: number; method?: string } | null = null;
    if (adaptive) {
      const kcal = Math.max(floor, Math.round((adaptive.tdee + nutrition.delta_kcal) / 10) * 10);
      if (Math.abs(kcal - current) >= 50) {
        next = {
          kcal,
          tdee: adaptive.tdee,
          method: "adaptive",
          reason: `Расход энергии уточнён по дневнику питания и весу за 3 недели: около ${adaptive.tdee} ккал в день. Цель по калориям ${kcal}.`,
        };
      }
    } else if (plan.goal === "lose_weight" && daysBetween(plan.starts_on, today) >= 14 && !waterRetentionLikely(cycle?.today ?? null)) {
      // (Before and early in a period the scale shows water, not fat: no trend-based change then.)
      const trend = weightTrendKgWeek(weights.filter((w) => w.date >= addDays(today, -21)));
      const nudge = nudgeKcalByTrend({ kcal: current, floor, rateTarget: nutrition.rate_kg_week ?? 0, trend, weightKg: plan.params.weight_kg });
      if (nudge) next = { kcal: nudge.kcal, reason: nudge.reason, method: "trend" };
    }
    if (next) {
      targets.kcal = { value: next.kcal, since: today, reason: next.reason, tdee: next.tdee ?? prev.kcal?.tdee, method: next.method };
      changes.push({ date: today, key: "kcal", from: current, to: next.kcal, reason: next.reason });
    }
  }
  targets.history = [...(targets.history ?? []), ...changes].slice(-30);

  // 3. Personal patterns.
  const found = findPatterns(learnDays, targets.steps?.value ?? 8000);
  // Energy and work: what drives productivity, drive and "main task done" (from the check-in).
  found.push(...workPatterns(learnDays, { phaseOf: phaseOfState(cycle, today) }));
  found.sort((a, b) => b.strength - a.strength);
  const best = bestFocusHours(focus.filter((f) => f.date >= addDays(today, -42)));
  if (best) {
    found.push({
      key: "focus_hours",
      title: `Ваши лучшие часы для фокуса: ${hoursLabel(best)}`,
      body: `Сессии фокуса с ${hoursLabel(best)} вы оцениваете в среднем на ${String(best.rating).replace(".", ",")} из 5, а в целом — на ${String(best.overall).replace(".", ",")}. Ставьте самую сложную работу на это время.`,
      strength: round(best.rating - best.overall + 0.5, 2),
      data: { ...best },
    });
    found.sort((a, b) => b.strength - a.strength);
  }
  const lastWeekDates = new Set(dateRange(addDays(week, -7), addDays(week, -1)));
  const brain = {
    focus_min_last_week: focus.filter((f) => f.status === "done" && lastWeekDates.has(f.date)).reduce((s, f) => s + (f.actual_min ?? 0), 0),
    focus_avg_rating: (() => {
      const r = focus.filter((f) => f.status === "done" && f.rating != null && lastWeekDates.has(f.date)).map((f) => f.rating!);
      return r.length ? round(mean(r)!, 1) : null;
    })(),
    reaction_tests_last_week: tests.filter((t) => lastWeekDates.has(t.date)).length,
    reaction_median_ms_last_week: (() => {
      const r = tests.filter((t) => lastWeekDates.has(t.date)).map((t) => t.median_ms);
      return r.length ? Math.round(mean(r)!) : null;
    })(),
    best_focus_hours: best ? hoursLabel(best) : null,
  };
  const known = new Map((insightsRes.data ?? []).map((i) => [i.key as string, i.status as string]));
  if (found.length) {
    const { error } = await db.from("insights").upsert(
      found.slice(0, 10).map((f) => ({
        user_id: userId,
        key: f.key,
        kind: "pattern",
        title: f.title,
        body: f.body,
        data: f.data,
        strength: Math.min(99, f.strength),
        status: known.get(f.key) === "hidden" ? "hidden" : "active",
        last_seen: today,
      })),
      { onConflict: "user_id,key" },
    );
    if (error) console.error("[learning] insights upsert", error.message);
  }
  const gone = [...known.entries()].filter(([k, s]) => s === "active" && !found.some((f) => f.key === k)).map(([k]) => k);
  if (gone.length) await db.from("insights").update({ status: "stale" }).eq("user_id", userId).in("key", gone);

  // What the app has understood about the person, and last week's numbers for the review card.
  const learned = learnedAboutPerson({
    today,
    feedback: fbRes.data ?? [],
    tasks: (() => {
      const t = taskStats(recsRes.data ?? [], today);
      return t.days ? t : null;
    })(),
    alcohol: (alcoholRes.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })),
    sleepDays: learnDays.map((d) => ({ date: d.date, sleep_min: d.sleep_min, bedtime_min: d.bedtime_min })),
  });
  const numbers = weekNumbers(
    learnDays,
    week,
    (alcoholRes.data ?? []).length > 0 ? (alcoholRes.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })) : null,
    meals,
    water,
    lastWeekGoal ? { text: lastWeekGoal.text as string, status: (lastWeekGoal.status as string | null) ?? null } : null,
  );
  const { data: learningRow } = await db.from("learning").select("stats").eq("user_id", userId).maybeSingle();
  const bodyAgeBlock = bodyAgeForPrompt(readBodyAgeCache(learningRow?.stats));
  // Smart-scale analysis: fat vs muscle over 30 days (null without a scale).
  const passportAge = profile.birth_year ? Number(today.slice(0, 4)) - profile.birth_year : null;
  const compositionBlock = await loadComposition(db, userId, addDays(today, -90), today)
    .then((points) => compositionForPrompt(points, today, profile.sex, passportAge, profile.height_cm))
    .catch(() => null);
  const waistBlock = await loadWaist(db, userId, addDays(today, -90), today)
    .then((points) => waistForPrompt(points, today, profile.sex, profile.height_cm))
    .catch(() => null);
  const extras = { numbers, learned: learned.preferences.map((p) => p.text), body_age: bodyAgeBlock, body_composition: compositionBlock, waist: waistBlock };
  const workBlock = numbers.work || thisWeekGoal ? { last_week: numbers.work ?? null, new_week_goal: (thisWeekGoal?.text as string | undefined) ?? null } : null;

  // 4. Plan: adherence and the review of the coming days.
  let review = "no_plan";
  let adherenceLastWeek = null;
  if (plan) {
    const sessions = await loadSessions(db, plan.id, addDays(week, -14), addDays(week, 6));
    adherenceLastWeek = adherence(sessions, activities, today, addDays(week, -7), addDays(week, -1));
    const remaining = dateRange(today, addDays(week, 6));
    const planAge = daysBetween(plan.starts_on, today);
    if (opts.allowAi && hasAiKey() && planAge >= 4) {
      try {
        review = await reviewWeek(db, profile, {
          plan,
          sessions,
          activities,
          today,
          week,
          remaining,
          days,
          weights,
          learnStats: { tasks: taskStats(recsRes.data ?? [], today), feedback: feedbackSummary(fbRes.data ?? []) },
          insights: found.slice(0, 6).map((f) => f.body),
          changes,
          brain,
          extras,
          cycle: cycleBlock,
          work: workBlock,
        });
      } catch (err) {
        review = `error: ${describeAiError(err)}`;
      }
    }
    // Any coming day still without a session repeats the same weekday of the last week.
    const have = new Set((await loadSessions(db, plan.id, today, addDays(week, 6))).map((s) => s.date));
    const missing = remaining.filter((d) => !have.has(d));
    if (missing.length) {
      const rows = repeatWeek(sessions, missing, { planId: plan.id, userId, startsOn: plan.starts_on });
      await db.from("plan_sessions").upsert(rows, { onConflict: "plan_id,date" });
    }
  } else if (opts.allowAi && hasAiKey() && numbers.days_with_data >= 3) {
    // Without a plan: a clear review of the week anyway.
    try {
      review = await digestWeek(db, profile, {
        today,
        week,
        learnDays,
        numbers,
        learned: learned.preferences.map((p) => p.text),
        insights: found.slice(0, 6).map((f) => f.body),
        feedback: feedbackSummary(fbRes.data ?? []).recent,
        tasks: taskStats(recsRes.data ?? [], today),
        changes,
        brain,
        cycle: cycleBlock,
        bodyAge: bodyAgeBlock,
        bodyComposition: compositionBlock,
        waist: waistBlock,
        work: workBlock,
        weightTrend: weightTrendKgWeek(weights.filter((w) => w.date >= addDays(today, -28))),
      });
    } catch (err) {
      review = `error: ${describeAiError(err)}`;
    }
  }
  if (review === "created" && opts.notify) {
    await sendPush(db, userId, weeklyMessage()).catch(() => undefined);
  }

  // 5. Save.
  const tasks = taskStats(recsRes.data ?? [], today);
  const fb = feedbackSummary(fbRes.data ?? []);
  const weightTrend = weightTrendKgWeek(weights.filter((w) => w.date >= addDays(today, -28)));
  const stats = {
    computed_on: today,
    data_days: learnDataDays(learnDays),
    tasks: { days: tasks.days, rate: tasks.rate, by_category: tasks.by_category },
    feedback: { up: fb.up, down: fb.down, by_section: fb.by_section },
    adherence_last_week: adherenceLastWeek,
    weight_trend_kg_week: weightTrend,
    avg_steps_7d: (() => {
      const v = days.filter((d) => d.date >= addDays(today, -7) && d.date < today && d.steps != null).map((d) => d.steps!);
      return v.length ? Math.round(mean(v)!) : null;
    })(),
    patterns: found.length,
    brain,
    review,
    // Private: her numbers by cycle phase (only for cycle tracking, never shown to others).
    ...(cycleProfile ? { cycle: cycleProfile } : {}),
  };
  // The body-age cache lives in the same column and is refreshed separately: keep it.
  const bodyAge = readBodyAgeCache(learningRow?.stats);
  if (bodyAge) Object.assign(stats, { body_age: bodyAge });
  const { error } = await db.from("learning").upsert({ user_id: userId, week_of: week, stats, targets }, { onConflict: "user_id" });
  if (error) throw new Error(`learning: ${error.message}`);
  return `ok (patterns ${found.length}, changes ${changes.length}, review ${review})`;
}

async function reviewWeek(
  db: SupabaseClient,
  profile: Profile,
  ctx: {
    plan: NonNullable<Awaited<ReturnType<typeof loadActivePlan>>>;
    sessions: Awaited<ReturnType<typeof loadSessions>>;
    activities: Awaited<ReturnType<typeof loadActivities>>;
    today: string;
    week: string;
    remaining: string[];
    days: Awaited<ReturnType<typeof loadDays>>;
    weights: Array<{ date: string; weight_kg: number }>;
    learnStats: { tasks: ReturnType<typeof taskStats>; feedback: ReturnType<typeof feedbackSummary> };
    insights: string[];
    changes: TargetChange[];
    brain: Record<string, unknown>;
    extras: {
      numbers: WeekNumbers;
      learned: string[];
      body_age: ReturnType<typeof bodyAgeForPrompt>;
      body_composition: ReturnType<typeof compositionForPrompt>;
      waist: ReturnType<typeof waistForPrompt>;
    };
    cycle: Record<string, unknown> | null;
    work: Record<string, unknown> | null;
  },
): Promise<string> {
  const { plan, sessions, activities, today, week, remaining } = ctx;
  const lastWeek = dateRange(addDays(week, -7), addDays(week, -1));
  const byDate = new Map(sessions.map((s) => [s.date, s]));
  const pastWeek = lastWeek.map((date) => {
    const s = byDate.get(date);
    const acts = activities.filter((a) => a.local_date === date && (a.duration_s ?? 0) >= 600);
    const d = ctx.days.find((x) => x.date === date);
    return {
      date,
      wd: weekdayShortRu(date),
      planned: s ? `${s.title} (${s.kind}, ${s.duration_min} мин, ${s.intensity})` : null,
      result: s ? sessionOutcome(s, activities, today).state : null,
      recorded: acts.map((a) => `${a.type} ${Math.round((a.duration_s ?? 0) / 60)} мин${a.avg_hr ? `, пульс ${a.avg_hr}` : ""}`),
      steps: d?.steps ?? null,
      sleep_min: d?.sleep?.total_min ?? null,
      hrv: d?.hrv_ms != null ? round(d.hrv_ms, 0) : null,
      resting_hr: d?.resting_hr ?? null,
    };
  });
  const slots = daySlots(today, remaining.length);
  const upcoming = slots.map((slot) => {
    const s = byDate.get(slot.date);
    return { day: slot.day, date: slot.date, weekday: slot.weekday, planned: s ? sessionForPrompt(s) : null };
  });
  const w = ctx.weights;
  const input = {
    today,
    goal: GOAL_LABELS[plan.goal].title,
    plan: {
      title: plan.content?.title,
      summary: plan.content?.summary,
      started: plan.starts_on,
      week_now: Math.floor(daysBetween(plan.starts_on, today) / 7) + 1,
      weeks_focus: plan.content?.weeks,
      days_per_week: plan.params.days_per_week,
      session_min: plan.params.session_min,
      limitations: plan.params.limitations || null,
      nutrition: plan.targets.nutrition ? { kcal: plan.targets.nutrition.kcal, protein_g: plan.targets.nutrition.protein_g } : null,
    },
    past_week: pastWeek,
    adherence_last_week: adherence(sessions, activities, today, lastWeek[0], lastWeek[6]),
    weight: w.length ? { latest: w.at(-1), trend_kg_week_28d: weightTrendKgWeek(w.filter((p) => p.date >= addDays(today, -28))), start: plan.params.weight_kg, target: plan.params.target_weight_kg } : null,
    learning: {
      tasks: ctx.learnStats.tasks.days ? { rate: ctx.learnStats.tasks.rate, by_category: ctx.learnStats.tasks.by_category, skipped: ctx.learnStats.tasks.skipped_examples } : null,
      feedback: ctx.learnStats.feedback.recent,
      insights: ctx.insights,
      target_changes: ctx.changes.map((c) => c.reason),
      app_understood: ctx.extras.learned,
    },
    numbers_vs_previous_week: ctx.extras.numbers,
    brain: ctx.brain,
    cycle: ctx.cycle,
    body_age: ctx.extras.body_age,
    body_composition: ctx.extras.body_composition,
    waist: ctx.extras.waist,
    work: ctx.work,
    days_to_plan: upcoming,
  };

  const { data, model } = await callStructured({
    userId: profile.id,
    task: "weekly",
    settings: profile.ai_settings,
    system: WEEKLY_SYSTEM,
    effort: "medium",
    maxTokens: 16000,
    schema: WeeklyReviewSchema,
    content: [{ type: "text", text: `Данные за неделю (JSON):\n${JSON.stringify(input)}\n\nПодведи итоги и скорректируй предстоящие дни.` }],
  });

  // Replace the coming sessions the person has not marked yet.
  const rows = sessionRows(slots, data.sessions, { planId: plan.id, userId: profile.id, startsOn: plan.starts_on, revised: true }).filter((r) => {
    const old = byDate.get(r.date);
    if (old?.mark) return false;
    if (old) r.revised = old.kind !== r.kind || old.title !== r.title || old.duration_min !== r.duration_min || old.intensity !== r.intensity;
    return true;
  });
  if (rows.length) {
    const { error } = await db.from("plan_sessions").upsert(rows, { onConflict: "plan_id,date" });
    if (error) throw new Error(`plan_sessions: ${error.message}`);
  }

  const { error } = await db.from("recommendations").upsert(
    {
      user_id: profile.id,
      date: week,
      kind: "weekly",
      model,
      content: { headline: data.headline, summary: data.summary, wins: data.wins, focus: data.focus, changes: data.changes, adherence: input.adherence_last_week, ...ctx.extras },
      task_state: {},
      created_at: new Date().toISOString(),
    },
    { onConflict: "user_id,date,kind" },
  );
  if (error) throw new Error(`recommendations: ${error.message}`);
  return "created";
}

/** The weekly review for people without a plan: what went well, what to focus on next. */
async function digestWeek(
  db: SupabaseClient,
  profile: Profile,
  ctx: {
    today: string;
    week: string;
    learnDays: LearnDay[];
    numbers: WeekNumbers;
    learned: string[];
    insights: string[];
    feedback: ReturnType<typeof feedbackSummary>["recent"];
    tasks: ReturnType<typeof taskStats>;
    changes: TargetChange[];
    brain: Record<string, unknown>;
    cycle: Record<string, unknown> | null;
    bodyAge: ReturnType<typeof bodyAgeForPrompt>;
    bodyComposition: ReturnType<typeof compositionForPrompt>;
    waist: ReturnType<typeof waistForPrompt>;
    work: Record<string, unknown> | null;
    weightTrend: number | null;
  },
): Promise<string> {
  const lastWeek = dateRange(addDays(ctx.week, -7), addDays(ctx.week, -1));
  const byDate = new Map(ctx.learnDays.map((d) => [d.date, d]));
  const input = {
    today: ctx.today,
    week: { from: lastWeek[0], to: lastWeek[6] },
    days: lastWeek.map((date) => {
      const d = byDate.get(date);
      return {
        date,
        wd: weekdayShortRu(date),
        sleep_min: d?.sleep_min ?? null,
        bedtime: d?.bedtime_min != null ? minutesToClock(d.bedtime_min) : null,
        hrv: d?.hrv != null ? round(d.hrv, 0) : null,
        resting_hr: d?.rhr ?? null,
        readiness: d?.readiness ?? null,
        steps: d?.steps ?? null,
        workout_min: d?.workout_min ?? 0,
        energy: d?.energy ?? null,
        mood: d?.mood ?? null,
        drive: d?.drive ?? null,
        productivity: d?.productivity ?? null,
        main_task_done: d?.has_goal ? (d.goal_done === 1 ? "done" : d.goal_done === 0.5 ? "partly" : d.goal_done === 0 ? "not" : "no_answer") : null,
        alcohol_portions: d?.alcohol ?? null,
      };
    }),
    numbers_vs_previous_week: ctx.numbers,
    weight_trend_kg_week: ctx.weightTrend,
    learning: {
      tasks: ctx.tasks.days ? { rate: ctx.tasks.rate, by_category: ctx.tasks.by_category, skipped: ctx.tasks.skipped_examples, done: ctx.tasks.done_examples } : null,
      feedback: ctx.feedback,
      app_understood: ctx.learned,
      insights: ctx.insights,
      target_changes: ctx.changes.map((c) => c.reason),
    },
    brain: ctx.brain,
    cycle: ctx.cycle,
    body_age: ctx.bodyAge,
    body_composition: ctx.bodyComposition,
    waist: ctx.waist,
    work: ctx.work,
  };
  const { data, model } = await callStructured({
    userId: profile.id,
    task: "weekly",
    settings: profile.ai_settings,
    system: WEEKLY_DIGEST_SYSTEM,
    effort: "medium",
    maxTokens: 8000,
    schema: WeeklyDigestSchema,
    content: [{ type: "text", text: `Данные за неделю (JSON):\n${JSON.stringify(input)}\n\nПодведи итоги недели.` }],
  });
  const { error } = await db.from("recommendations").upsert(
    {
      user_id: profile.id,
      date: ctx.week,
      kind: "weekly",
      model,
      content: {
        headline: data.headline,
        summary: data.summary,
        wins: data.wins,
        focus: data.focus,
        observations: data.observations,
        changes: ctx.changes.map((c) => c.reason),
        numbers: ctx.numbers,
        learned: ctx.learned,
      },
      task_state: {},
      created_at: new Date().toISOString(),
    },
    { onConflict: "user_id,date,kind" },
  );
  if (error) throw new Error(`recommendations: ${error.message}`);
  return "created";
}
