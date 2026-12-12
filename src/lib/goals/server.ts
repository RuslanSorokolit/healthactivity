import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dateRange } from "../utils/dates";
import { round } from "../utils/num";
import { computeBodyAge } from "../body-age/model";
import { loadBodyAgeData } from "../body-age/server";
import { bodyAgeInputOn, workoutIntensity, type BodyAgeProfile } from "../body-age/window";
import {
  KIND_INFO,
  assessGoal,
  directionOf,
  isGoalKind,
  paceStatus,
  type Assessment,
  type GoalData,
  type GoalKind,
  type GoalSpec,
  type PaceStatus,
  type Verdict,
} from "./model";
import { KIND_TITLE } from "./texts";

/** One saved goal (table goals). */
export interface GoalRow {
  id: string;
  kind: GoalKind;
  target_value: number | null;
  start_value: number | null;
  start_date: string;
  target_date: string | null;
  wording: string | null;
  title: string | null;
  params: GoalParams;
  created_at: string;
}

export interface GoalLast {
  on: string;
  now: number | null;
  verdict: Verdict;
  eta: string | null;
  next: { d: string; v: number } | null;
  status: PaceStatus;
  planned: number | null;
}

export interface GoalParams {
  v?: 1;
  /** Custom goals: the unit and whether lower is better. */
  unit?: string | null;
  lower?: boolean | null;
  /** The realistic path from the start (every 2 weeks). */
  plan?: Array<{ d: string; v: number }>;
  /** The latest assessment (refreshed by every sync and page view), for Today and the advice. */
  last?: GoalLast;
  /** Custom goals: results the person marked. */
  log?: Array<{ d: string; v: number }>;
}

export const GOAL_COLS = "id, kind, target_value, start_value, start_date, target_date, wording, title, params, created_at";

export function goalRowOf(r: Record<string, unknown>): GoalRow | null {
  if (!isGoalKind(r.kind)) return null;
  const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    id: String(r.id),
    kind: r.kind,
    target_value: num(r.target_value),
    start_value: num(r.start_value),
    start_date: String(r.start_date),
    target_date: (r.target_date as string | null) ?? null,
    wording: (r.wording as string | null) ?? null,
    title: (r.title as string | null) ?? KIND_TITLE[r.kind],
    params: ((r.params as GoalParams | null) ?? {}) as GoalParams,
    created_at: String(r.created_at ?? ""),
  };
}

export async function loadGoals(db: SupabaseClient, userId: string): Promise<GoalRow[]> {
  const { data } = await db.from("goals").select(GOAL_COLS).eq("user_id", userId).eq("active", true).order("created_at");
  return (data ?? []).map((r) => goalRowOf(r as Record<string, unknown>)).filter((g): g is GoalRow => g != null);
}

export function specOf(g: GoalRow): GoalSpec {
  return { kind: g.kind, target: g.target_value, deadline: g.target_date, lowerIsBetter: g.params.lower ?? null };
}

/** Everything the forecasts need: the body-age inputs of the last 28 days, workouts and water. */
export async function loadGoalData(db: SupabaseClient, userId: string, profile: BodyAgeProfile, today: string): Promise<GoalData> {
  const [data, waterRes] = await Promise.all([
    loadBodyAgeData(db, userId, profile, today, 0),
    db.from("water_log").select("date, volume_ml").eq("user_id", userId).gte("date", addDays(today, -7)).lt("date", today),
  ]);
  const input = bodyAgeInputOn(data, today);
  const bodyAge = computeBodyAge(input);

  // Workouts with a sweat (10+ minutes), per week over the days the watch has covered.
  const age = profile.birth_year ? Number(today.slice(0, 4)) - profile.birth_year : 40;
  const hrMax = 208 - 0.7 * age;
  const from = addDays(today, -28);
  const sessions = data.activities.filter((a) => a.local_date >= from && a.local_date < today && (a.duration_s ?? 0) >= 600 && workoutIntensity(a, hrMax) >= 5);
  const weeks = Math.max(1, Math.min(28, input.coverageDays) / 7);
  const trainingPerWeek = input.coverageDays >= 7 || sessions.length ? round(sessions.length / weeks, 1) : null;

  const byDay = new Map<string, number>();
  for (const r of waterRes.data ?? []) byDay.set(r.date as string, (byDay.get(r.date as string) ?? 0) + Number(r.volume_ml ?? 0));
  const waterDays = dateRange(addDays(today, -7), addDays(today, -1)).map((d) => byDay.get(d)).filter((v): v is number => v != null && v > 0);
  const waterL = waterDays.length ? round(waterDays.reduce((s, v) => s + v, 0) / waterDays.length / 1000, 2) : null;

  return { today, input, bodyAge, trainingPerWeek, waterL, weightGoalKg: data.weightGoalKg };
}

/** A custom goal's latest marked result. */
export function customNow(g: GoalRow): number | null {
  const log = g.params.log ?? [];
  return log.length ? log[log.length - 1].v : null;
}

export interface GoalView {
  goal: GoalRow;
  a: Assessment;
  status: PaceStatus;
  planned: number | null;
  /** Share of the way from the start to the target (0…1). */
  share: number | null;
}

export function viewOf(g: GoalRow, data: GoalData): GoalView {
  const spec = specOf(g);
  let a = assessGoal(spec, data);
  if (g.kind === "custom") {
    const now = customNow(g);
    const dir = directionOf(spec, now);
    const done = now != null && g.target_value != null && (dir === "down" ? now <= g.target_value : now >= g.target_value);
    a = { ...a, now, dir, verdict: done ? "done" : "unknown" };
  }
  const { status, planned } = g.kind === "custom" ? { status: "early" as PaceStatus, planned: null } : paceStatus(g.kind, a.dir, g.params.plan ?? [], a.now, data.today);
  const start = g.kind === "custom" ? (g.params.log?.[0]?.v ?? null) : g.start_value;
  let share: number | null = null;
  if (start != null && a.now != null && g.target_value != null && start !== g.target_value) {
    share = Math.min(1, Math.max(0, (a.now - start) / (g.target_value - start)));
  }
  return { goal: g, a, status, planned, share };
}

export function lastOf(v: GoalView, today: string): GoalLast {
  const next = v.a.milestones.find((m) => m.date > today) ?? null;
  return {
    on: today,
    now: v.a.now,
    verdict: v.a.verdict,
    eta: v.a.etaReal,
    next: next ? { d: next.date, v: next.value } : null,
    status: v.status,
    planned: v.planned,
  };
}

/** Saves the latest assessment of every goal (only rows that changed). Needs a client that may update them. */
export async function saveLast(db: SupabaseClient, views: GoalView[], today: string): Promise<void> {
  await Promise.all(
    views.map(async (v) => {
      const last = lastOf(v, today);
      if (JSON.stringify(v.goal.params.last ?? null) === JSON.stringify(last)) return;
      const params = { ...v.goal.params, last };
      const { error } = await db.from("goals").update({ params }).eq("id", v.goal.id);
      if (error) console.error("[goals] save last", error.message);
    }),
  );
}

/** Recomputes the goals after a sync (Today card and advice read params.last). Never throws. */
export async function refreshGoals(db: SupabaseClient, userId: string, profile: BodyAgeProfile, today: string): Promise<string> {
  try {
    const goals = await loadGoals(db, userId);
    if (!goals.length) return "none";
    const data = await loadGoalData(db, userId, profile, today);
    const views = goals.map((g) => viewOf(g, data));
    await saveLast(db, views, today);
    return `ok ${views.length}`;
  } catch (err) {
    console.error("[goals] refresh failed", err);
    return `error ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** The compact block Claude gets in the daily advice and the weekly review. */
export function goalsForPrompt(goals: GoalRow[]) {
  return goals.map((g) => {
    const last = g.params.last;
    const digits = KIND_INFO[g.kind].digits;
    const r = (v: number | null | undefined) => (v == null ? null : round(v, digits));
    return {
      kind: g.kind,
      title: g.title,
      words: g.wording,
      unit: g.kind === "custom" ? (g.params.unit ?? null) : null,
      start: r(g.start_value),
      start_date: g.start_date,
      now: r(g.kind === "custom" ? customNow(g) : last?.now),
      target: r(g.target_value),
      deadline: g.target_date,
      verdict: last?.verdict ?? null,
      realistic_date: last?.eta ?? null,
      next_milestone: last?.next ? { date: last.next.d, value: r(last.next.v) } : null,
      pace: last?.status ?? null,
    };
  });
}
