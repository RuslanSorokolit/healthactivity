import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../utils/dates";
import { cycleToday, isFlow, type CycleDay, type CycleSettings, type CycleToday, type Flow } from "./rules";

export interface CycleState {
  settings: CycleSettings;
  days: CycleDay[];
  today: CycleToday | null;
  /** On by default (a woman's account that never changed the settings). */
  implicit: boolean;
}

/** Women's accounts track the cycle by default; anyone can turn it off (or on) in «Цикл». */
export const DEFAULT_CYCLE_SETTINGS: CycleSettings = { enabled: true, cycle_len: null, period_len: null, hormonal: false };

export function settingsOf(row: Partial<CycleSettings> | null | undefined): CycleSettings | null {
  if (!row) return null;
  return {
    enabled: row.enabled !== false,
    cycle_len: row.cycle_len != null ? Number(row.cycle_len) : null,
    period_len: row.period_len != null ? Number(row.period_len) : null,
    hormonal: Boolean(row.hormonal),
  };
}

/**
 * The person's cycle (about a year of days). Null when cycle tracking is off, or for an
 * account that is not a woman's and never turned it on. Pass `sex` when it is known to save a read.
 */
export async function loadCycle(
  db: SupabaseClient,
  userId: string,
  today: string,
  opts: { includeDisabled?: boolean; sex?: string | null } = {},
): Promise<CycleState | null> {
  const [setRes, daysRes] = await Promise.all([
    db.from("cycle_settings").select("enabled, cycle_len, period_len, hormonal").eq("user_id", userId).maybeSingle(),
    db.from("cycle_days").select("date, flow, symptoms, ended").eq("user_id", userId).gte("date", addDays(today, -400)).lte("date", addDays(today, 1)).order("date"),
  ]);
  let settings = settingsOf(setRes.data);
  let implicit = false;
  if (!settings) {
    const sex = opts.sex !== undefined ? opts.sex : ((await db.from("profiles").select("sex").eq("id", userId).maybeSingle()).data?.sex as string | null | undefined);
    if (sex !== "female") return null;
    settings = DEFAULT_CYCLE_SETTINGS;
    implicit = true;
  }
  if (!settings.enabled && !opts.includeDisabled) return null;
  const days: CycleDay[] = (daysRes.data ?? []).map((d) => ({
    date: d.date as string,
    flow: isFlow(d.flow) ? d.flow : null,
    symptoms: Array.isArray(d.symptoms) ? (d.symptoms as string[]) : [],
    ended: Boolean(d.ended),
  }));
  return { settings, days, today: cycleToday(days, settings, today), implicit };
}

/**
 * Writes menstrual flow that came from a phone. Never overwrites what the person logged by
 * hand, and does nothing for people who turned cycle tracking off. "No bleeding" only clears
 * a day that also came from the phone. Returns the number of days written.
 */
export async function importCycleDays(db: SupabaseClient, userId: string, rows: Array<{ date: string; flow: Flow | null }>, source: "apple" | "health_connect"): Promise<number> {
  if (!rows.length) return 0;
  const { data: set } = await db.from("cycle_settings").select("enabled").eq("user_id", userId).maybeSingle();
  if (set && set.enabled === false) return 0;
  const dates = rows.map((r) => r.date).sort();
  const { data: existing } = await db.from("cycle_days").select("date, flow, source").eq("user_id", userId).gte("date", dates[0]).lte("date", dates.at(-1)!);
  const have = new Map((existing ?? []).map((e) => [e.date as string, e as { flow: string | null; source: string }]));
  const upserts: Array<Record<string, unknown>> = [];
  const clear: string[] = [];
  for (const r of rows) {
    const prev = have.get(r.date);
    if (prev && prev.source === "manual") continue;
    if (r.flow) {
      if (prev?.flow !== r.flow) upserts.push({ user_id: userId, date: r.date, flow: r.flow, source });
    } else if (prev?.flow) clear.push(r.date);
  }
  if (upserts.length) {
    const { error } = await db.from("cycle_days").upsert(upserts, { onConflict: "user_id,date" });
    if (error) throw new Error(`cycle_days: ${error.message}`);
  }
  if (clear.length) await db.from("cycle_days").update({ flow: null }).eq("user_id", userId).eq("source", source).in("date", clear);
  return upserts.length + clear.length;
}
