import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../utils/dates";
import type { PlanContent } from "./schema";
import { SESSION_COLUMNS, type NutritionTargets, type PlanGoal, type PlanParams, type PlanSession } from "./types";

export interface PlanRow {
  id: string;
  status: "generating" | "active" | "failed" | "archived";
  goal: PlanGoal;
  params: PlanParams;
  targets: { nutrition?: NutritionTargets; steps_target?: number };
  content: PlanContent | null;
  starts_on: string;
  weeks: number;
  model: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export const PLAN_COLUMNS = "id, status, goal, params, targets, content, starts_on, weeks, model, error, created_at, updated_at";

export async function loadActivePlan(db: SupabaseClient, userId: string): Promise<PlanRow | null> {
  const { data } = await db.from("plans").select(PLAN_COLUMNS).eq("user_id", userId).eq("status", "active").maybeSingle();
  return (data as PlanRow | null) ?? null;
}

export function toSession(r: Record<string, unknown>): PlanSession {
  return {
    ...(r as unknown as PlanSession),
    duration_min: Number(r.duration_min ?? 0),
    hr_low: r.hr_low != null ? Number(r.hr_low) : null,
    hr_high: r.hr_high != null ? Number(r.hr_high) : null,
    exercises: Array.isArray(r.exercises) ? (r.exercises as PlanSession["exercises"]) : [],
  };
}

export async function loadSessions(db: SupabaseClient, planId: string, from: string, to: string): Promise<PlanSession[]> {
  const { data, error } = await db
    .from("plan_sessions")
    .select(SESSION_COLUMNS)
    .eq("plan_id", planId)
    .gte("date", from)
    .lte("date", to)
    .order("date");
  if (error) throw new Error(`plan_sessions: ${error.message}`);
  return (data ?? []).map((r) => toSession(r as Record<string, unknown>));
}

/** The active plan with sessions from two weeks back to two weeks ahead. */
export async function loadPlanWindow(db: SupabaseClient, userId: string, today: string) {
  const plan = await loadActivePlan(db, userId);
  if (!plan) return { plan: null, sessions: [] as PlanSession[] };
  const sessions = await loadSessions(db, plan.id, addDays(today, -14), addDays(today, 14));
  return { plan, sessions };
}
