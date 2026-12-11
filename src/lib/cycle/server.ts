import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../utils/dates";
import { loadDays } from "../data/days";
import type { CycleShift } from "../metrics/readiness";
import { cycleStats, cycleToday, isFlow, periodsFrom, type CycleDay, type CycleSettings, type CycleStats, type CycleToday, type Flow, type Period } from "./rules";
import { cycleExtras, phaseProfile, shiftOn, type BodyDay, type PhaseProfile } from "./physiology";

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

/** Her own numbers by phase, saved by the weekly run in learning.stats.cycle. */
export interface StoredCycleProfile {
  phases: PhaseProfile["phases"];
  facts: string[];
  computed_on: string;
}

export function storedProfileOf(stats: unknown): StoredCycleProfile | null {
  const c = (stats as { cycle?: StoredCycleProfile } | null | undefined)?.cycle;
  return c && typeof c === "object" && c.phases && typeof c.phases === "object" ? { phases: c.phases, facts: Array.isArray(c.facts) ? c.facts : [], computed_on: c.computed_on } : null;
}

/** Logged periods up to today and the lengths learned from them. Null without any period. */
export function periodsOf(state: CycleState, today: string): { periods: Period[]; stats: CycleStats } | null {
  const periods = periodsFrom(state.days.filter((d) => d.date <= today));
  if (!periods.length) return null;
  return { periods, stats: cycleStats(periods, state.settings) };
}

/**
 * For readiness: date → what is normal that day because of the cycle (resting pulse a little
 * higher and HRV lower before the period, and so on). Null when nothing is adjusted: no cycle
 * tracking, hormonal contraception (no natural cycle) or no period logged yet.
 */
export async function loadCycleShift(
  db: SupabaseClient,
  userId: string,
  today: string,
  state?: CycleState | null,
): Promise<((date: string) => CycleShift | null) | null> {
  const cycle = state !== undefined ? state : await loadCycle(db, userId, today);
  if (!cycle || cycle.settings.hormonal) return null;
  const p = periodsOf(cycle, today);
  if (!p) return null;
  const { data } = await db.from("learning").select("stats").eq("user_id", userId).maybeSingle();
  const profile = storedProfileOf(data?.stats)?.phases ?? null;
  return (date) => shiftOn(date, { periods: p.periods, stats: p.stats, hormonal: false, profile });
}

/** Her own pattern by phase from about half a year of watch data, check-ins and symptoms. */
export async function computeCycleProfile(db: SupabaseClient, userId: string, today: string, state: CycleState): Promise<StoredCycleProfile | null> {
  if (state.settings.hormonal) return null;
  const p = periodsOf(state, today);
  if (!p || p.periods.length < 2) return { phases: {}, facts: [], computed_on: today };
  const from = addDays(today, -183);
  const to = addDays(today, -1);
  const [days, checkins, scores] = await Promise.all([
    loadDays(db, userId, from, to),
    db.from("checkins").select("date, energy, mood, drive, productivity").eq("user_id", userId).gte("date", from).lte("date", to),
    db.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", from).lte("date", to),
  ]);
  const check = new Map((checkins.data ?? []).map((c) => [c.date as string, c]));
  const score = new Map((scores.data ?? []).map((s) => [s.date as string, s.readiness as number | null]));
  const dates = new Set([...days.map((d) => d.date), ...check.keys()]);
  const byDay = new Map(days.map((d) => [d.date, d]));
  const body: BodyDay[] = [...dates].sort().map((date) => {
    const d = byDay.get(date);
    const c = check.get(date);
    return {
      date,
      rhr: d?.resting_hr ?? null,
      hrv: d?.hrv_ms ?? null,
      sleep_min: d?.sleep?.total_min ?? null,
      readiness: score.get(date) ?? null,
      energy: c?.energy != null ? Number(c.energy) : null,
      mood: c?.mood != null ? Number(c.mood) : null,
      drive: c?.drive != null ? Number(c.drive) : null,
      productivity: c?.productivity != null ? Number(c.productivity) : null,
    };
  });
  const profile = phaseProfile(p.periods, p.stats, body, state.days);
  return { phases: profile.phases, facts: profile.facts, computed_on: today };
}

/** The extra cycle fields for Claude (advice, weekly review, plan). */
export function cycleExtrasFor(
  state: CycleState,
  today: string,
  opts: { stored?: StoredCycleProfile | null; losingWeight?: boolean; ahead?: number; mentionDoctor?: boolean } = {},
) {
  const p = periodsOf(state, today);
  if (!p) return null;
  return cycleExtras(
    { days: state.days, hormonal: state.settings.hormonal, stats: p.stats, periods: p.periods, phase: state.today?.phase ?? null },
    today,
    { profile: opts.stored?.phases ?? null, facts: opts.stored?.facts, losingWeight: opts.losingWeight, ahead: opts.ahead, mentionDoctor: opts.mentionDoctor },
  );
}
