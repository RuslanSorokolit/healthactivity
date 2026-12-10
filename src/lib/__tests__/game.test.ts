import { describe, expect, it } from "vitest";
import { dayPoints, DAY_NORM, REST_DAY_NORM, pointsTips } from "../game/points";
import { levelFor, xpForLevel, levelTitle } from "../game/levels";
import { computeStreak, runLengths } from "../game/streaks";
import { evaluateAwards } from "../game/awards";
import { freshRecords, personalRecords } from "../game/records";
import { buildFacts } from "../game/facts";
import { mergeDays } from "../data/days";
import { emptyFacts, type DayFacts, type PointsRow } from "../game/types";
import { addDays, plural, weekStart, weekdayIndex } from "../utils/dates";

const facts = (date: string, f: Partial<DayFacts> = {}): DayFacts => ({ ...emptyFacts(date), ...f });

function rowsFrom(start: string, list: Array<Partial<DayFacts>>): PointsRow[] {
  return list.map((f, i) => {
    const date = addDays(start, i);
    const fx = facts(date, f);
    const p = dayPoints(fx);
    return { date, points: p.points, goal: p.goal, facts: fx };
  });
}

describe("dates", () => {
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-12-10")).toBe("2026-12-07"); // Thursday
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07"); // Sunday
    expect(weekdayIndex("2026-12-13")).toBe(6);
  });
  it("picks Russian plural forms", () => {
    const f: [string, string, string] = ["день", "дня", "дней"];
    expect([1, 2, 5, 11, 21, 22, 25, 112].map((n) => plural(n, f))).toEqual(["день", "дня", "дней", "дней", "день", "дня", "дней", "дней"]);
  });
});

describe("points", () => {
  it("gives about 100 for a solid day and caps every part", () => {
    const p = dayPoints(facts("2026-12-10", { steps: 8000, step_goal: 8000, active_min: 30, sleep_min: 430, tasks_done: 2, tasks_total: 4, checkin: true }));
    expect(p.points).toBe(30 + 30 + 25 + 10 + 5);
    expect(p.goal).toBe(DAY_NORM);

    const max = dayPoints(
      facts("2026-12-10", {
        steps: 50000, step_goal: 8000, active_min: 300, workouts: 3, workout_min: 120, sleep_min: 600,
        tasks_done: 4, tasks_total: 4, meals: 6, protein_g: 150, protein_target: 140, checkin: true, weight_kg: 80,
        focus_min: 90, brain_test: true,
      }),
    );
    expect(max.points).toBe(210);
  });

  it("measures steps against a clamped personal goal", () => {
    // A tiny goal is raised to 5 000, so it can't be gamed.
    expect(dayPoints(facts("d", { steps: 5000, step_goal: 1000 })).parts[0].points).toBe(30);
    expect(dayPoints(facts("d", { steps: 4000 })).parts[0].points).toBe(15); // default goal 8 000
  });

  it("scales sleep between 5 and 7 hours", () => {
    const sleep = (m: number) => dayPoints(facts("d", { sleep_min: m })).parts.find((p) => p.key === "sleep")!.points;
    expect(sleep(290)).toBe(0);
    expect(sleep(360)).toBe(10);
    expect(sleep(420)).toBe(25);
  });

  it("lowers the norm on a planned rest day", () => {
    expect(dayPoints(facts("d", { rest_day: true })).goal).toBe(REST_DAY_NORM);
  });

  it("suggests ways to earn more", () => {
    const tips = pointsTips(dayPoints(facts("d", { tasks_total: 4 })));
    expect(tips.map((t) => t.key)).toContain("checkin");
    expect(tips.map((t) => t.key)).toContain("tasks");
  });
});

describe("levels", () => {
  it("grows the cost of each level", () => {
    expect(levelFor(0).level).toBe(1);
    expect(levelFor(299).level).toBe(1);
    expect(levelFor(300).level).toBe(2);
    expect(xpForLevel(5)).toBe(300 + 450 + 600 + 750);
    const l = levelFor(xpForLevel(5) + 450);
    expect(l.level).toBe(5);
    expect(l.progress).toBeCloseTo(0.5);
    expect(levelTitle(1)).toBe("Новичок");
    expect(levelTitle(10)).toBe("Железный");
  });
});

describe("streaks", () => {
  const day = (date: string, points: number) => ({ date, points, goal: 100 });

  it("counts consecutive days and keeps today pending", () => {
    const rows = [day("2026-12-07", 120), day("2026-12-08", 100), day("2026-12-09", 101), day("2026-12-10", 40)];
    const s = computeStreak(rows, "2026-12-10");
    expect(s.current).toBe(3);
    expect(s.todayDone).toBe(false);
    expect(s.startedOn).toBe("2026-12-07");
  });

  it("covers one missed day per week with a freeze", () => {
    // Mon..Wed done, Thu missed (freeze), Fri done, Sat missed (no freeze left) → reset.
    const rows = [day("2026-12-07", 110), day("2026-12-08", 110), day("2026-12-09", 110), day("2026-12-10", 10), day("2026-12-11", 110)];
    const s = computeStreak(rows, "2026-12-11");
    expect(s.current).toBe(4);
    expect(s.freezes).toEqual(["2026-12-10"]);
    expect(s.freezeAvailable).toBe(false);

    const s2 = computeStreak([...rows, day("2026-12-12", 0), day("2026-12-13", 120)], "2026-12-13");
    expect(s2.current).toBe(1);
    expect(s2.best).toBe(4);
  });

  it("gives a new week a new freeze", () => {
    const rows = [day("2026-12-12", 110), day("2026-12-13", 0), day("2026-12-14", 0), day("2026-12-15", 110)];
    // Sunday missed (week of 7 Dec), Monday missed (week of 14 Dec): both frozen.
    const s = computeStreak(rows, "2026-12-15");
    expect(s.current).toBe(2);
    expect(s.freezes).toEqual(["2026-12-13", "2026-12-14"]);
  });

  it("measures plain runs", () => {
    const dates = ["a", "b", "c"].map((_, i) => addDays("2026-12-01", i));
    expect(runLengths(dates, (_d, i) => i !== 1)).toEqual([1, 0, 1]);
    expect(runLengths(["2026-12-01", "2026-12-03"], () => true)).toEqual([1, 1]);
  });
});

describe("awards", () => {
  it("earns tiers on the exact day and reports progress", () => {
    const list = Array.from({ length: 10 }, (_, i) => ({ steps: i === 4 ? 16000 : 9000, step_goal: 8000, sleep_min: 430, meals: 2, checkin: true }));
    const rows = rowsFrom("2026-12-01", list);
    const streak = computeStreak(rows, rows.at(-1)!.date);
    const awards = evaluateAwards({ rows, streakRun: streak.runByDate, weightGoal: null });
    const by = (c: string) => awards.find((a) => a.def.code === c)!;

    expect(by("start").tier).toBe(1);
    expect(by("steps_day").earned).toEqual([
      { tier: 1, date: "2026-12-05" },
      { tier: 2, date: "2026-12-05" },
    ]);
    expect(by("step_goal_run").earned[0]).toEqual({ tier: 1, date: "2026-12-05" });
    expect(by("sleep_run").tier).toBe(2); // 10 nights ≥ 7 of 21
    expect(by("food_diary").earned[0].date).toBe("2026-12-07");
    expect(by("checkins").value).toBe(10);
    expect(by("checkins").next).toBe(30);
  });

  it("counts weight lost only toward a goal to lose", () => {
    const rows = rowsFrom("2026-12-01", [{ weight_kg: 90 }, {}, { weight_kg: 89 }, {}, { weight_kg: 88.5 }, { weight_kg: 88 }]);
    const lose = evaluateAwards({ rows, streakRun: new Map(), weightGoal: { start: 90, target: 80 } }).find((a) => a.def.code === "weight_loss")!;
    expect(lose.value).toBeCloseTo(1.5); // mean of the last three weigh-ins: 88.5
    expect(lose.tier).toBe(1);
    const gain = evaluateAwards({ rows, streakRun: new Map(), weightGoal: { start: 70, target: 75 } }).find((a) => a.def.code === "weight_loss")!;
    expect(gain.value).toBe(0);
  });

  it("detects weekends with workouts on both days", () => {
    // 2026-12-12 is Saturday.
    const rows = rowsFrom("2026-12-11", [{ workouts: 1 }, { workouts: 1 }, { workouts: 1 }]);
    const w = evaluateAwards({ rows, streakRun: new Map(), weightGoal: null }).find((a) => a.def.code === "weekend")!;
    expect(w.value).toBe(1);
  });
});

describe("records", () => {
  it("finds bests and only announces records after two weeks of history", () => {
    const list = Array.from({ length: 20 }, (_, i) => ({ steps: i === 19 ? 20000 : 8000 + i * 10 }));
    const rows = rowsFrom("2026-11-21", list);
    const today = rows.at(-1)!.date;
    const recs = personalRecords(rows, today, { best: 0, bestDate: null });
    expect(recs.find((r) => r.key === "steps")).toMatchObject({ value: 20000, date: today });
    const fresh = freshRecords(rows, today);
    expect(fresh.map((r) => r.key)).toContain("steps");
    expect(fresh.find((r) => r.key === "steps")!.previous).toBe(8000 + 17 * 10);

    expect(freshRecords(rows.slice(-5), today)).toEqual([]);
  });
});

describe("facts", () => {
  it("summarises a day from tracker data, meals, plan and check-in", () => {
    const [f] = buildFacts({
      dates: ["2026-12-10"],
      timezone: "Asia/Kuala_Lumpur",
      days: mergeDays(
        [{ date: "2026-12-10", source: "garmin", steps: 9100, step_goal: 8000, intensity_moderate_min: 20, intensity_vigorous_min: 10, hrv_ms: 48.26 }],
        [{ date: "2026-12-10", source: "garmin", total_min: 455, bedtime_local: "22:40:00" }],
      ),
      activities: [
        { local_date: "2026-12-10", type: "run", duration_s: 1800, distance_m: 5200, start_at: "2026-12-09T22:30:00Z" }, // 6:30 local
        { local_date: "2026-12-10", type: "walk", duration_s: 300, distance_m: 400, start_at: null }, // too short
      ],
      meals: [
        { local_date: "2026-12-10", status: "ready", protein_g: "40.5" },
        { local_date: "2026-12-10", status: "failed", protein_g: 0 },
      ],
      recs: [{ date: "2026-12-10", content: { day_type: "rest", nutrition: { protein_g: 140 }, tasks: [{ id: "t1" }, { id: "t2" }] }, task_state: { t1: true } }],
      checkins: [{ date: "2026-12-10", energy: 4 }],
      weights: [{ date: "2026-12-10", weight_kg: 82.4 }],
      scores: [{ date: "2026-12-10", readiness: 71 }],
    });
    expect(f).toMatchObject({
      steps: 9100,
      active_min: 40,
      workouts: 1,
      workout_min: 30,
      workout_km: 5.2,
      workout_type: "run",
      early_workout: true,
      sleep_min: 455,
      bedtime: "22:40",
      hrv: 48.3,
      meals: 1,
      protein_g: 41,
      protein_target: 140,
      tasks_done: 1,
      tasks_total: 2,
      rest_day: true,
      checkin: true,
      weight_kg: 82.4,
      readiness: 71,
    });
  });
});
