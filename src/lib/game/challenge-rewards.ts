/**
 * Rewards for challenges: bonus XP for taking part and for winning, and the numbers the
 * challenge awards count. Pure. Only finished challenges with at least two players count,
 * so nobody can farm XP by challenging themselves.
 */

export interface ChallengeOutcome {
  id: string;
  kind: "metric" | "custom";
  mode: "most" | "target";
  teams: boolean;
  /** Accepted players when it ended. */
  players: number;
  won: boolean;
  /** Local date the challenge was summed up. */
  date: string;
}

export const CHALLENGE_XP = {
  played: 20,
  win: 80,
  /** Extra for each opponent beyond the first in a "who does most" challenge. */
  perExtraOpponent: 20,
  winMax: 160,
  target: 60,
  team: 60,
  custom: 60,
} as const;

/** Bonus XP one challenge brought (0 when it does not count). */
export function challengeXp(o: Pick<ChallengeOutcome, "kind" | "mode" | "teams" | "players" | "won">): number {
  if (o.players < 2) return 0;
  let xp = CHALLENGE_XP.played;
  if (!o.won) return xp;
  if (o.kind === "custom") xp += CHALLENGE_XP.custom;
  else if (o.teams) xp += CHALLENGE_XP.team;
  else if (o.mode === "target") xp += CHALLENGE_XP.target;
  else xp += Math.min(CHALLENGE_XP.winMax, CHALLENGE_XP.win + CHALLENGE_XP.perExtraOpponent * Math.max(0, o.players - 2));
  return xp;
}

export interface ChallengeTotals {
  xp: number;
  played: number;
  wins: number;
  teamWins: number;
  customDone: number;
}

export function challengeTotals(list: ChallengeOutcome[]): ChallengeTotals {
  const counted = list.filter((o) => o.players >= 2);
  return {
    xp: counted.reduce((s, o) => s + challengeXp(o), 0),
    played: counted.length,
    wins: counted.filter((o) => o.won && o.kind === "metric" && !o.teams).length,
    teamWins: counted.filter((o) => o.won && o.teams).length,
    customDone: counted.filter((o) => o.won && o.kind === "custom").length,
  };
}

/** Per-day counts for the awards and bonus XP by day for the level history. */
export function challengeDays(list: ChallengeOutcome[]): Map<string, ChallengeTotals> {
  const out = new Map<string, ChallengeTotals>();
  for (const o of list) {
    if (o.players < 2) continue;
    const t = out.get(o.date) ?? { xp: 0, played: 0, wins: 0, teamWins: 0, customDone: 0 };
    t.xp += challengeXp(o);
    t.played += 1;
    if (o.won && o.kind === "metric" && !o.teams) t.wins += 1;
    if (o.won && o.teams) t.teamWins += 1;
    if (o.won && o.kind === "custom") t.customDone += 1;
    out.set(o.date, t);
  }
  return out;
}
