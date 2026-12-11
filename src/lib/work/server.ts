import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActivities, loadDays } from "../data/days";
import { buildLearnDays, type LearnDay } from "../learning/patterns";
import { loadCycle, periodsOf, type CycleState } from "../cycle/server";
import { cyclePosition } from "../cycle/physiology";
import { addDays, dateRange, weekStart } from "../utils/dates";
import { mean, round } from "../utils/num";
import { workDrivers, workSummary, type PhaseOf } from "./drivers";
import { isGoalStatus, type GoalStatus } from "./rules";

/** Same window as the weekly patterns, so «Фокус» and «Итоги» agree. */
export const WORK_WINDOW_DAYS = 63;

const CHECKIN_COLUMNS = "date, energy, mood, focus, habits, drive, productivity, goal, goal_status";

/**
 * Cycle phase by date for women's accounts with a natural cycle and at least two logged
 * periods (fewer would only guess the phases). Null otherwise.
 */
export async function loadPhaseOf(db: SupabaseClient, userId: string, today: string, sex: string | null): Promise<PhaseOf | null> {
  return phaseOfState(await loadCycle(db, userId, today, { sex }).catch(() => null), today);
}

export function phaseOfState(cycle: CycleState | null, today: string): PhaseOf | null {
  if (!cycle?.settings.enabled || cycle.settings.hormonal) return null;
  const p = periodsOf(cycle, today);
  if (!p || p.periods.length < 2) return null;
  return (date) => {
    const ph = cyclePosition(p.periods, p.stats, date)?.phase ?? null;
    return ph === "late" ? "late_luteal" : ph === "hormonal" || ph == null ? null : ph;
  };
}

/** The person's days with everything the work analysis compares (today included). */
export async function loadWorkDays(db: SupabaseClient, userId: string, today: string, timezone: string): Promise<LearnDay[]> {
  const from = addDays(today, -(WORK_WINDOW_DAYS - 1));
  const [days, activities, checkins, scores, alcohol, water] = await Promise.all([
    loadDays(db, userId, from, today),
    loadActivities(db, userId, from, today),
    db.from("checkins").select(CHECKIN_COLUMNS).eq("user_id", userId).gte("date", addDays(from, -1)).lte("date", today),
    db.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", from).lte("date", today),
    db.from("alcohol_drinks").select("date, std_drinks").eq("user_id", userId).gte("date", addDays(from, -1)).lte("date", today),
    db.from("water_log").select("date, volume_ml").eq("user_id", userId).gte("date", from).lte("date", today),
  ]);
  return buildLearnDays({
    // One day before the window, so "the evening before" works on its first day.
    dates: dateRange(addDays(from, -1), today),
    timezone,
    days,
    activities,
    checkins: checkins.data ?? [],
    meals: [],
    scores: scores.data ?? [],
    alcohol: (alcohol.data ?? []).map((a) => ({ date: a.date as string, std_drinks: Number(a.std_drinks) })),
    water: (water.data ?? []).map((w) => ({ date: w.date as string, volume_ml: Number(w.volume_ml) })),
  });
}

export interface WeekGoal {
  week_of: string;
  text: string;
  status: GoalStatus | null;
}

export async function loadWeekGoals(db: SupabaseClient, userId: string, today: string, weeks = 6): Promise<WeekGoal[]> {
  const { data } = await db
    .from("week_goals")
    .select("week_of, text, status")
    .eq("user_id", userId)
    .gte("week_of", addDays(weekStart(today), -7 * (weeks - 1)))
    .order("week_of", { ascending: false });
  return (data ?? []).map((g) => ({ week_of: g.week_of as string, text: g.text as string, status: isGoalStatus(g.status) ? g.status : null }));
}

/** Everything the «Энергия и дела» section of the Focus screen shows. */
export async function loadWorkView(db: SupabaseClient, userId: string, opts: { today: string; timezone: string; sex: string | null }) {
  const { today } = opts;
  const [days, phaseOf, goals] = await Promise.all([
    loadWorkDays(db, userId, today, opts.timezone),
    loadPhaseOf(db, userId, today, opts.sex),
    loadWeekGoals(db, userId, today),
  ]);
  const week = weekStart(today);
  return {
    drivers: workDrivers(days, { phaseOf }),
    summary: workSummary(days, today, 14),
    thisWeek: goals.find((g) => g.week_of === week) ?? null,
    lastWeek: goals.find((g) => g.week_of === addDays(week, -7)) ?? null,
    pastGoals: goals.filter((g) => g.week_of < week),
  };
}

/**
 * The `work` block of the morning snapshot: today's main task and drive, yesterday's result,
 * the week's goal and the week's averages. Null when the person does not use this at all.
 */
export async function workForPrompt(db: SupabaseClient, userId: string, today: string) {
  const [checkins, weekGoal] = await Promise.all([
    db.from("checkins").select("date, energy, drive, productivity, goal, goal_status").eq("user_id", userId).gte("date", addDays(today, -7)).lte("date", today),
    db.from("week_goals").select("text, status").eq("user_id", userId).eq("week_of", weekStart(today)).maybeSingle(),
  ]);
  const rows = checkins.data ?? [];
  const t = rows.find((r) => r.date === today);
  const y = rows.find((r) => r.date === addDays(today, -1));
  const past = rows.filter((r) => r.date < today);
  const avg = (k: "productivity" | "drive") => {
    const v = past.map((r) => r[k]).filter((x): x is number => x != null);
    return v.length >= 2 ? round(mean(v)!, 1) : null;
  };
  const block = {
    main_task_today: t?.goal ?? null,
    drive_today: t?.drive ?? null,
    week_goal: weekGoal.data ? { text: weekGoal.data.text, status: weekGoal.data.status ?? null } : null,
    yesterday: y && (y.productivity != null || y.goal) ? { productivity: y.productivity ?? null, main_task: y.goal ?? null, main_task_status: y.goal_status ?? null } : null,
    avg_7d: { productivity: avg("productivity"), drive: avg("drive") },
    // Last days in order, so a run of low drive is visible.
    last_days: past
      .filter((r) => r.drive != null || r.productivity != null)
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .slice(-5)
      .map((r) => ({ date: r.date, drive: r.drive ?? null, productivity: r.productivity ?? null, energy: r.energy ?? null })),
  };
  const used = block.main_task_today || block.drive_today != null || block.week_goal || block.yesterday || block.last_days.length;
  return used ? block : null;
}
