import { describe, expect, it } from "vitest";
import { challengeValues, comboScores, comboTitle, goalsOf, listMetrics, metricStandings, parseGoals, teamScores, totalsOf, type PointsDay, type Totals } from "../challenges/rules";
import { reminderFor } from "../challenges/reminders";

const totals = (rows: Record<string, Totals>) => new Map(Object.entries(rows));

describe("several measures in one challenge", () => {
  it("gives the leader of each measure 100 points and the rest a share", () => {
    const r = comboScores(
      "most",
      [
        { metric: "steps", target: null },
        { metric: "workouts", target: null },
        { metric: "sleep7", target: null },
      ],
      totals({ me: { steps: 60_000, workouts: 2, sleep7: 5 }, liza: { steps: 50_000, workouts: 4, sleep7: 3 } }),
    );
    expect(r.get("me")!.parts.map((p) => p.score)).toEqual([100, 50, 100]);
    expect(r.get("liza")!.parts.map((p) => p.score)).toEqual([83, 100, 60]);
    expect(r.get("me")!.score).toBe(250);
    expect(r.get("liza")!.score).toBe(243);
    expect(r.get("me")!.parts[0].lead).toBe(true);
    expect(r.get("liza")!.parts[1].lead).toBe(true);
  });

  it("gives nobody points in a measure where nobody has anything", () => {
    const r = comboScores("most", [{ metric: "steps", target: null }, { metric: "workouts", target: null }], totals({ a: { steps: 1000 }, b: { steps: 500 } }));
    expect(r.get("a")!.score).toBe(100);
    expect(r.get("b")!.score).toBe(50);
    expect(r.get("a")!.parts[1].lead).toBe(false);
  });

  it("counts 'reach every goal' as % of goals, 100 only when all are reached", () => {
    const goals = [
      { metric: "steps" as const, target: 70_000 },
      { metric: "workouts" as const, target: 3 },
    ];
    const r = comboScores("target", goals, totals({ a: { steps: 80_000, workouts: 3 }, b: { steps: 69_999, workouts: 10 }, c: { steps: 35_000, workouts: 0 } }));
    expect(r.get("a")!.score).toBe(100);
    expect(r.get("b")!.score).toBe(99);
    expect(r.get("c")!.score).toBe(25);
    const st = metricStandings("target", 100, new Map([...r].map(([id, x]) => [id, x.score])));
    expect(st.filter((s) => s.won).map((s) => s.user_id)).toEqual(["a"]);
  });

  it("ranks with the combined score and keeps one measure as before", () => {
    const t = totals({ a: { steps: 1000, workouts: 1 }, b: { steps: 2000, workouts: 0 } });
    const single = challengeValues({ mode: "most", metric: "steps", target: null, metrics: null }, t);
    expect(single.parts).toBeNull();
    expect(single.values.get("b")).toBe(2000);
    const combo = challengeValues({ mode: "most", metric: "steps", target: null, metrics: [{ metric: "steps", target: null }, { metric: "workouts", target: null }] }, t);
    expect(combo.values.get("a")).toBe(150);
    expect(combo.values.get("b")).toBe(100);
    const st = metricStandings("most", null, combo.values);
    expect(st[0]).toMatchObject({ user_id: "a", won: true });
  });

  it("works for teams: average combined score per member", () => {
    const { values } = challengeValues(
      { mode: "most", metric: "steps", target: null, metrics: [{ metric: "steps", target: null }, { metric: "sleep7", target: null }] },
      totals({ a: { steps: 100, sleep7: 1 }, b: { steps: 50, sleep7: 2 }, c: { steps: 100, sleep7: 2 } }),
    );
    const { winner } = teamScores([{ name: "A", emoji: "🔵" }, { name: "B", emoji: "🔴" }], values, new Map([["a", 1], ["b", 1], ["c", 2]]));
    expect(winner).toBe(2);
  });

  it("reads and lists the measures", () => {
    expect(parseGoals([{ metric: "steps", target: 7000 }, { metric: "workouts" }, { metric: "nope" }, { metric: "steps" }])).toEqual([
      { metric: "steps", target: 7000 },
      { metric: "workouts", target: null },
    ]);
    expect(parseGoals([{ metric: "steps" }])).toBeNull();
    expect(parseGoals(null)).toBeNull();
    expect(goalsOf({ metric: "steps", target: 5, metrics: null })).toEqual([{ metric: "steps", target: 5 }]);
    expect(listMetrics(["steps", "workouts", "sleep7"])).toBe("шаги, тренировки и сон от 7 часов");
    expect(comboTitle(["steps", "workouts"], "most", 7)).toBe("Многоборье за неделю: шаги и тренировки");
    expect(comboTitle(["steps", "workouts"], "target", 14)).toBe("Все цели за 2 недели: шаги и тренировки");
    expect(comboTitle(["steps", "active_min", "workouts", "points", "norm_days", "sleep7"], "most", 30).length).toBeLessThanOrEqual(80);
  });

  it("sums every measure over the challenge days", () => {
    const days: PointsDay[] = [
      { date: "2026-12-10", points: 120, goal: 100, facts: { steps: 9000, workouts: 1, sleep_min: 430 } },
      { date: "2026-12-11", points: 80, goal: 100, facts: { steps: 4000, workouts: 0, sleep_min: 300 } },
    ];
    expect(totalsOf(["steps", "workouts", "sleep7", "norm_days"], days, "2026-12-10", "2026-12-11")).toEqual({ steps: 13_000, workouts: 1, sleep7: 1, norm_days: 1 });
  });

  it("reminds on the last day what is left of each goal", () => {
    const r = reminderFor({
      slot: "afternoon",
      today: "2026-12-17",
      createdOn: "2026-12-11",
      status: "active",
      kind: "metric",
      metric: "steps",
      mode: "target",
      target: 100,
      teams: false,
      endDate: "2026-12-17",
      authorName: "Liza",
      me: { status: "accepted", proof_status: "none", value: 80, isAuthor: false },
      values: [80, 100],
      goals: [
        { metric: "steps", target: 70_000, value: 58_000 },
        { metric: "workouts", target: 3, value: 2 },
        { metric: "sleep7", target: 5, value: 6 },
      ],
    });
    expect(r?.kind).toBe("last_day_target");
    expect(r && "left" in r ? r.left.replace(/\s/g, " ") : null).toBe("12 000 шагов и 1 тренировка");
  });
});
