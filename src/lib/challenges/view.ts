import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPeople } from "../game/queries";
import { isPhotoAvatar } from "../photos";
import { daysBetween, localDate, plural } from "../utils/dates";
import {
  approvalsNeeded,
  challengeDays,
  challengeValues,
  goalsOf,
  isCombo,
  metricStandings,
  shares,
  teamScores,
  totalsOf,
  type ComboPart,
  type MetricGoal,
  type PointsDay,
  type ProofStatus,
  type TeamScore,
  type Totals,
} from "./rules";
import { PROOF_BUCKET, type Challenge, type ParticipantRow } from "./server";

export interface PlayerView {
  user_id: string;
  name: string;
  avatar: string | null;
  level: number;
  is_me: boolean;
  status: ParticipantRow["status"];
  /** Total so far (standard challenges); with several measures, the combined score. */
  value: number | null;
  /** Several measures: the player's result in each. */
  parts: ComboPart[] | null;
  /** 0..1 for progress bars. */
  share: number;
  place: number | null;
  won: boolean;
  proof_status: ProofStatus;
  proof_type: "photo" | "video" | null;
  proof_note: string | null;
  proof_at: string | null;
  proof_url: string | null;
  votes: Array<{ voter: string; approve: boolean; comment: string | null; mine: boolean }>;
  my_vote: boolean | null;
  /** 1 or 2 in a team challenge. */
  team: 1 | 2 | null;
}

export interface ChallengeView {
  c: Challenge;
  me: ParticipantRow;
  /** People who accepted, best first. */
  players: PlayerView[];
  /** Invited, declined, left. */
  others: PlayerView[];
  author: string;
  days: number;
  /** 1-based day of the challenge today (0 before it starts). */
  day: number;
  /** Days still to play, today included. */
  daysLeft: number;
  started: boolean;
  ended: boolean;
  /** Approvals a proof needs. */
  needed: number;
  /** Measures of a standard challenge (one, or several in a «многоборье»). */
  goals: MetricGoal[];
  /** Several measures at once. */
  combo: boolean;
  /** The viewer created it. */
  mine: boolean;
  /** Team challenges: both teams' scores so far (or final), with bar shares. */
  teams: Array<TeamScore & { share: number }> | null;
  /** My team in a team challenge. */
  myTeam: 1 | 2 | null;
}

/**
 * Everything the "Люди" pages show about challenges: names, live totals, places, proofs.
 * `admin` reads other players' day totals (only for challenges this person is in).
 */
export async function buildViews(
  supabase: SupabaseClient,
  admin: SupabaseClient | null,
  userId: string,
  challenges: Challenge[],
  opts: { nowMs: number; proofUrls?: boolean },
): Promise<ChallengeView[]> {
  if (!challenges.length) return [];
  const people = await loadPeople(supabase);

  // Names of participants who are no longer group mates.
  const unknown = [...new Set(challenges.flatMap((c) => c.participants.map((p) => p.user_id)))].filter((id) => !people.has(id));
  if (unknown.length && admin) {
    const { data } = await admin.from("profiles").select("id, display_name, avatar").in("id", unknown);
    for (const p of data ?? []) {
      const avatar = (p.avatar as string | null) ?? null;
      people.set(p.id as string, { name: (p.display_name as string) || "Участник", avatar: isPhotoAvatar(avatar) ? null : avatar, level: 1 });
    }
  }

  // Live totals for open standard challenges: one query for all of them.
  const live = challenges.filter((c) => c.kind === "metric" && (c.status === "active" || c.status === "pending"));
  const liveDays = new Map<string, PointsDay[]>();
  if (live.length && admin) {
    const ids = [...new Set(live.flatMap((c) => c.participants.filter((p) => p.status === "accepted").map((p) => p.user_id)))];
    const from = live.reduce((m, c) => (c.start_date < m ? c.start_date : m), live[0].start_date);
    const to = live.reduce((m, c) => (c.end_date > m ? c.end_date : m), live[0].end_date);
    if (ids.length) {
      const { data } = await admin.from("daily_points").select("user_id, date, points, goal, facts").in("user_id", ids).gte("date", from).lte("date", to);
      for (const r of data ?? []) {
        const list = liveDays.get(r.user_id as string) ?? [];
        list.push({ date: r.date as string, points: Number(r.points), goal: Number(r.goal), facts: r.facts as PointsDay["facts"] });
        liveDays.set(r.user_id as string, list);
      }
    }
  }

  // Signed links to proofs (detail page only); storage policies check membership.
  const urls = new Map<string, string>();
  if (opts.proofUrls) {
    const paths = challenges.flatMap((c) => c.participants.filter((p) => p.proof_path && p.status === "accepted").map((p) => p.proof_path as string));
    if (paths.length) {
      const { data } = await supabase.storage.from(PROOF_BUCKET).createSignedUrls(paths, 3600);
      for (const s of data ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
    }
  }

  const views: ChallengeView[] = [];
  for (const c of challenges) {
    const me = c.participants.find((p) => p.user_id === userId);
    if (!me) continue;
    const today = localDate(c.timezone, new Date(opts.nowMs));
    const days = challengeDays(c.start_date, c.end_date);
    const started = today >= c.start_date;
    const ended = today > c.end_date;
    const day = !started ? 0 : ended ? days : daysBetween(c.start_date, today) + 1;
    const accepted = c.participants.filter((p) => p.status === "accepted");

    const goals = c.kind === "metric" ? goalsOf(c) : [];
    const combo = c.kind === "metric" && isCombo(c);
    let values = new Map<string, number>();
    let parts: Map<string, ComboPart[]> | null = null;
    if (goals.length) {
      if (c.status === "finished" && !combo) {
        for (const p of accepted) values.set(p.user_id, Number(p.final_value ?? 0));
      } else {
        // Live totals, or the final ones a finished «многоборье» kept by measure.
        const totals = new Map<string, Totals>();
        for (const p of accepted) {
          totals.set(
            p.user_id,
            c.status === "finished"
              ? (c.result.totals?.[p.user_id] ?? {})
              : totalsOf(goals.map((g) => g.metric), liveDays.get(p.user_id) ?? [], c.start_date, c.end_date),
          );
        }
        ({ values, parts } = challengeValues(c, totals));
        if (c.status === "finished") for (const p of accepted) values.set(p.user_id, Number(p.final_value ?? values.get(p.user_id) ?? 0));
      }
    }
    const standings = c.kind === "metric" ? metricStandings(c.mode, c.target, values) : [];
    const placeOf = new Map(standings.map((s) => [s.user_id, s]));
    const barShares = shares(standings.map((s) => s.value), c.mode === "target" ? c.target : null);
    const shareOf = new Map(standings.map((s, i) => [s.user_id, barShares[i]]));

    const view = (p: ParticipantRow): PlayerView => {
      const who = people.get(p.user_id);
      const st = placeOf.get(p.user_id);
      const votes = c.votes.filter((v) => v.subject_id === p.user_id);
      return {
        user_id: p.user_id,
        name: who?.name ?? "Участник",
        avatar: who?.avatar ?? null,
        level: who?.level ?? 1,
        is_me: p.user_id === userId,
        status: p.status,
        value: c.kind === "metric" ? (values.get(p.user_id) ?? null) : null,
        parts: parts?.get(p.user_id) ?? null,
        share: shareOf.get(p.user_id) ?? (p.proof_status === "approved" ? 1 : 0),
        place: c.status === "finished" ? p.place : (st?.place ?? null),
        won: c.status === "finished" ? Boolean(p.won) : false,
        proof_status: p.proof_status,
        proof_type: p.proof_type,
        proof_note: p.proof_note,
        proof_at: p.proof_at,
        proof_url: p.proof_path ? (urls.get(p.proof_path) ?? null) : null,
        votes: votes.map((v) => ({ voter: people.get(v.voter_id)?.name ?? "Участник", approve: v.approve, comment: v.comment, mine: v.voter_id === userId })),
        my_vote: votes.find((v) => v.voter_id === userId)?.approve ?? null,
        team: p.team,
      };
    };

    const players = accepted.map(view);
    if (c.kind === "metric") players.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    else {
      const rank: Record<ProofStatus, number> = { approved: 0, pending: 1, none: 2, rejected: 3 };
      players.sort((a, b) => rank[a.proof_status] - rank[b.proof_status]);
    }
    const order: Record<ParticipantRow["status"], number> = { accepted: 0, invited: 1, declined: 2, left: 3 };
    const others = c.participants
      .filter((p) => p.status !== "accepted")
      .sort((a, b) => order[a.status] - order[b.status])
      .map(view);

    let teams: ChallengeView["teams"] = null;
    if (c.teams && c.kind === "metric") {
      const { scores } = teamScores(c.teams, values, new Map(c.participants.map((p) => [p.user_id, p.team])));
      const teamShares = shares(scores.map((t) => t.avg), null);
      // Before the end nobody has won yet; after it, the stored result decides.
      const final = c.status === "finished" ? (c.result.winning_team ?? null) : null;
      teams = scores.map((t, i) => ({ ...t, won: c.status === "finished" ? t.team === final : false, share: teamShares[i] }));
    }

    views.push({
      c,
      me,
      players,
      others,
      author: c.created_by === userId ? "Вы" : (people.get(c.created_by)?.name ?? "Участник"),
      days,
      day,
      daysLeft: ended ? 0 : started ? daysBetween(today, c.end_date) + 1 : days,
      started,
      ended,
      needed: approvalsNeeded(Math.max(0, accepted.length - 1)),
      goals,
      combo,
      mine: c.created_by === userId,
      teams,
      myTeam: me.team,
    });
  }
  return views;
}

/** "до 17 декабря", "завтра последний день" and the like, for cards. */
export function timeLeftText(v: ChallengeView): string {
  const { c } = v;
  if (c.status === "finished") return "Итоги подведены";
  if (c.status === "cancelled") return "Отменён";
  if (v.ended) return "Подводим итоги";
  if (!v.started) return "Начнётся завтра";
  if (v.daysLeft <= 1) return "Сегодня последний день";
  return `Ещё ${v.daysLeft} ${plural(v.daysLeft, ["день", "дня", "дней"])}`;
}
