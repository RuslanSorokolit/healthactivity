import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDays } from "../data/days";
import { addDays, localDate } from "../utils/dates";
import { round } from "../utils/num";
import { AWARD_BY_CODE, evaluateAwards, type AwardCategory } from "./awards";
import { readBodyAgeCache } from "../body-age/cache";
import { challengeTotals } from "./challenge-rewards";
import { loadChallengeOutcomes } from "../challenges/outcomes";
import { buildFacts } from "./facts";
import { levelFor } from "./levels";
import { dayPoints, DAY_NORM } from "./points";
import { freshRecords, personalRecords } from "./records";
import { computeStreak } from "./streaks";
import { stepGoalOn, type Targets } from "../learning/targets";
import { emptyFacts, hasAnyData, type DayFacts, type DayPoints, type PointsRow } from "./types";

export interface ShareSettings {
  steps: boolean;
  workouts: boolean;
  sleep: boolean;
  /** Shown in «Люди» to everyone in the app (false: only to group mates). */
  listed: boolean;
}

export const DEFAULT_SHARE: ShareSettings = { steps: true, workouts: true, sleep: false, listed: true };

export function shareOf(raw: unknown): ShareSettings {
  const s = (raw ?? {}) as Partial<ShareSettings>;
  return {
    steps: typeof s.steps === "boolean" ? s.steps : DEFAULT_SHARE.steps,
    workouts: typeof s.workouts === "boolean" ? s.workouts : DEFAULT_SHARE.workouts,
    sleep: typeof s.sleep === "boolean" ? s.sleep : DEFAULT_SHARE.sleep,
    listed: typeof s.listed === "boolean" ? s.listed : DEFAULT_SHARE.listed,
  };
}

export function visibilityFor(category: AwardCategory | "health", share: ShareSettings): "groups" | "private" {
  switch (category) {
    case "general":
    case "food":
    case "challenges":
      return "groups";
    case "steps":
      return share.steps ? "groups" : "private";
    case "workouts":
      return share.workouts ? "groups" : "private";
    case "sleep":
      return share.sleep ? "groups" : "private";
    default:
      return "private";
  }
}

const STREAK_MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365];
/** How far back the engine may recompute in one go. */
const MAX_WINDOW_DAYS = 120;

export interface GameUpdate {
  today: DayPoints | null;
  newAwards: number;
  levelUp: number | null;
}

type Db = SupabaseClient;

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

/**
 * Recomputes points for [from, today], then streak, level, awards and records over the
 * whole history, and posts feed events for anything new. Safe to run repeatedly: every
 * write is an upsert and events are de-duplicated. Must be called with the admin client.
 */
export async function updateGame(db: Db, userId: string, opts: { from?: string } = {}): Promise<GameUpdate> {
  const profile = await must(
    db.from("profiles").select("timezone, share").eq("id", userId).maybeSingle(),
    "profiles",
  );
  if (!profile) return { today: null, newAwards: 0, levelUp: null };
  const tz = (profile as { timezone: string }).timezone;
  const share = shareOf((profile as { share: unknown }).share);
  const today = localDate(tz);
  const floor = addDays(today, -(MAX_WINDOW_DAYS - 1));
  let from = opts.from ?? addDays(today, -1);
  if (from < floor) from = floor;
  if (from > today) from = today;

  // 1. Facts and points for the window.
  const [days, activities, meals, recs, checkins, weights, scores, learning, marked, focus, tests] = await Promise.all([
    loadDays(db, userId, from, today),
    must(
      db.from("activities").select("id, local_date, type, name, duration_s, distance_m, kcal, start_at").eq("user_id", userId).gte("local_date", from).lte("local_date", today),
      "activities",
    ),
    must(db.from("meals").select("local_date, status, protein_g").eq("user_id", userId).gte("local_date", from).lte("local_date", today), "meals"),
    must(
      db.from("recommendations").select("date, content, task_state").eq("user_id", userId).eq("kind", "daily").gte("date", from).lte("date", today),
      "recommendations",
    ),
    must(db.from("checkins").select("date, energy, mood, focus, drive, productivity, note").eq("user_id", userId).gte("date", from).lte("date", today), "checkins"),
    must(
      db.from("body_measurements").select("date, weight_kg").eq("user_id", userId).not("weight_kg", "is", null).gte("date", from).lte("date", today).order("measured_at"),
      "body_measurements",
    ),
    must(db.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", from).lte("date", today), "daily_scores"),
    must(db.from("learning").select("targets, stats").eq("user_id", userId).maybeSingle(), "learning"),
    must(
      db.from("plan_sessions").select("date, duration_min, kind").eq("user_id", userId).eq("mark", "done").gte("date", from).lte("date", today),
      "plan_sessions",
    ),
    must(db.from("focus_sessions").select("date, actual_min").eq("user_id", userId).eq("status", "done").gte("date", from).lte("date", today), "focus_sessions"),
    must(db.from("brain_tests").select("date").eq("user_id", userId).gte("date", from).lte("date", today), "brain_tests"),
  ]);
  const targets = ((learning as { targets?: Targets } | null)?.targets ?? null) as Targets | null;

  const dates: string[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) dates.push(d);
  const facts = buildFacts({
    dates,
    timezone: tz,
    days,
    activities: (activities ?? []).map((a) => ({ ...a, duration_s: a.duration_s != null ? Number(a.duration_s) : null, distance_m: a.distance_m != null ? Number(a.distance_m) : null })),
    meals: meals ?? [],
    recs: recs ?? [],
    checkins: checkins ?? [],
    weights: (weights ?? []).map((w) => ({ date: w.date, weight_kg: Number(w.weight_kg) })),
    scores: scores ?? [],
    stepGoalOn: (date) => stepGoalOn(date, targets),
    markedSessions: (marked ?? []).map((m) => ({ date: m.date, duration_min: Number(m.duration_min), kind: m.kind })),
    focusSessions: (focus ?? []).map((s) => ({ date: s.date, actual_min: s.actual_min != null ? Number(s.actual_min) : null })),
    brainTestDates: (tests ?? []).map((t) => t.date),
  });
  const computed = facts.map((f) => ({ facts: f, pts: dayPoints(f) }));
  const nowIso = new Date().toISOString();
  // Days without any data are not stored (and a stale row is removed, e.g. after deleting a meal).
  const withData = computed.filter((c) => hasAnyData(c.facts));
  const empty = computed.filter((c) => !hasAnyData(c.facts)).map((c) => c.facts.date);
  if (empty.length) {
    await must(db.from("daily_points").delete().eq("user_id", userId).in("date", empty), "daily_points cleanup");
  }
  if (withData.length) await must(
    db.from("daily_points").upsert(
      withData.map(({ facts: f, pts }) => ({
        user_id: userId,
        date: f.date,
        points: pts.points,
        goal: pts.goal,
        parts: pts.parts,
        facts: f,
        updated_at: nowIso,
      })),
      { onConflict: "user_id,date" },
    ),
    "daily_points",
  );

  // 2. The whole history.
  const [history, existingAwards, stats, goal, challenges] = await Promise.all([
    must(db.from("daily_points").select("date, points, goal, facts").eq("user_id", userId).lte("date", today).order("date"), "daily_points read"),
    must(db.from("achievements").select("code, tier").eq("user_id", userId), "achievements"),
    must(db.from("player_stats").select("level, streak_current").eq("user_id", userId).maybeSingle(), "player_stats"),
    must(
      db.from("goals").select("target_value, start_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
      "goals",
    ),
    // A failure here only leaves challenge rewards out of this run.
    loadChallengeOutcomes(db, userId, tz).catch((err) => {
      console.error("[game] challenge outcomes", err);
      return [];
    }),
  ]);

  const rows = denseRows((history ?? []) as Array<{ date: string; points: number; goal: number; facts: DayFacts }>, today);
  const streak = computeStreak(rows, today);
  let bestDate: string | null = null;
  for (const [d, run] of streak.runByDate) if (run === streak.best && bestDate == null) bestDate = d;
  // XP: effort points of every day plus bonuses for challenges.
  const xp = rows.reduce((s, r) => s + r.points, 0) + challengeTotals(challenges).xp;
  const level = levelFor(xp);

  const weightGoal = goal
    ? { target: Number((goal as { target_value: number }).target_value), start: (goal as { start_value: number | null }).start_value != null ? Number((goal as { start_value: number }).start_value) : null }
    : null;
  const bodyAge = readBodyAgeCache((learning as { stats?: unknown } | null)?.stats);
  const awards = evaluateAwards({ rows, streakRun: streak.runByDate, weightGoal, challenges, bodyAge });
  const have = new Set((existingAwards ?? []).map((a) => `${a.code}:${a.tier}`));
  const fresh = awards.flatMap((a) =>
    a.earned.filter((e) => !have.has(`${a.def.code}:${e.tier}`)).map((e) => ({ code: a.def.code, tier: e.tier, date: e.date, category: a.def.category })),
  );
  if (fresh.length) {
    await must(
      db.from("achievements").upsert(
        fresh.map((a) => ({ user_id: userId, code: a.code, tier: a.tier, earned_on: a.date })),
        { onConflict: "user_id,code,tier", ignoreDuplicates: true },
      ),
      "achievements insert",
    );
  }

  const records = personalRecords(rows, today, { best: streak.best, bestDate });

  // 3. Feed events.
  const initial = !stats;
  const prev = (stats ?? { level: 1, streak_current: 0 }) as { level: number; streak_current: number };
  const events: Array<{ kind: string; dedupe_key: string; visibility: "groups" | "private"; occurred_on: string; payload: Record<string, unknown> }> = [];

  for (const vis of ["groups", "private"] as const) {
    const batch = fresh.filter((a) => visibilityFor(a.category, share) === vis);
    if (batch.length > 3) {
      events.push({
        kind: "awards",
        dedupe_key: `awards:${batch.map((a) => `${a.code}${a.tier}`).sort().join(",")}`,
        visibility: vis,
        occurred_on: today,
        payload: { items: batch.map((a) => ({ code: a.code, tier: a.tier })) },
      });
    } else {
      for (const a of batch) {
        events.push({ kind: "award", dedupe_key: `award:${a.code}:${a.tier}`, visibility: vis, occurred_on: a.date, payload: { code: a.code, tier: a.tier } });
      }
    }
  }

  if (!initial && level.level > prev.level) {
    events.push({ kind: "level", dedupe_key: `level:${level.level}`, visibility: "groups", occurred_on: today, payload: { level: level.level, title: level.title } });
  }
  if (!initial && streak.startedOn) {
    for (const m of STREAK_MILESTONES) {
      if (prev.streak_current < m && streak.current >= m) {
        events.push({ kind: "streak", dedupe_key: `streak:${m}:${streak.startedOn}`, visibility: "groups", occurred_on: today, payload: { days: m } });
      }
    }
  }
  for (const r of freshRecords(rows, today)) {
    events.push({
      kind: "record",
      dedupe_key: `record:${r.key}:${r.date}`,
      visibility: visibilityFor(r.category, share),
      occurred_on: r.date,
      payload: { key: r.key, label: r.label, value: r.value, previous: r.previous, format: r.format },
    });
  }
  const recentFrom = addDays(today, -1);
  for (const a of activities ?? []) {
    if (a.local_date < recentFrom || Number(a.duration_s ?? 0) < 600) continue;
    events.push({
      kind: "workout",
      dedupe_key: `workout:${a.id}`,
      visibility: share.workouts ? "groups" : "private",
      occurred_on: a.local_date,
      payload: {
        type: a.type,
        name: a.name,
        duration_min: Math.round(Number(a.duration_s) / 60),
        distance_km: a.distance_m ? round(Number(a.distance_m) / 1000, 2) : null,
      },
    });
  }
  if (events.length) {
    await must(
      db.from("feed_events").upsert(
        events.map((e) => ({ ...e, user_id: userId })),
        { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
      ),
      "feed_events",
    );
  }

  await must(
    db.from("player_stats").upsert(
      {
        user_id: userId,
        xp,
        level: level.level,
        streak_current: streak.current,
        streak_best: streak.best,
        streak_today: streak.todayDone,
        records,
        updated_at: nowIso,
      },
      { onConflict: "user_id" },
    ),
    "player_stats upsert",
  );

  const todayPts = computed.find((c) => c.facts.date === today)?.pts ?? null;
  return { today: todayPts, newAwards: fresh.length, levelUp: !initial && level.level > prev.level ? level.level : null };
}

/** One row per day from the first stored day to today; missing days count as zero. */
export function denseRows(stored: Array<{ date: string; points: number; goal: number; facts: DayFacts }>, today: string): PointsRow[] {
  if (!stored.length) return [];
  const by = new Map(stored.map((r) => [r.date, r]));
  const out: PointsRow[] = [];
  for (let d = stored[0].date; d <= today; d = addDays(d, 1)) {
    const r = by.get(d);
    out.push(
      r
        ? { date: d, points: r.points, goal: r.goal, facts: { ...emptyFacts(d), ...r.facts, date: d } }
        : { date: d, points: 0, goal: DAY_NORM, facts: emptyFacts(d) },
    );
  }
  return out;
}

/** Looks up an award definition for display; unknown codes (removed awards) return null. */
export function awardDef(code: string) {
  return AWARD_BY_CODE.get(code) ?? null;
}
