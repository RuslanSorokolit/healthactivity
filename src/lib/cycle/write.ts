import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { createAdminClient, hasAdminKey } from "../supabase/admin";
import { recomputeScores } from "../sync/run";
import { addDays } from "../utils/dates";
import { isFlow, type CycleDay } from "./rules";

// Writes from the person's own session (RLS: own rows only). Cycle data is strictly private:
// nothing here reaches feeds, groups, «Люди» or notifications.

export async function loadCycleDays(db: SupabaseClient, userId: string, from: string, to: string): Promise<CycleDay[]> {
  const { data } = await db.from("cycle_days").select("date, flow, symptoms, ended").eq("user_id", userId).gte("date", from).lte("date", to).order("date");
  return (data ?? []).map((d) => ({
    date: d.date as string,
    flow: isFlow(d.flow) ? d.flow : null,
    symptoms: Array.isArray(d.symptoms) ? (d.symptoms as string[]) : [],
    ended: Boolean(d.ended),
  }));
}

export function cycleRowOf(userId: string, d: CycleDay) {
  return { user_id: userId, date: d.date, flow: d.flow, symptoms: d.symptoms.slice(0, 16), ended: Boolean(d.ended), source: "manual" };
}

/**
 * Readiness allows for the normal shifts of the cycle, so after a change to periods or
 * settings the last five weeks are scored again, in the background. Deleting everything also
 * forgets the personal phase numbers the weekly run saved.
 */
export function rescoreCycle(userId: string, today: string, opts: { forgetProfile?: boolean } = {}) {
  if (!hasAdminKey()) return;
  after(async () => {
    const admin = createAdminClient();
    try {
      if (opts.forgetProfile) {
        const { data } = await admin.from("learning").select("stats").eq("user_id", userId).maybeSingle();
        const stats = (data?.stats ?? null) as Record<string, unknown> | null;
        if (stats && "cycle" in stats) {
          delete stats.cycle;
          await admin.from("learning").update({ stats }).eq("user_id", userId);
        }
      }
      await recomputeScores(admin, userId, addDays(today, -34), today);
    } catch (err) {
      console.error("[cycle] rescore failed", err);
    }
  });
}

export interface CycleSetup {
  /** First day of the last period (ISO date), or empty when the person doesn't remember. */
  last_start?: string | null;
  cycle_len: number | null;
  period_len: number | null;
  hormonal: boolean;
}

/**
 * Saves the typical lengths and contraception, and marks the last period start. The date must
 * be within the last 4 months and not in the future. Returns an error text or null.
 */
export async function applyCycleSetup(db: SupabaseClient, userId: string, today: string, f: CycleSetup): Promise<string | null> {
  if (f.last_start && (f.last_start > today || f.last_start < addDays(today, -120))) return "Дата начала месячных: за последние 4 месяца и не позже сегодня.";
  const { error } = await db
    .from("cycle_settings")
    .upsert({ user_id: userId, enabled: true, cycle_len: f.cycle_len, period_len: f.period_len, hormonal: f.hormonal }, { onConflict: "user_id" });
  if (error) return "Не получилось сохранить. Попробуйте ещё раз.";
  if (f.last_start) {
    const days = await loadCycleDays(db, userId, f.last_start, f.last_start);
    if (!days[0]?.flow) await db.from("cycle_days").upsert(cycleRowOf(userId, { date: f.last_start, flow: "medium", symptoms: days[0]?.symptoms ?? [] }), { onConflict: "user_id,date" });
  }
  return null;
}
