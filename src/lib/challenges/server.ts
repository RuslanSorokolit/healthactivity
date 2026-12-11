import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDate } from "../utils/dates";
import { notifyNoAnswer, notifyResults } from "../push/notify";
import { updateGame } from "../game/engine";
import {
  challengeValues,
  everyoneDone,
  goalsOf,
  isCombo,
  parseGoals,
  totalsOf,
  hasEnded,
  metricStandings,
  settleDue,
  teamScores,
  voteOutcome,
  type ChallengeStatus,
  type Metric,
  type MetricGoal,
  type Mode,
  type ParticipantStatus,
  type PointsDay,
  type ProofKind,
  type ProofStatus,
  type TeamDef,
  type Totals,
} from "./rules";

export const PROOF_BUCKET = "proofs";

export interface ChallengeRow {
  id: string;
  created_by: string;
  group_id: string | null;
  kind: "metric" | "custom";
  /** The first measure (several measures: see `metrics`). */
  metric: Metric | null;
  /** Two or more measures at once («многоборье»), else null. */
  metrics: MetricGoal[] | null;
  mode: Mode;
  /** One measure: its goal. Several measures in "target" mode: 100 (every goal reached). */
  target: number | null;
  title: string;
  details: string | null;
  proof: ProofKind | null;
  start_date: string;
  end_date: string;
  timezone: string;
  status: ChallengeStatus;
  result: {
    winners?: string[];
    reason?: string;
    winning_team?: 1 | 2 | null;
    /** Several measures: each player's final totals by measure. */
    totals?: Record<string, Totals>;
  };
  /** Two teams (team challenges), else null. */
  teams: TeamDef[] | null;
  created_at: string;
  finished_at: string | null;
}

export interface ParticipantRow {
  challenge_id: string;
  user_id: string;
  status: ParticipantStatus;
  responded_at: string | null;
  proof_path: string | null;
  proof_type: "photo" | "video" | null;
  proof_note: string | null;
  proof_at: string | null;
  proof_status: ProofStatus;
  final_value: number | null;
  place: number | null;
  won: boolean | null;
  /** 1 or 2 in a team challenge. */
  team: 1 | 2 | null;
}

export interface VoteRow {
  challenge_id: string;
  subject_id: string;
  voter_id: string;
  approve: boolean;
  comment: string | null;
  created_at: string;
}

export interface Challenge extends ChallengeRow {
  participants: ParticipantRow[];
  votes: VoteRow[];
}

const num = (v: unknown) => (v == null ? null : Number(v));

function normalize(c: Record<string, unknown>): ChallengeRow {
  return {
    ...(c as unknown as ChallengeRow),
    target: num(c.target),
    result: (c.result as ChallengeRow["result"]) ?? {},
    teams: Array.isArray(c.teams) && c.teams.length === 2 ? (c.teams as TeamDef[]) : null,
    metrics: parseGoals(c.metrics),
  };
}

/**
 * Challenges the person is in (RLS: members only), newest first, with participants and votes.
 * Pass the signed-in person's client, or the admin client with `userId` for server jobs.
 */
export async function loadChallenges(db: SupabaseClient, userId: string, opts: { id?: string; ids?: string[]; limit?: number } = {}): Promise<Challenge[]> {
  let ids: string[];
  if (opts.id) ids = [opts.id];
  else if (opts.ids) ids = opts.ids;
  else {
    const { data } = await db.from("challenge_participants").select("challenge_id").eq("user_id", userId);
    ids = (data ?? []).map((r) => r.challenge_id as string);
  }
  if (!ids.length) return [];
  const [{ data: cs }, { data: ps }, { data: vs }] = await Promise.all([
    db
      .from("challenges")
      .select("*")
      .in("id", ids)
      .order("created_at", { ascending: false })
      .limit(opts.limit ?? 60),
    db.from("challenge_participants").select("*").in("challenge_id", ids),
    db.from("challenge_votes").select("*").in("challenge_id", ids),
  ]);
  const parts = new Map<string, ParticipantRow[]>();
  for (const p of (ps ?? []) as ParticipantRow[]) {
    const list = parts.get(p.challenge_id) ?? [];
    list.push({ ...p, final_value: num(p.final_value), team: p.team === 1 || p.team === 2 ? p.team : null });
    parts.set(p.challenge_id, list);
  }
  const votes = new Map<string, VoteRow[]>();
  for (const v of (vs ?? []) as VoteRow[]) {
    const list = votes.get(v.challenge_id) ?? [];
    list.push(v);
    votes.set(v.challenge_id, list);
  }
  return (cs ?? [])
    .map((c) => normalize(c))
    .filter((c) => (parts.get(c.id) ?? []).some((p) => p.user_id === userId))
    .map((c) => ({ ...c, participants: parts.get(c.id) ?? [], votes: votes.get(c.id) ?? [] }));
}

/**
 * Totals of a standard challenge so far, by measure, for the people who accepted it. Reads
 * other people's daily points, so it needs the admin client: call it only for a challenge
 * the signed-in person is in.
 */
export async function metricTotals(admin: SupabaseClient, c: ChallengeRow, userIds: string[]): Promise<Map<string, Totals>> {
  const metrics = goalsOf(c).map((g) => g.metric);
  const totals = new Map<string, Totals>(userIds.map((id) => [id, {}]));
  if (!metrics.length || !userIds.length) return totals;
  const { data } = await admin
    .from("daily_points")
    .select("user_id, date, points, goal, facts")
    .in("user_id", userIds)
    .gte("date", c.start_date)
    .lte("date", c.end_date);
  const byUser = new Map<string, PointsDay[]>();
  for (const r of data ?? []) {
    const list = byUser.get(r.user_id as string) ?? [];
    list.push({ date: r.date as string, points: Number(r.points), goal: Number(r.goal), facts: r.facts as PointsDay["facts"] });
    byUser.set(r.user_id as string, list);
  }
  for (const id of userIds) totals.set(id, totalsOf(metrics, byUser.get(id) ?? [], c.start_date, c.end_date));
  return totals;
}

/** The number that ranks each player so far: the total, or the combined score of several measures. */
export async function metricValues(admin: SupabaseClient, c: ChallengeRow, userIds: string[]): Promise<Map<string, number>> {
  return challengeValues(c, await metricTotals(admin, c, userIds)).values;
}

/** Recounts one proof from its votes and saves the outcome. */
export async function recountProof(admin: SupabaseClient, c: Challenge, subjectId: string): Promise<ProofStatus> {
  const subject = c.participants.find((p) => p.user_id === subjectId);
  if (!subject || subject.proof_status === "none") return subject?.proof_status ?? "none";
  const others = c.participants.filter((p) => p.status === "accepted" && p.user_id !== subjectId).length;
  const votes = c.votes.filter((v) => v.subject_id === subjectId);
  const outcome = voteOutcome(others, votes.filter((v) => v.approve).length, votes.filter((v) => !v.approve).length);
  if (outcome !== subject.proof_status) {
    await admin.from("challenge_participants").update({ proof_status: outcome }).eq("challenge_id", c.id).eq("user_id", subjectId);
    subject.proof_status = outcome;
  }
  return outcome;
}

/**
 * Moves a challenge forward when its time has come: cancels one nobody accepted, sums up a
 * finished one (places, winners, a feed post for group challenges). Idempotent.
 */
export async function settleOne(admin: SupabaseClient, c: Challenge, nowMs: number): Promise<"cancelled" | "finished" | null> {
  if (c.status === "pending") {
    if (!hasEnded(c.end_date, c.timezone, nowMs)) return null;
    const { data } = await admin
      .from("challenges")
      .update({ status: "cancelled", finished_at: new Date(nowMs).toISOString(), result: { reason: "no_answer" } })
      .eq("id", c.id)
      .eq("status", "pending")
      .select("id");
    if (!data?.length) return null;
    await notifyNoAnswer(admin, c);
    return "cancelled";
  }
  if (c.status !== "active") return null;

  const players = c.participants.filter((p) => p.status === "accepted");
  const due = settleDue(c.end_date, c.timezone, nowMs);
  let values = new Map<string, number>();
  let totals = new Map<string, Totals>();
  if (c.kind === "metric") {
    totals = await metricTotals(admin, c, players.map((p) => p.user_id));
    values = challengeValues(c, totals).values;
  }
  const done = everyoneDone(
    c.kind,
    c.mode,
    c.target,
    players.map((p) => ({ value: values.get(p.user_id), proof_status: p.proof_status })),
  );
  if (!due && !done) return null;

  const now = new Date(nowMs).toISOString();
  let standings: Array<{ user_id: string; value: number | null; place: number | null; won: boolean }>;
  let winningTeam: 1 | 2 | null = null;
  if (c.kind === "metric" && c.teams) {
    // Team against team: everyone in the team with the higher average wins.
    const teamOf = new Map(c.participants.map((p) => [p.user_id, p.team]));
    const { scores, winner } = teamScores(c.teams, values, teamOf);
    if (scores.some((t) => t.members === 0)) {
      const { data } = await admin
        .from("challenges")
        .update({ status: "cancelled", finished_at: now, result: { reason: "team_empty" } })
        .eq("id", c.id)
        .eq("status", "active")
        .select("id");
      return data?.length ? "cancelled" : null;
    }
    winningTeam = winner;
    standings = metricStandings(c.mode, null, values).map((s) => ({ ...s, won: winner != null && teamOf.get(s.user_id) === winner }));
  } else if (c.kind === "metric") {
    standings = metricStandings(c.mode, c.target, values);
  } else {
    // Silence is consent: a proof nobody rejected by the end counts.
    for (const p of players) {
      if (p.proof_status !== "pending") continue;
      const rejected = c.votes.some((v) => v.subject_id === p.user_id && !v.approve);
      if (!rejected) p.proof_status = "approved";
    }
    standings = players.map((p) => ({ user_id: p.user_id, value: null, place: null, won: p.proof_status === "approved" }));
  }

  const { data: claimed } = await admin
    .from("challenges")
    .update({
      status: "finished",
      finished_at: now,
      result: {
        winners: standings.filter((s) => s.won).map((s) => s.user_id),
        ...(c.teams ? { winning_team: winningTeam } : {}),
        // Several measures: keep each player's totals, so the final table can show them.
        ...(isCombo(c) ? { totals: Object.fromEntries(totals) } : {}),
      },
    })
    .eq("id", c.id)
    .eq("status", "active")
    .select("id");
  if (!claimed?.length) return null;

  await Promise.all(
    standings.map((s) =>
      admin
        .from("challenge_participants")
        .update({
          final_value: s.value,
          place: s.place,
          won: s.won,
          ...(c.kind === "custom" ? { proof_status: players.find((p) => p.user_id === s.user_id)?.proof_status ?? "none" } : {}),
        })
        .eq("challenge_id", c.id)
        .eq("user_id", s.user_id),
    ),
  );

  // Group and team challenges end with a post in the group feed for each winner (no numbers in it).
  const winners = standings.filter((s) => s.won);
  if ((c.group_id || c.teams) && winners.length) {
    await admin.from("feed_events").upsert(
      winners.map((w) => ({
        user_id: w.user_id,
        kind: "challenge_won",
        dedupe_key: `challenge:${c.id}`,
        visibility: "groups",
        occurred_on: localDate(c.timezone, new Date(nowMs)),
        payload: {
          challenge_id: c.id,
          title: c.title,
          kind: c.kind,
          metric: c.metric,
          ...(c.metrics ? { metrics: c.metrics.map((g) => g.metric) } : {}),
          players: players.length,
          winners: winners.length,
          ...(c.teams && winningTeam ? { team: c.teams[winningTeam - 1].name, team_emoji: c.teams[winningTeam - 1].emoji } : {}),
        },
      })),
      { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
    );
  }
  await notifyResults(admin, c, standings, c.teams ? { teams: c.teams, winner: winningTeam, teamOf: new Map(c.participants.map((p) => [p.user_id, p.team])) } : undefined);
  // Bonus XP and challenge awards right away (a failure only delays them to the next sync).
  await Promise.all(standings.map((s) => updateGame(admin, s.user_id).catch((err) => console.error("[challenges] game update", err))));
  return "finished";
}

/** Could this open challenge change state now? Cheap check before any extra reads. */
function mightSettle(c: ChallengeRow, nowMs: number): boolean {
  if (c.status === "pending") return hasEnded(c.end_date, c.timezone, nowMs);
  if (c.status !== "active") return false;
  // Custom challenges and "reach the target" ones may end early, when everyone is done.
  return c.kind === "custom" || c.mode === "target" || settleDue(c.end_date, c.timezone, nowMs);
}

/** Settles whichever of these challenges are due. Needs the admin client. Returns how many changed. */
export async function settleList(admin: SupabaseClient, challenges: Challenge[], nowMs: number): Promise<number> {
  const due = challenges.filter((c) => mightSettle(c, nowMs));
  const results = await Promise.all(due.map((c) => settleOne(admin, c, nowMs).catch(() => null)));
  return results.filter(Boolean).length;
}

/** Settles every open challenge of a person (after new tracker data). Needs the admin client. */
export async function settleForUser(admin: SupabaseClient, userId: string, nowMs: number): Promise<number> {
  const { data } = await admin.from("challenge_participants").select("challenge_id").eq("user_id", userId).eq("status", "accepted");
  const ids = (data ?? []).map((r) => r.challenge_id as string);
  if (!ids.length) return 0;
  const { data: open } = await admin.from("challenges").select("*").in("id", ids).in("status", ["pending", "active"]);
  const candidates = (open ?? []).map((c) => normalize(c)).filter((c) => mightSettle(c, nowMs));
  if (!candidates.length) return 0;
  const full = await loadChallenges(admin, userId, { ids: candidates.map((c) => c.id) });
  return settleList(admin, full, nowMs);
}

/** How many challenges wait for this person: invitations to answer and proofs to judge. */
export async function pendingActions(db: SupabaseClient, userId: string): Promise<{ invites: number; reviews: number }> {
  const { data: mine } = await db.from("challenge_participants").select("challenge_id, status").eq("user_id", userId).in("status", ["invited", "accepted"]);
  if (!mine?.length) return { invites: 0, reviews: 0 };
  const ids = mine.map((m) => m.challenge_id as string);
  const { data: open } = await db.from("challenges").select("id, kind").in("id", ids).in("status", ["pending", "active"]);
  const openIds = new Set((open ?? []).map((c) => c.id as string));
  const invites = mine.filter((m) => m.status === "invited" && openIds.has(m.challenge_id as string)).length;
  const customIds = (open ?? []).filter((c) => c.kind === "custom" && mine.some((m) => m.challenge_id === c.id && m.status === "accepted")).map((c) => c.id as string);
  let reviews = 0;
  if (customIds.length) {
    const [{ data: proofs }, { data: votes }] = await Promise.all([
      db.from("challenge_participants").select("challenge_id, user_id").in("challenge_id", customIds).eq("proof_status", "pending").neq("user_id", userId),
      db.from("challenge_votes").select("challenge_id, subject_id").in("challenge_id", customIds).eq("voter_id", userId),
    ]);
    const voted = new Set((votes ?? []).map((v) => `${v.challenge_id}|${v.subject_id}`));
    reviews = (proofs ?? []).filter((p) => !voted.has(`${p.challenge_id}|${p.user_id}`)).length;
  }
  return { invites, reviews };
}
