import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChallengeOutcome } from "../game/challenge-rewards";
import { localDate } from "../utils/dates";

/**
 * Finished challenges a person played, for bonus XP and the challenge awards. Works with the
 * admin client (the game engine) and with the person's own session (members can read them).
 */
export async function loadChallengeOutcomes(db: SupabaseClient, userId: string, timezone: string): Promise<ChallengeOutcome[]> {
  const { data: mine, error } = await db
    .from("challenge_participants")
    .select("challenge_id, won, challenges!inner(kind, mode, teams, status, finished_at)")
    .eq("user_id", userId)
    .eq("status", "accepted")
    .eq("challenges.status", "finished");
  if (error) throw new Error(`challenge outcomes: ${error.message}`);
  const rows = (mine ?? []) as unknown as Array<{
    challenge_id: string;
    won: boolean | null;
    challenges: { kind: string; mode: string; teams: unknown; finished_at: string | null } | Array<{ kind: string; mode: string; teams: unknown; finished_at: string | null }>;
  }>;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.challenge_id);
  const { data: all } = await db.from("challenge_participants").select("challenge_id").in("challenge_id", ids).eq("status", "accepted");
  const players = new Map<string, number>();
  for (const p of all ?? []) players.set(p.challenge_id as string, (players.get(p.challenge_id as string) ?? 0) + 1);
  return rows.map((r) => {
    const c = Array.isArray(r.challenges) ? r.challenges[0] : r.challenges;
    return {
      id: r.challenge_id,
      kind: c?.kind === "custom" ? "custom" : "metric",
      mode: c?.mode === "target" ? "target" : "most",
      teams: Array.isArray(c?.teams) && c.teams.length === 2,
      players: players.get(r.challenge_id) ?? 1,
      won: r.won === true,
      date: c?.finished_at ? localDate(timezone, new Date(c.finished_at)) : localDate(timezone),
    };
  });
}
