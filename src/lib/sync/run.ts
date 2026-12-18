import "server-only";
import { applyStagedPhotos } from "@/lib/photos-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "../supabase/admin";
import { GarminAuthError, GarminClient, jwtExpiry, type GarminToken } from "../sources/garmin/client";
import { fetchGarminRange } from "../sources/garmin/adapter";
import { garminTokenRelay } from "../sources/garmin/relay";
import { garminProblemIsTemporary, garminProblemText } from "../sources/garmin/problems";
import { garminFreshness } from "../sources/garmin/freshness";
import { syncXiaomi } from "../sources/xiaomi/sync";
import { persistBatch } from "./persist";
import { loadActivities, loadDays, loadWeights, dailyWeights } from "../data/days";
import { scoreDays, scoreRow } from "../metrics/scores";
import { addDays, formatTimeIn, localDate, localHour } from "../utils/dates";
import { buildSnapshot } from "../ai/snapshot";
import { healthForPrompt, healthOf, profileGoals } from "../profile/about";
import { generateDailyRecommendation } from "../ai/recommendation";
import { describeAiError, hasAiKey } from "../ai/client";
import type { AiSettings } from "../ai/models";
import { settleForUser } from "../challenges/server";
import { settleSeason } from "../game/season-server";
import { alcoholForPrompt, type DrinkRow } from "../alcohol/rules";
import { updateGame } from "../game/engine";
import { brainForPrompt, loadBrain } from "../brain/context";
import { loadAdviceContext } from "../learning/context";
import { maybeRunWeekly } from "../learning/weekly";
import { loadCycleShift } from "../cycle/server";
import { waterSnapshot } from "../water/server";
import { notifyEvening } from "../push/notify";
import { notifyChallengeReminders } from "../challenges/remind-server";
import { sendPush } from "../push/server";
import { morningMessage } from "../push/texts";
import { refreshBodyAge } from "../body-age/server";
import { goalsForPrompt, goalRowOf, refreshGoals, GOAL_COLS, type GoalRow } from "../goals/server";
import { bodyAgeForPrompt, readBodyAgeCache } from "../body-age/cache";
import { workForPrompt } from "../work/server";
import { compositionForPrompt, loadComposition } from "../body/composition";
import { loadWaist, waistForPrompt } from "../body/waist";
import { STALE_LOOKBACK_DAYS, earliestStale } from "./stale";

export type SyncTrigger = "cron" | "cron_retry" | "cron_refresh" | "manual" | "connect" | "push";

export const BACKFILL_DAYS = 90;
/** Days re-read on every sync: Garmin keeps updating the last days after the watch syncs. */
const OVERLAP_DAYS = 3;

export interface Profile {
  id: string;
  display_name: string;
  timezone: string;
  sex: string | null;
  birth_year: number | null;
  height_cm: number | null;
  sync_hour: number;
  ai_settings: AiSettings | null;
  is_admin: boolean;
  /** Set by the owner (Settings → Владелец); null = the default for new people. See resolveModel. */
  ai_model?: string | null;
  ai_limit_usd?: number | string | null;
  /** Welcome week from the owner (see activeTrial); ends by itself at ai_trial_until. */
  ai_trial_model?: string | null;
  ai_trial_limit_usd?: number | string | null;
  ai_trial_until?: string | null;
  /** How the account was made: invite, group or open (email code). */
  joined_via?: string | null;
  avatar?: string | null;
  share?: unknown;
  created_at?: string;
  /** From the questionnaire («Анкета»); see lib/profile/about.ts. */
  goal?: string | null;
  /** All chosen goals (up to 3); goal is the main one. Read with profileGoals(). */
  goals?: unknown;
  activity_level?: string | null;
  training_freq?: string | null;
  device?: string | null;
  /** Private notes for advice; read with healthOf(). */
  health?: unknown;
  onboarded_at?: string | null;
}

export interface SyncOutcome {
  status: "ok" | "partial" | "error" | "skipped";
  message?: string;
  stats?: Record<string, unknown>;
}

export async function getProfile(db: SupabaseClient, userId: string): Promise<Profile | null> {
  const { data } = await db.from("profiles").select("*").eq("id", userId).maybeSingle();
  return (data as Profile | null) ?? null;
}

/**
 * Full daily pipeline for one user: pull tracker data, save it, recompute readiness,
 * and write the day's recommendation when it is due.
 */
export async function runUserSync(userId: string, trigger: SyncTrigger): Promise<SyncOutcome> {
  const outcome = await syncUser(userId, trigger);
  // The 21:00 refresh also reminds about tonight's bedtime (for those who turned it on);
  // the 14:00 and 21:00 refreshes remind about challenges (last day, proof, unanswered invite).
  if (trigger === "cron_refresh") {
    const admin = createAdminClient();
    await notifyEvening(admin, userId);
    await notifyChallengeReminders(admin, userId);
  }
  return outcome;
}

async function syncUser(userId: string, trigger: SyncTrigger): Promise<SyncOutcome> {
  const db = createAdminClient();
  const profile = await getProfile(db, userId);
  if (!profile) return { status: "skipped", message: "Профиль не найден" };

  // Photos prepared for this person outside the app (for example a cut-out portrait).
  await applyStagedPhotos(db, userId).catch((err) => console.error("[photos] staged photos failed", err));

  const { data: conns } = await db.from("source_connections").select("*").eq("user_id", userId);
  // Smart scale first (Xiaomi Home), so today's weighing is in before scores and advice.
  const scale = (conns ?? []).find((c) => c.source === "xiaomi" && (c.status === "active" || c.status === "error"));
  if (scale) await syncXiaomi(db, userId, profile.timezone, { trigger, personName: profile.display_name }).catch((err) => console.error("[xiaomi] sync failed", err));
  const conn = (conns ?? []).find((c) => c.source === "garmin" && c.status !== "disconnected" && c.status !== "expired");
  if (!conn) {
    // Apple Health and Health Connect push their data; there is nothing to pull, but scores,
    // the plan and points still run. A scale alone gets the same.
    const push = (conns ?? []).find((c) => (c.source === "apple_health" || c.source === "health_connect") && c.status === "active");
    if (push) return runPushPipeline(db, profile, trigger, push.source as "apple_health" | "health_connect");
    if (scale) return runPushPipeline(db, profile, trigger, "xiaomi");
    const expired = (conns ?? []).some((c) => c.source === "garmin" && c.status === "expired");
    return { status: "skipped", message: expired ? "Ключ Garmin истёк: вставьте новый в настройках." : "Часы не подключены" };
  }

  // One sync at a time per user.
  const { data: running } = await db
    .from("sync_runs")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "running")
    .gte("started_at", new Date(Date.now() - 6 * 60_000).toISOString())
    .limit(1);
  if (running?.length) return { status: "skipped", message: "Синхронизация уже идёт" };

  const { data: run } = await db
    .from("sync_runs")
    .insert({ user_id: userId, source: "garmin", trigger, status: "running" })
    .select("id")
    .single();
  const runId = run?.id as number | undefined;

  const finish = async (outcome: SyncOutcome) => {
    if (runId) {
      await db
        .from("sync_runs")
        .update({
          status: outcome.status,
          finished_at: new Date().toISOString(),
          stats: outcome.stats ?? {},
          error: outcome.status === "ok" ? null : (outcome.message ?? null),
        })
        .eq("id", runId);
    }
    return outcome;
  };

  const today = localDate(profile.timezone);
  const needsBackfill = !conn.backfilled_from || trigger === "connect";
  // Daytime refreshes only re-read yesterday and today, to keep points and the leaderboard current.
  let start = addDays(today, trigger === "cron_refresh" ? -1 : -OVERLAP_DAYS);
  if (needsBackfill) {
    start = addDays(today, -(BACKFILL_DAYS - 1));
  } else if (conn.last_success_at) {
    const lastDay = localDate(profile.timezone, new Date(conn.last_success_at));
    const gapStart = addDays(lastDay, -1);
    if (gapStart < start) start = gapStart < addDays(today, -(BACKFILL_DAYS - 1)) ? addDays(today, -(BACKFILL_DAYS - 1)) : gapStart;
  }

  const stats: Record<string, unknown> = { range: [start, today] };
  try {
    const { data: key, error: keyErr } = await db.rpc("get_source_secret", { p_user: userId, p_source: "garmin" });
    if (keyErr || !key) throw new GarminAuthError("Ключ Garmin не найден. Вставьте его заново в настройках.");

    // The 24-hour access token from an earlier sync (Garmin's token endpoint is the flaky part).
    const client = new GarminClient(String(key), {
      token: await loadGarminToken(db, userId),
      onToken: (t) => db.rpc("set_source_token", { p_user: userId, p_source: "garmin", p_token: t?.value ?? null }),
      // A new token is asked for through Washington first: Garmin often refuses Tokyo (relay.ts).
      relay: garminTokenRelay({ userId }),
    });
    const batch = await fetchGarminRange(client, start, today);
    stats.calls = batch.calls;
    stats.token = client.tokenSource ?? "failed";
    if (client.tokenVia) stats.token_via = client.tokenVia;
    stats.days = batch.daily.length;
    stats.nights = batch.sleep.length;
    stats.activities = batch.activities.length;
    stats.weights = batch.body.length;
    if (batch.warnings.length) stats.warnings = batch.warnings;
    if (batch.notes?.length) stats.notes = batch.notes;
    // How far Garmin has got with today's upload: «Обновить» checks again while it is catching up.
    stats.fresh = garminFreshness(batch, today);
    // Which request failed, with what and after how long: for diagnosing Garmin trouble later.
    if (client.failures.length) stats.garmin_errors = client.failures;
    // Garmin failed on its side: the hourly dispatcher runs this sync again within the hour.
    if (garminProblemIsTemporary(batch.warnings)) stats.garmin_retry = true;
    const noToken = batch.warnings.some((w) => w.startsWith("token:"));
    const coreFailed = noToken || batch.warnings.some((w) => w.startsWith("summary:") || w.startsWith("sleep:"));

    const saved = await persistBatch(db, userId, "garmin", batch);
    if (saved.warnings.length) stats.sanity = saved.warnings;

    const nowIso = new Date().toISOString();
    await db
      .from("source_connections")
      .update({
        status: "active",
        last_sync_at: nowIso,
        // Nothing came in without a token: keep the last real load (the next sync also fills the gap).
        ...(noToken ? {} : { last_success_at: nowIso }),
        last_error: batch.warnings.length ? batch.warnings.join("; ").slice(0, 500) : null,
        // A history load that lost its main sections is repeated by the next sync.
        ...(needsBackfill && !coreFailed ? { backfilled_from: start } : {}),
      })
      .eq("id", conn.id);

    // Recompute readiness for every day that was re-read, and for earlier days whose data
    // changed after they were scored (late uploads, recounted nights).
    const stale = await staleFrom(db, userId, today);
    if (stale && stale < start) {
      stats.rescored_from = stale;
      start = stale;
    }
    const scored = await recomputeScores(db, userId, start, today);
    stats.scored = scored;

    // Once a week: personal patterns, adapted targets and the plan review (before the advice uses them).
    if (trigger !== "cron_refresh") stats.weekly = await maybeRunWeekly(db, profile, today, { allowAi: true, notify: trigger === "cron" || trigger === "cron_retry" });
    // Body age (cached for the Today card, awards and the advice).
    stats.body_age = await refreshBodyAge(db, userId, profile, today);
    // Goals: today's value, forecast and pace (Today card and advice read them).
    stats.goals = await refreshGoals(db, userId, profile, today);

    // The morning recommendation.
    const rec = trigger === "cron_refresh" ? "skipped" : await maybeRecommend(db, profile, today, trigger);
    stats.recommendation = rec;

    // Points, streak, awards and feed. A failure here must not fail the sync.
    try {
      const game = await updateGame(db, userId, { from: start });
      stats.points_today = game.today?.points ?? 0;
      if (game.newAwards) stats.new_awards = game.newAwards;
    } catch (err) {
      stats.game_error = err instanceof Error ? err.message : String(err);
    }
    await settleChallenges(db, userId, stats);

    const problem = garminProblemText(batch.warnings.join("; ")) ?? undefined;
    return await finish({ status: noToken ? "error" : batch.warnings.length ? "partial" : "ok", message: problem, stats });
  } catch (err) {
    const auth = err instanceof GarminAuthError;
    const message = auth
      ? "Garmin не принял ключ: возможно, срок действия истёк. Создайте новый ключ и вставьте его в настройках."
      : err instanceof Error
        ? err.message
        : String(err);
    await db
      .from("source_connections")
      .update({ status: auth ? "expired" : "error", last_sync_at: new Date().toISOString(), last_error: message.slice(0, 500) })
      .eq("id", conn.id);
    return await finish({ status: "error", message, stats });
  }
}

/**
 * Scores, the morning plan and points for a user whose tracker pushes data (Apple Health,
 * Health Connect).
 * Called by the hourly dispatcher and by the "Обновить" button.
 */
async function runPushPipeline(db: SupabaseClient, profile: Profile, trigger: SyncTrigger, source: "apple_health" | "health_connect" | "xiaomi"): Promise<SyncOutcome> {
  const today = localDate(profile.timezone);
  const start = addDays(today, trigger === "cron_refresh" ? -1 : -OVERLAP_DAYS);
  const { data: run } = await db
    .from("sync_runs")
    .insert({ user_id: profile.id, source, trigger, status: "running" })
    .select("id")
    .single();
  const stats: Record<string, unknown> = { range: [start, today], source };
  let outcome: SyncOutcome;
  try {
    Object.assign(stats, await afterNewData(db, profile, start, today, trigger === "cron_refresh" ? null : trigger));
    outcome = { status: "ok", stats };
  } catch (err) {
    outcome = { status: "error", message: err instanceof Error ? err.message : String(err), stats };
  }
  if (run?.id) {
    await db
      .from("sync_runs")
      .update({ status: outcome.status, finished_at: new Date().toISOString(), stats, error: outcome.status === "ok" ? null : (outcome.message ?? null) })
      .eq("id", run.id);
  }
  return outcome;
}

/** The saved Garmin access token, if any (expiry from the token itself, else 23 h after saving). */
async function loadGarminToken(db: SupabaseClient, userId: string): Promise<GarminToken | null> {
  const { data, error } = await db.rpc("get_source_token", { p_user: userId, p_source: "garmin" });
  if (error) {
    console.error("[garmin] cached token not readable", error.message);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as { token?: string | null; saved_at?: string | null } | null;
  if (!row?.token) return null;
  const savedAt = row.saved_at ? new Date(row.saved_at).getTime() : 0;
  return { value: row.token, expiresAt: jwtExpiry(row.token) ?? savedAt + 23 * 3600_000 };
}

/** How long an upload from the phone counts as still being processed. */
const PUSH_IN_FLIGHT_MS = 3 * 60_000;

/**
 * True while an earlier upload from the same phone is still being processed (a double tap,
 * a retry a few seconds later). The later upload then saves its data and updates readiness and
 * points, but leaves the day's advice and the weekly review to the first one, so Claude is not
 * asked twice for the same thing. Each upload marks its sync_runs row `processed` when done.
 */
export async function earlierPushInFlight(db: SupabaseClient, userId: string, source: "apple_health" | "health_connect", runId: number | null | undefined): Promise<boolean> {
  if (!runId) return false;
  const { data, error } = await db
    .from("sync_runs")
    .select("id, stats")
    .eq("user_id", userId)
    .eq("source", source)
    .eq("trigger", "push")
    .lt("id", runId)
    .gte("started_at", new Date(Date.now() - PUSH_IN_FLIGHT_MS).toISOString());
  if (error) return false;
  return (data ?? []).some((r) => {
    // `scored` is there once readiness was recomputed (uploads saved before `processed` existed).
    const stats = (r.stats ?? {}) as { range?: unknown; processed?: unknown; scored?: unknown };
    return Array.isArray(stats.range) && stats.range[0] != null && !stats.processed && stats.scored == null;
  });
}

/**
 * Everything that follows new tracker data: readiness for the touched days, the morning
 * plan when it is due (pass null to skip it), then points, streak and awards.
 */
export async function afterNewData(
  db: SupabaseClient,
  profile: Profile,
  from: string,
  to: string,
  recommendTrigger: SyncTrigger | null,
): Promise<Record<string, unknown>> {
  const today = localDate(profile.timezone);
  let lo = from < addDays(today, -(BACKFILL_DAYS - 1)) ? addDays(today, -(BACKFILL_DAYS - 1)) : from;
  const hi = to > today ? today : to;
  const stats: Record<string, unknown> = {};
  // Earlier days whose data changed after they were scored (late uploads, recounted nights).
  const stale = await staleFrom(db, profile.id, today);
  if (stale && stale < lo) {
    stats.rescored_from = stale;
    lo = stale;
  }
  if (lo <= hi) stats.scored = await recomputeScores(db, profile.id, lo, hi);
  if (recommendTrigger && !(recommendTrigger === "push" && localHour(profile.timezone) < profile.sync_hour)) {
    stats.weekly = await maybeRunWeekly(db, profile, today, { allowAi: true, notify: recommendTrigger !== "manual" });
  }
  stats.body_age = await refreshBodyAge(db, profile.id, profile, today);
  stats.goals = await refreshGoals(db, profile.id, profile, today);
  if (recommendTrigger) stats.recommendation = await maybeRecommend(db, profile, today, recommendTrigger);
  try {
    const game = await updateGame(db, profile.id, { from: lo <= hi ? lo : today });
    stats.points_today = game.today?.points ?? 0;
    if (game.newAwards) stats.new_awards = game.newAwards;
  } catch (err) {
    stats.game_error = err instanceof Error ? err.message : String(err);
  }
  await settleChallenges(db, profile.id, stats);
  return stats;
}

/** Sums up challenges (and last month's season) whose time has come, now that the day totals are fresh. Never fails the sync. */
async function settleChallenges(db: SupabaseClient, userId: string, stats: Record<string, unknown>) {
  try {
    const settled = await settleForUser(db, userId, Date.now());
    if (settled) stats.challenges_settled = settled;
  } catch (err) {
    stats.challenge_error = err instanceof Error ? err.message : String(err);
  }
  try {
    if (await settleSeason(db, Date.now())) stats.season_settled = true;
  } catch (err) {
    stats.season_error = err instanceof Error ? err.message : String(err);
  }
}

/**
 * The earliest of the last two weeks whose sleep, day totals or workouts were saved after its
 * readiness was computed (see lib/sync/stale.ts). Never fails a sync.
 */
async function staleFrom(db: SupabaseClient, userId: string, today: string): Promise<string | null> {
  const from = addDays(today, -(STALE_LOOKBACK_DAYS - 1));
  try {
    const [scores, sleep, daily, acts] = await Promise.all([
      db.from("daily_scores").select("date, computed_at").eq("user_id", userId).gte("date", from).lte("date", today),
      db.from("sleep_sessions").select("date, updated_at").eq("user_id", userId).gte("date", from).lte("date", today),
      db.from("daily_metrics").select("date, updated_at").eq("user_id", userId).gte("date", from).lte("date", today),
      db.from("activities").select("local_date, updated_at").eq("user_id", userId).gte("local_date", from).lte("local_date", today),
    ]);
    return earliestStale(scores.data ?? [], [
      ...(sleep.data ?? []),
      ...(daily.data ?? []),
      ...(acts.data ?? []).map((a) => ({ date: a.local_date as string | null, updated_at: a.updated_at as string | null })),
    ]);
  } catch (err) {
    console.error("[scores] stale check failed", err);
    return null;
  }
}

export async function recomputeScores(db: SupabaseClient, userId: string, from: string, to: string): Promise<number> {
  const historyFrom = addDays(from, -29);
  const [days, activities, cycleShift] = await Promise.all([
    loadDays(db, userId, historyFrom, to),
    loadActivities(db, userId, historyFrom, to),
    // Women's accounts: readiness allows for the normal shifts of the cycle (never blocks scoring).
    loadCycleShift(db, userId, to).catch((err) => {
      console.error("[scores] cycle shift failed", err);
      return null;
    }),
  ]);
  const dates = days.map((d) => d.date).filter((d) => d >= from && d <= to);
  const scored = scoreDays(days, activities, dates, cycleShift);
  if (scored.length) {
    const { error } = await db
      .from("daily_scores")
      .upsert(scored.map((s) => scoreRow(userId, s)), { onConflict: "user_id,date" });
    if (error) throw new Error(`daily_scores: ${error.message}`);
  }
  return scored.length;
}

/**
 * The 7:00 run writes the recommendation only once last night's sleep has arrived
 * (the watch may not have synced yet); the 9:00 retry and manual runs write it anyway.
 * A plan written without the night's sleep is replaced once when the sleep shows up before 13:00.
 */
async function maybeRecommend(db: SupabaseClient, profile: Profile, today: string, trigger: SyncTrigger): Promise<string> {
  if (!hasAiKey()) return "no_ai_key";
  const hasSleepToday = async () => {
    const { data: sleep } = await db
      .from("sleep_sessions")
      .select("date")
      .eq("user_id", profile.id)
      .eq("date", today)
      .limit(1);
    return Boolean(sleep?.length);
  };

  const { data: existing } = await db
    .from("recommendations")
    .select("id, created_at, had_sleep")
    .eq("user_id", profile.id)
    .eq("date", today)
    .eq("kind", "daily")
    .maybeSingle();
  if (existing) {
    // A plan written in the night (e.g. "Обновить" after midnight) knew nothing about the night's
    // sleep and the morning. The morning runs replace it once; their new plan is dated after sync_hour.
    const writtenAt = new Date(existing.created_at);
    const writtenInNight =
      localDate(profile.timezone, writtenAt) === today && localHour(profile.timezone, writtenAt) < profile.sync_hour;
    const morningRun = trigger === "cron" || trigger === "cron_retry" || trigger === "push";
    // A morning plan written before the watch synced the night is replaced once the sleep arrives.
    const sleepArrived =
      existing.had_sleep === false &&
      trigger !== "cron_refresh" &&
      localHour(profile.timezone) < 13 &&
      (await hasSleepToday());
    if (!(writtenInNight && morningRun) && !sleepArrived) return "exists";
    if (sleepArrived) {
      try {
        await writeRecommendation(db, profile, today);
        return "replaced_with_sleep";
      } catch (err) {
        return `error: ${describeAiError(err)}`;
      }
    }
  }

  // Nightly syncs only store data; the day's plan waits for the morning.
  if ((trigger === "push" || trigger === "manual") && localHour(profile.timezone) < profile.sync_hour) return "too_early";
  if ((trigger === "cron" || trigger === "push") && !(await hasSleepToday())) return "waiting_for_sleep";

  try {
    const content = await writeRecommendation(db, profile, today);
    // Scheduled runs tell the phone the plan is ready; after a tap in the app the person is already looking.
    if (trigger === "cron" || trigger === "cron_retry" || trigger === "push") await sendPush(db, profile.id, morningMessage(content));
    return "created";
  } catch (err) {
    return `error: ${describeAiError(err)}`;
  }
}

/** Builds the snapshot and asks Claude for today's plan; replaces any existing one. */
export async function writeRecommendation(db: SupabaseClient, profile: Profile, today: string) {
  const userId = profile.id;
  const from = addDays(today, -35);
  const [days, activities180, weightsRaw, scoresRes, goalsRes, mealsRes, yRecRes, checkinRes] = await Promise.all([
    loadDays(db, userId, from, today),
    loadActivities(db, userId, addDays(today, -180), today),
    loadWeights(db, userId, addDays(today, -60), today),
    db.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", addDays(today, -8)).lte("date", today),
    db.from("goals").select(GOAL_COLS).eq("user_id", userId).eq("active", true).order("created_at"),
    db.from("meals").select("local_date, kcal, protein_g, fat_g, carbs_g, status").eq("user_id", userId).gte("local_date", addDays(today, -8)).lt("local_date", today),
    db.from("recommendations").select("content, task_state").eq("user_id", userId).eq("date", addDays(today, -1)).eq("kind", "daily").maybeSingle(),
    db.from("checkins").select("energy, mood, focus, drive, note").eq("user_id", userId).eq("date", today).maybeSingle(),
  ]);

  const historyStart = addDays(today, -29);
  const cycleShift = await loadCycleShift(db, userId, today).catch(() => null);
  const scoredList = scoreDays(days, activities180.filter((a) => a.local_date >= historyStart), [today], cycleShift);
  const scored = scoredList[0] ?? null;

  const maxObserved = activities180.reduce((m, a) => Math.max(m, a.max_hr ?? 0), 0);

  const mealDays = new Map<string, { date: string; kcal: number; protein_g: number; fat_g: number; carbs_g: number; meals: number }>();
  for (const m of mealsRes.data ?? []) {
    if (m.status !== "ready") continue;
    const d = mealDays.get(m.local_date) ?? { date: m.local_date, kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, meals: 0 };
    d.kcal += Number(m.kcal);
    d.protein_g += Number(m.protein_g);
    d.fat_g += Number(m.fat_g);
    d.carbs_g += Number(m.carbs_g);
    d.meals += 1;
    mealDays.set(m.local_date, d);
  }

  // The personal plan and what the app has learned from past advice.
  const advice = await loadAdviceContext(db, userId, today, activities180, days);
  // Private alcohol log: last evening and the week (never blocks the advice).
  const alcohol = await db
    .from("alcohol_drinks")
    .select("date, drank_at, kind, volume_ml, abv, count, std_drinks, kcal")
    .eq("user_id", userId)
    .gte("date", addDays(today, -13))
    .then(({ data }) => alcoholForPrompt((data ?? []) as DrinkRow[], today, profile.timezone), () => null);
  // Body age from the cache refreshed earlier in this sync (never blocks the advice).
  const bodyAge = await db
    .from("learning")
    .select("stats")
    .eq("user_id", userId)
    .maybeSingle()
    .then(({ data }) => bodyAgeForPrompt(readBodyAgeCache(data?.stats)), () => null);
  // Brain: state, focus windows, reaction tests, focus sessions (never blocks the advice).
  const brain = await loadBrain(db, userId, { today, timezone: profile.timezone, days, nowMs: Date.now() })
    .then((b) => brainForPrompt(b, today))
    .catch((err) => {
      console.error("[advice] brain context failed", err);
      return null;
    });

  // Water and other drinks (never blocks the advice).
  const water = await waterSnapshot(db, userId, profile, today).catch((err) => {
    console.error("[advice] water context failed", err);
    return null;
  });

  // Energy and work: main task, drive, yesterday's productivity, the week's goal (never blocks the advice).
  const work = await workForPrompt(db, userId, today).catch((err) => {
    console.error("[advice] work context failed", err);
    return null;
  });

  // Smart-scale analysis (fat, muscle, visceral fat…) when the person has such a scale.
  const age = profile.birth_year ? Number(today.slice(0, 4)) - profile.birth_year : null;
  const bodyComposition = await loadComposition(db, userId, addDays(today, -90), today)
    .then((points) => compositionForPrompt(points, today, profile.sex, age, profile.height_cm))
    .catch((err) => {
      console.error("[advice] body composition failed", err);
      return null;
    });

  // Waist measured with a tape («Талия» on the weight page).
  const waist = await loadWaist(db, userId, addDays(today, -90), today)
    .then((points) => waistForPrompt(points, today, profile.sex, profile.height_cm))
    .catch(() => null);

  const yContent = yRecRes.data?.content as { tasks?: Array<{ id: string; title: string }> } | undefined;
  const yState = (yRecRes.data?.task_state ?? {}) as Record<string, boolean>;

  const snapshot = buildSnapshot({
    profile: {
      sex: profile.sex,
      birth_year: profile.birth_year,
      height_cm: profile.height_cm != null ? Number(profile.height_cm) : null,
      timezone: profile.timezone,
      goal: profile.goal ?? null,
      goals: profileGoals(profile),
      activity_level: profile.activity_level ?? null,
      training_freq: profile.training_freq ?? null,
      health: healthForPrompt(healthOf(profile.health)),
    },
    today,
    localTime: formatTimeIn(profile.timezone, new Date()),
    days,
    scored,
    recentReadiness: (scoresRes.data ?? []).map((s) => ({ date: s.date, readiness: s.readiness })),
    activities: activities180,
    hrMaxObserved: maxObserved > 100 ? maxObserved : null,
    weights: dailyWeights(weightsRaw),
    goals: goalsForPrompt((goalsRes.data ?? []).map((g) => goalRowOf(g as Record<string, unknown>)).filter((g): g is GoalRow => g != null)),
    meals: [...mealDays.values()].map((m) => ({
      ...m,
      kcal: Math.round(m.kcal),
      protein_g: Math.round(m.protein_g),
      fat_g: Math.round(m.fat_g),
      carbs_g: Math.round(m.carbs_g),
    })),
    yesterdayTasks: yContent?.tasks?.map((t) => ({ title: t.title, done: Boolean(yState[t.id]) })),
    checkin: checkinRes.data ?? null,
    plan: advice.plan,
    learning: advice.learning,
    brain,
    alcohol,
    cycle: advice.cycle,
    body_age: bodyAge,
    body_composition: bodyComposition,
    waist,
    water,
    work,
  });

  const { content, model } = await generateDailyRecommendation({
    userId,
    settings: profile.ai_settings,
    snapshot,
  });

  const { error } = await db.from("recommendations").upsert(
    {
      user_id: userId,
      date: today,
      kind: "daily",
      model,
      content,
      task_state: {},
      had_sleep: days.some((d) => d.date === today && d.sleep != null),
      created_at: new Date().toISOString(),
    },
    { onConflict: "user_id,date,kind" },
  );
  if (error) throw new Error(`recommendations: ${error.message}`);
  return content;
}
