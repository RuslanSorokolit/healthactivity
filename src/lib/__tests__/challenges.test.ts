import { describe, expect, it } from "vitest";
import {
  approvalsNeeded,
  teamScores,
  autoTitle,
  dayValue,
  defaultTarget,
  everyoneDone,
  metricStandings,
  settleDue,
  shares,
  totalOf,
  voteOutcome,
  type PointsDay,
} from "../challenges/rules";

const day = (date: string, points: number, facts: PointsDay["facts"], goal = 100): PointsDay => ({ date, points, goal, facts });

describe("challenge rules", () => {
  it("reads one day's value for every metric", () => {
    const d = day("2026-12-10", 120, { steps: 9000, active_min: 45, workouts: 1, sleep_min: 430 });
    expect(dayValue("steps", d)).toBe(9000);
    expect(dayValue("active_min", d)).toBe(45);
    expect(dayValue("workouts", d)).toBe(1);
    expect(dayValue("points", d)).toBe(120);
    expect(dayValue("norm_days", d)).toBe(1);
    expect(dayValue("sleep7", d)).toBe(1);
    expect(dayValue("sleep7", day("2026-12-10", 50, { sleep_min: 400 }))).toBe(0);
    expect(dayValue("norm_days", day("2026-12-10", 50, null))).toBe(0);
    expect(dayValue("steps", day("2026-12-10", 0, null))).toBe(0);
  });

  it("sums only the challenge period", () => {
    const days = [day("2026-12-09", 10, { steps: 1000 }), day("2026-12-10", 10, { steps: 2000 }), day("2026-12-11", 10, { steps: 4000 })];
    expect(totalOf("steps", days, "2026-12-10", "2026-12-11")).toBe(6000);
  });

  it("suggests round targets and titles", () => {
    expect(defaultTarget("steps", 7)).toBe(70_000);
    expect(defaultTarget("workouts", 7)).toBe(4);
    expect(defaultTarget("sleep7", 7)).toBe(5);
    expect(autoTitle("steps", "most", null, 7)).toBe("Кто сделает больше шагов за неделю");
    expect(autoTitle("steps", "target", 70_000, 7).replace(/[\u00a0\u202f]/g, " ")).toBe("70 000 шагов за неделю");
  });

  it("ranks with shared places and picks winners", () => {
    const most = metricStandings("most", null, new Map([["a", 50_000], ["b", 62_000], ["c", 62_000]]));
    expect(most.map((s) => [s.user_id, s.place, s.won])).toEqual([
      ["b", 1, true],
      ["c", 1, true],
      ["a", 3, false],
    ]);
    expect(metricStandings("most", null, new Map([["a", 0], ["b", 0]])).some((s) => s.won)).toBe(false);
    const target = metricStandings("target", 60_000, new Map([["a", 50_000], ["b", 62_000]]));
    expect(target.find((s) => s.user_id === "b")?.won).toBe(true);
    expect(target.find((s) => s.user_id === "a")?.won).toBe(false);
  });

  it("decides proofs by the others' votes", () => {
    expect(approvalsNeeded(1)).toBe(1);
    expect(approvalsNeeded(3)).toBe(2);
    expect(voteOutcome(1, 1, 0)).toBe("approved");
    expect(voteOutcome(1, 0, 1)).toBe("rejected");
    expect(voteOutcome(3, 1, 1)).toBe("pending");
    expect(voteOutcome(3, 0, 2)).toBe("rejected");
    expect(voteOutcome(4, 2, 2)).toBe("approved");
  });

  it("waits for the last day's data before summing up", () => {
    const tz = "Asia/Kuala_Lumpur";
    // 2026-12-11 11:00 local: too early; 12:30: due.
    expect(settleDue("2026-12-10", tz, Date.parse("2026-12-11T03:00:00Z"))).toBe(false);
    expect(settleDue("2026-12-10", tz, Date.parse("2026-12-11T04:30:00Z"))).toBe(true);
    expect(settleDue("2026-12-10", tz, Date.parse("2026-12-12T00:30:00Z"))).toBe(true);
  });

  it("ends early when everyone is done", () => {
    expect(everyoneDone("metric", "target", 100, [{ value: 120, proof_status: "none" }, { value: 101, proof_status: "none" }])).toBe(true);
    expect(everyoneDone("metric", "most", null, [{ value: 120, proof_status: "none" }])).toBe(false);
    expect(everyoneDone("custom", "most", null, [{ proof_status: "approved" }, { proof_status: "rejected" }])).toBe(true);
    expect(everyoneDone("custom", "most", null, [{ proof_status: "approved" }, { proof_status: "pending" }])).toBe(false);
  });

  it("scales bars to the leader or the target", () => {
    expect(shares([50, 100], null)).toEqual([0.5, 1]);
    expect(shares([50, 100], 200)).toEqual([0.25, 0.5]);
  });
});

describe("team challenges", () => {
  const teams = [
    { name: "Семья", emoji: "🏡" },
    { name: "Друзья", emoji: "🤝" },
  ];
  it("compares the average per member, so team size does not matter", () => {
    const values = new Map([["a", 9000], ["b", 11000], ["c", 12000]]);
    const teamOf = new Map<string, number | null>([["a", 1], ["b", 1], ["c", 2]]);
    const { scores, winner } = teamScores(teams, values, teamOf);
    expect(scores.map((s) => [s.members, s.total, s.avg])).toEqual([[2, 20000, 10000], [1, 12000, 12000]]);
    expect(winner).toBe(2);
    expect(scores[1].won).toBe(true);
  });
  it("is a draw on equal averages, and an empty team cannot win", () => {
    expect(teamScores(teams, new Map([["a", 5], ["c", 5]]), new Map([["a", 1], ["c", 2]])).winner).toBeNull();
    expect(teamScores(teams, new Map([["a", 5]]), new Map([["a", 1]])).winner).toBeNull();
  });
});
