import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DayRecord } from "../data/days";
import { addDays, localTimeOf } from "../utils/dates";
import { mean, round } from "../utils/num";
import { brainDay, clockToHour, hourToClock, type BrainDay } from "./day";
import { bestFocusHours, focusDays, hoursLabel, isStale, type BestHours, type FocusDay, type FocusSessionLite } from "./focus";
import { compareReaction, reactionBaseline, type ReactionBaseline, type ReactionComparison } from "./reaction";

import { BRAIN_HABITS, type BrainHabit } from "./habits";

export interface TestRow {
  id: string;
  date: string;
  taken_at: string;
  local_hour: number;
  device: string;
  median_ms: number;
  mean_speed: number;
  slow10_ms: number;
  lapses: number;
  false_starts: number;
  trials: number;
}

export interface BrainData {
  day: BrainDay;
  tests: TestRow[];
  sessions: FocusSessionLite[];
  running: FocusSessionLite | null;
  focusWeek: FocusDay[];
  best: BestHours | null;
  /** Today's first test against the person's norm (same kind of screen). */
  reactionToday: (ReactionComparison & { median_ms: number }) | null;
  baseline: ReactionBaseline | null;
  device: string | null;
  habitsToday: Partial<Record<BrainHabit, boolean>>;
  habitsYesterday: Partial<Record<BrainHabit, boolean>>;
}

const TEST_COLUMNS = "id, date, taken_at, local_hour, device, median_ms, mean_speed, slow10_ms, lapses, false_starts, trials";
const SESSION_COLUMNS = "id, date, started_at, local_hour, planned_min, status, actual_min, rating, interruptions, label";

/**
 * Everything the Focus screen and the morning advice need about the brain. `days` must
 * cover at least the last 14 nights (the caller usually has them loaded already).
 */
export async function loadBrain(
  db: SupabaseClient,
  userId: string,
  opts: { today: string; timezone: string; days: DayRecord[] | Promise<DayRecord[]>; nowMs: number },
): Promise<BrainData> {
  const { today, timezone, nowMs } = opts;
  const from = addDays(today, -42);
  const [testsRes, sessionsRes, checkinsRes] = await Promise.all([
    db.from("brain_tests").select(TEST_COLUMNS).eq("user_id", userId).gte("date", from).order("taken_at", { ascending: false }),
    db.from("focus_sessions").select(SESSION_COLUMNS).eq("user_id", userId).gte("date", from).order("started_at", { ascending: false }),
    db.from("checkins").select("date, habits").eq("user_id", userId).in("date", [today, addDays(today, -1)]),
  ]);
  const days = await opts.days;
  const tests: TestRow[] = (testsRes.data ?? []).map((t) => ({ ...t, local_hour: Number(t.local_hour), mean_speed: Number(t.mean_speed) }));
  const sessions: FocusSessionLite[] = (sessionsRes.data ?? []).map((s) => ({ ...s, local_hour: Number(s.local_hour) }));
  const running = sessions.find((s) => s.status === "running" && !isStale(s, nowMs)) ?? null;

  const device = tests[0]?.device ?? null;
  const baseline = device ? reactionBaseline(tests, device, today) : null;
  const firstToday = [...tests].reverse().find((t) => t.date === today && t.device === device) ?? null;
  const reactionToday = firstToday && baseline ? { ...compareReaction(firstToday.median_ms, baseline), median_ms: firstToday.median_ms } : null;

  const best = bestFocusHours(sessions);
  const t = days.find((d) => d.date === today);
  const nowHour = clockToHour(localTimeOf(timezone, new Date(nowMs))) ?? 12;
  const day = brainDay({
    today,
    nowHour,
    nights: days
      .filter((d) => d.sleep)
      .map((d) => ({ date: d.date, bedtime_local: d.sleep!.bedtime_local, wake_local: d.sleep!.wake_local, total_min: d.sleep!.total_min, need_min: d.sleep!.need_min })),
    hrv_status: t?.hrv_status ?? null,
    hrv_ms: t?.hrv_ms ?? null,
    hrv_baseline_low: t?.hrv_baseline_low ?? null,
    body_battery_wake: t?.body_battery_wake ?? null,
    reaction: reactionToday,
    bestHours: best,
  });

  const habitsOf = (date: string) => {
    const h = (checkinsRes.data ?? []).find((c) => c.date === date)?.habits as Record<string, unknown> | undefined;
    const out: Partial<Record<BrainHabit, boolean>> = {};
    for (const k of BRAIN_HABITS) if (typeof h?.[k] === "boolean") out[k] = h[k] as boolean;
    return out;
  };

  return {
    day,
    tests,
    sessions,
    running,
    focusWeek: focusDays(sessions, today, 7, nowMs),
    best,
    reactionToday,
    baseline,
    device,
    habitsToday: habitsOf(today),
    habitsYesterday: habitsOf(addDays(today, -1)),
  };
}

/** The compact `brain` block of the morning snapshot for Claude. */
export function brainForPrompt(b: BrainData, today: string) {
  const phase = (k: string) => {
    const p = b.day.phases.find((x) => x.key === k);
    return p ? `${hourToClock(p.from)}–${hourToClock(p.to)}` : null;
  };
  const done = b.sessions.filter((s) => s.status === "done");
  const ratings14 = done.filter((s) => s.date >= addDays(today, -14) && s.rating != null).map((s) => s.rating!);
  const week = b.focusWeek.slice(0, -1); // complete days only
  const lastTest = b.tests[0] ?? null;
  return {
    state: b.day.level ? { level: b.day.level, title: b.day.title, factors: b.day.factors.map((f) => `${f.label}: ${f.text} (${f.status})`) } : null,
    wake: `${b.day.wake} (${b.day.wakeSource === "today" ? "сегодня" : b.day.wakeSource === "usual" ? "обычно" : "по умолчанию"})`,
    usual_bedtime: b.day.bedSource === "usual" ? b.day.bedtime : null,
    windows: { peak: phase("peak"), dip: phase("dip"), second_wind: phase("second"), wind_down: phase("wind_down") },
    personal_peak: b.day.personalPeak,
    caffeine_cutoff: b.day.caffeineCutoff,
    morning_light_by: b.day.lightBy,
    reaction: lastTest
      ? {
          last: { date: lastTest.date, median_ms: lastTest.median_ms, lapses: lastTest.lapses },
          personal_norm_ms: b.baseline?.median_ms ?? null,
          today_vs_norm: b.reactionToday ? b.reactionToday.text : null,
        }
      : null,
    focus: done.length
      ? {
          yesterday_min: week.at(-1)?.minutes ?? 0,
          avg_min_6d: Math.round(mean(week.map((d) => d.minutes)) ?? 0),
          avg_rating_14d: ratings14.length ? round(mean(ratings14)!, 1) : null,
          best_hours: b.best ? hoursLabel(b.best) : null,
        }
      : null,
    habits_yesterday: Object.keys(b.habitsYesterday).length ? b.habitsYesterday : null,
  };
}
