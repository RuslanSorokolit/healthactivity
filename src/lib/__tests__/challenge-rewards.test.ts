import { describe, expect, it } from "vitest";
import { challengeTotals, challengeXp, type ChallengeOutcome } from "../game/challenge-rewards";
import { evaluateAwards } from "../game/awards";
import { emptyFacts, type PointsRow } from "../game/types";
import { reminderFor, type ReminderInput } from "../challenges/reminders";
import { reminderMessage, resultMessage } from "../push/texts";

const o = (v: Partial<ChallengeOutcome>): ChallengeOutcome => ({ id: "x", kind: "metric", mode: "most", teams: false, players: 2, won: false, date: "2026-12-05", ...v });

describe("challenge XP", () => {
  it("pays for taking part and more for winning; solo challenges count for nothing", () => {
    expect(challengeXp(o({ players: 1, won: true }))).toBe(0);
    expect(challengeXp(o({}))).toBe(20);
    expect(challengeXp(o({ won: true }))).toBe(100);
    expect(challengeXp(o({ won: true, players: 4 }))).toBe(140);
    expect(challengeXp(o({ won: true, players: 20 }))).toBe(180);
    expect(challengeXp(o({ won: true, mode: "target" }))).toBe(80);
    expect(challengeXp(o({ won: true, teams: true }))).toBe(80);
    expect(challengeXp(o({ won: true, kind: "custom" }))).toBe(80);
  });

  it("sums totals and feeds the challenge awards and level history", () => {
    const list = [o({ won: true }), o({ id: "b", won: true, teams: true, date: "2026-12-06" }), o({ id: "c", kind: "custom", won: true, date: "2026-12-06" }), o({ id: "d", players: 1, won: true })];
    expect(challengeTotals(list)).toEqual({ xp: 260, played: 3, wins: 1, teamWins: 1, customDone: 1 });
    const rows: PointsRow[] = ["2026-12-05", "2026-12-06", "2026-12-07"].map((date) => ({ date, points: 0, goal: 100, facts: emptyFacts(date) }));
    const awards = new Map(evaluateAwards({ rows, streakRun: new Map(), weightGoal: null, challenges: list }).map((a) => [a.def.code, a]));
    expect(awards.get("challenge_wins")!.earned).toEqual([{ tier: 1, date: "2026-12-05" }]);
    expect(awards.get("team_wins")!.earned).toEqual([{ tier: 1, date: "2026-12-06" }]);
    expect(awards.get("custom_done")!.tier).toBe(1);
    expect(awards.get("challenges_played")!.earned).toEqual([{ tier: 1, date: "2026-12-06" }]);
  });

  it("adds XP to the result notification", () => {
    const m = resultMessage({ id: "1", title: "Шаги", kind: "metric", mode: "most" }, { won: true, xp: 100 }, []);
    expect(m.body).toBe("🏆 Вы победили! +100 XP");
  });
});

describe("challenge reminders", () => {
  const base: ReminderInput = {
    slot: "afternoon",
    today: "2026-12-11",
    createdOn: "2026-12-05",
    status: "active",
    kind: "metric",
    metric: "steps",
    mode: "most",
    target: null,
    teams: false,
    endDate: "2026-12-11",
    authorName: "Руслан",
    me: { status: "accepted", proof_status: "none", value: 50_000, isAuthor: false },
    values: [50_000, 61_000, 40_000],
  };

  it("on the last afternoon tells the place, or that the person leads", () => {
    expect(reminderFor(base)).toEqual({ kind: "last_day_behind", place: 2, players: 3 });
    expect(reminderFor({ ...base, values: [50_000, 40_000] })).toEqual({ kind: "last_day_lead" });
    expect(reminderFor({ ...base, endDate: "2026-12-12" })).toBeNull();
    expect(reminderFor({ ...base, slot: "evening" })).toBeNull();
    expect(reminderFor({ ...base, mode: "target", target: 70_000 })).toEqual({ kind: "last_day_target", left: "20\u00a0000 шагов" });
    expect(reminderFor({ ...base, mode: "target", target: 40_000 })).toBeNull();
  });

  it("reminds about a proof and an unanswered invitation once", () => {
    const custom = { ...base, kind: "custom" as const, metric: null, endDate: "2026-12-12" };
    expect(reminderFor(custom)).toEqual({ kind: "proof", endsToday: false });
    expect(reminderFor({ ...custom, me: { ...custom.me, proof_status: "pending" } })).toBeNull();
    const invited = { ...base, slot: "evening" as const, status: "pending" as const, createdOn: "2026-12-10", me: { ...base.me, status: "invited" } };
    expect(reminderFor(invited)).toEqual({ kind: "invite", from: "Руслан" });
    expect(reminderFor({ ...invited, createdOn: "2026-12-09" })).toBeNull();
    const msg = reminderMessage({ id: "1", title: "Шаги" }, { kind: "last_day_behind", place: 2, players: 3 });
    expect(msg.body).toContain("2-м месте из 3");
    expect(msg.kind).toBe("challenges");
  });
});
