import { describe, expect, it } from "vitest";
import { buildLearnDays, type LearnDay } from "../learning/patterns";
import { weekNumbers } from "../learning/week-numbers";
import { phaseProfile, type BodyDay } from "../cycle/physiology";
import { MIN_RATED_DAYS, changeText, recipeOf, resultSentence, verdictOf, welch, workDrivers, workPatterns, workSummary } from "../work/drivers";
import { cleanGoal, eveningBlock, isCheckedIn, weekOfGoal } from "../work/rules";
import { addDays, dateRange } from "../utils/dates";

const day = (date: string, over: Partial<LearnDay>): LearnDay => ({
  date, steps: 8000, sleep_min: 405, sleep_score: 75, bedtime_min: null, hrv: 50, rhr: 60, readiness: null, stress: 30,
  workout_min: 0, workout_load: 0, workout_hour: null, energy: null, mood: null, focus: null, last_meal_hour: null,
  reaction_ms: null, focus_min: 0, focus_rating: null, caffeine_late: null, morning_light: null, breath: null, alcohol: null,
  drive: null, productivity: null, has_goal: false, goal_done: null, first_workout_hour: null, water_ml: null,
  ...over,
});

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const START = "2026-10-01";

describe("work rules", () => {
  it("cleans the main task to one short line", () => {
    expect(cleanGoal("  Отправить   КП\nклиенту ")).toBe("Отправить КП клиенту");
    expect(cleanGoal("   ")).toBeNull();
    expect(cleanGoal(42)).toBeNull();
    expect(cleanGoal("x".repeat(300))!.length).toBe(140);
  });

  it("counts ratings and notes as a check-in, but not a main task set the evening before", () => {
    expect(isCheckedIn(null)).toBe(false);
    expect(isCheckedIn({ goal: "Запуск" })).toBe(false);
    expect(isCheckedIn({ drive: 4 })).toBe(true);
    expect(isCheckedIn({ productivity: 2 })).toBe(true);
    expect(isCheckedIn({ note: " колено " })).toBe(true);
  });

  it("asks about the day that ends in the evening, and about yesterday in the morning only if it was used", () => {
    expect(eveningBlock(18, null)).toEqual({ kind: "today" });
    expect(eveningBlock(9, null)).toEqual({ kind: "later" });
    expect(eveningBlock(9, { date: "x", energy: 3 })).toEqual({ kind: "yesterday", goal: null });
    expect(eveningBlock(9, { date: "x", goal: "КП" })).toEqual({ kind: "yesterday", goal: "КП" });
    expect(eveningBlock(9, { date: "x", energy: 3, productivity: 4 })).toEqual({ kind: "later" });
  });

  it("week goals belong to Mondays", () => {
    expect(weekOfGoal("this", "2026-12-11")).toBe("2026-12-07");
    expect(weekOfGoal("last", "2026-12-07")).toBe("2026-11-30");
  });
});

describe("statistics", () => {
  it("Welch's t and effect size", () => {
    const s = welch([4, 5, 4, 5, 4], [2, 3, 2, 3, 2])!;
    expect(s.diff).toBeCloseTo(2, 5);
    expect(s.t).toBeGreaterThan(5);
    expect(s.d).toBeGreaterThan(3);
    expect(welch([], [1])).toBeNull();
    // Same values on each side: an exact difference is as clear as it gets.
    expect(welch([4, 4, 4, 4, 4], [3, 3, 3, 3, 3])!.t).toBe(99);
  });

  it("needs enough days on each side, a real difference and a t-test", () => {
    expect(verdictOf(welch([5, 5, 5, 5], [1, 1, 1, 1, 1]), "productivity")).toBe("few");
    expect(verdictOf(welch([4, 5, 4, 5, 4, 5], [2, 3, 2, 3, 2, 3]), "productivity")).toBe("clear");
    // A noisy, small difference is only a hint.
    expect(verdictOf(welch([4, 5, 3, 4, 5, 3, 4], [3, 4, 2, 3, 4, 3, 3]), "productivity")).toBe("hint");
    expect(verdictOf(welch([4, 5, 3, 4, 4, 3], [3, 4, 3, 3, 4, 2]), "productivity")).toBe("none");
    expect(verdictOf(welch([3, 4, 3, 4, 3, 4], [3, 4, 3, 4, 4, 3]), "productivity")).toBe("none");
  });
});

describe("what drives productivity", () => {
  it("finds that long sleep goes with higher productivity, and says plainly where there is no difference", () => {
    const r = rng(7);
    const days = dateRange(START, addDays(START, 41)).map((date, i) => {
      const long = i % 3 !== 0;
      const sleep = long ? 440 + Math.round(r() * 40) : 340 + Math.round(r() * 40);
      const workout = i % 2 === 0 ? 40 : 0;
      return day(date, {
        sleep_min: sleep,
        workout_min: workout,
        first_workout_hour: workout ? 7 : null,
        productivity: long ? 4 + Math.round(r()) : 2 + Math.round(r()),
        drive: 3 + Math.round(r()),
      });
    });
    const res = workDrivers(days);
    expect(res.ratedDays).toBe(42);
    const sleep = res.factors.find((f) => f.key === "sleep7")!;
    expect(sleep.verdict).toBe("clear");
    expect(sleep.outcome).toBe("productivity");
    expect(sleep.stats!.diff).toBeGreaterThan(1.5);
    expect(resultSentence(sleep)).toMatch(/^Продуктивность после сна 7\+ часов — 4,\d из 5, после сна меньше 6,5 часа — 2,\d \(на \d+% выше; \d+ и \d+ дн/);
    const workout = res.factors.find((f) => f.key === "workout")!;
    expect(["none", "hint"]).toContain(workout.verdict);
    expect(res.factors[0].key).toBe("sleep7");
    // No alcohol, water, cycle or habit factors for someone who does not log them.
    expect(res.factors.map((f) => f.key).sort()).toEqual(["sleep7", "workout"]);
  });

  it("rarely calls chance a pattern: random data gives about 2% of factors as «заметно»", () => {
    let rows = 0;
    let clear = 0;
    let datasets = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const r = rng(seed);
      const days = dateRange(START, addDays(START, 55)).map((date) =>
        day(date, {
          sleep_min: 360 + Math.round(r() * 120),
          bedtime_min: 270 + Math.round(r() * 120),
          workout_min: r() < 0.5 ? 45 : 0,
          alcohol: r() < 0.2 ? 3 : 0,
          readiness: 40 + Math.round(r() * 50),
          productivity: 1 + Math.floor(r() * 5),
          drive: 1 + Math.floor(r() * 5),
          has_goal: true,
          goal_done: [0, 0.5, 1][Math.floor(r() * 3)],
        }),
      );
      const f = workDrivers(days).factors;
      const c = f.filter((x) => x.verdict === "clear").length;
      rows += f.length;
      clear += c;
      if (c) datasets++;
    }
    expect(clear / rows).toBeLessThan(0.04);
    expect(datasets).toBeLessThanOrEqual(15);
  });

  it("alcohol the evening before lowers the next day", () => {
    const drinking = new Set([2, 6, 9, 13, 17, 20, 24, 28]);
    const days = dateRange(START, addDays(START, 34)).map((date, i) =>
      day(date, {
        alcohol: drinking.has(i) ? 4 : 0,
        productivity: drinking.has(i - 1) ? 2 + (i % 2) : 4 + (i % 2),
      }),
    );
    const alc = workDrivers(days).factors.find((f) => f.key === "alcohol")!;
    expect(alc.verdict).toBe("clear");
    expect(alc.stats!.diff).toBeLessThan(0);
    expect(changeText(alc)).toMatch(/ниже$/);
  });

  it("builds a recipe from two clear factors, and stays quiet with one", () => {
    const r = rng(11);
    const days = dateRange(START, addDays(START, 59)).map((date, i) => {
      const slept = r() < 0.55;
      const trained = r() < 0.5;
      const base = 2 + (slept ? 1.2 : 0) + (trained ? 1.2 : 0);
      return day(date, {
        sleep_min: slept ? 450 : 350,
        workout_min: trained ? 40 : 0,
        first_workout_hour: trained ? 8 : null,
        productivity: Math.max(1, Math.min(5, Math.round(base + (r() - 0.5)))),
        drive: i % 2 ? 3 : 4,
      });
    });
    const recipe = recipeOf(days)!;
    expect(recipe).not.toBeNull();
    expect(recipe.parts).toEqual(expect.arrayContaining(["Сон 7+ часов", "Тренировка в этот день"]));
    expect(recipe.stats.meanA - recipe.stats.meanB).toBeGreaterThan(1.5);

    const onlySleep = days.map((d) => ({ ...d, workout_min: 0, first_workout_hour: null }));
    expect(recipeOf(onlySleep)).toBeNull();
  });

  it("adds a cycle factor only when phases are known", () => {
    const days = dateRange(START, addDays(START, 55)).map((date, i) => day(date, { productivity: i % 28 >= 23 || i % 28 < 3 ? 2 : 4 }));
    const phaseOf = (date: string) => {
      const i = dateRange(START, date).length - 1;
      const c = i % 28;
      return c < 3 ? "menstrual" : c < 12 ? "follicular" : c < 15 ? "ovulation" : c < 23 ? "luteal" : "late_luteal";
    };
    expect(workDrivers(days).factors.some((f) => f.key === "cycle")).toBe(false);
    const cyc = workDrivers(days, { phaseOf }).factors.find((f) => f.key === "cycle")!;
    expect(cyc.verdict).toBe("clear");
    expect(cyc.stats!.diff).toBeLessThan(0);
  });

  it("writes insights only after two weeks of ratings", () => {
    const make = (n: number) =>
      dateRange(START, addDays(START, n - 1)).map((date, i) => day(date, { sleep_min: i % 2 ? 450 : 350, productivity: i % 2 ? 5 : 2 }));
    expect(workPatterns(make(MIN_RATED_DAYS - 2))).toEqual([]);
    const found = workPatterns(make(30));
    expect(found.map((f) => f.key)).toContain("work_sleep7");
    expect(found[0].title).toBe("Сон 7+ часов — выше продуктивность");
  });

  it("summarises the last two weeks", () => {
    const today = addDays(START, 20);
    const days = dateRange(START, today).map((date, i) =>
      day(date, { productivity: i >= 10 ? 4 : null, drive: i >= 10 ? 3 : null, has_goal: i >= 14, goal_done: i >= 14 ? (i % 2 ? 1 : 0.5) : null }),
    );
    const s = workSummary(days, today, 14);
    expect(s.days).toHaveLength(14);
    expect(s.days.at(-1)!.date).toBe(today);
    expect(s.productivity).toBe(4);
    expect(s.goals).toEqual({ set: 7, done: 3, partly: 4, answered: 7 });
  });
});

describe("learn days and weekly numbers", () => {
  it("maps the check-in, the earliest workout and water", () => {
    const [d] = buildLearnDays({
      dates: ["2026-12-10"],
      timezone: "UTC",
      days: [],
      activities: [
        { local_date: "2026-12-10", start_at: "2026-12-10T18:00:00Z", duration_s: 1800 } as never,
        { local_date: "2026-12-10", start_at: "2026-12-10T07:30:00Z", duration_s: 1800 } as never,
      ],
      checkins: [{ date: "2026-12-10", drive: 4, productivity: 3, goal: "КП", goal_status: "partly" }],
      meals: [],
      scores: [],
      water: [
        { date: "2026-12-10", volume_ml: 500 },
        { date: "2026-12-10", volume_ml: 750 },
      ],
    });
    expect(d).toMatchObject({ drive: 4, productivity: 3, has_goal: true, goal_done: 0.5, first_workout_hour: 7.5, workout_hour: 18, water_ml: 1250 });
  });

  it("a status without a task does not count", () => {
    const [d] = buildLearnDays({ dates: ["2026-12-10"], timezone: "UTC", days: [], activities: [], checkins: [{ date: "2026-12-10", goal_status: "done" }], meals: [], scores: [] });
    expect(d.goal_done).toBeNull();
    expect(d.has_goal).toBe(false);
  });

  it("adds work numbers and the week's goal", () => {
    const week = "2026-12-07";
    const days = dateRange(addDays(week, -14), addDays(week, -1)).map((date, i) =>
      day(date, { productivity: i >= 7 ? 4 : 3, drive: i >= 7 ? 4 : null, has_goal: i >= 7, goal_done: i >= 7 ? (i % 2 ? 1 : 0) : null }),
    );
    const n = weekNumbers(days, week, null, [], null, { text: "Лендинг", status: "done" });
    expect(n.work).toEqual({
      productivity: { now: 4, prev: 3 },
      drive: { now: 4, prev: null },
      goals: { set: 7, done: 4, partly: 0 },
      week_goal: { text: "Лендинг", status: "done" },
    });
    expect(weekNumbers(days.map((d) => ({ ...d, productivity: null, drive: null, has_goal: false, goal_done: null })), week, null, []).work).toBeNull();
  });
});

describe("cycle profile with work", () => {
  it("notes lower productivity before the period", () => {
    const periods = [
      { start: "2026-09-01", end: "2026-09-05", days: 5 },
      { start: "2026-09-29", end: "2026-10-03", days: 5 },
      { start: "2026-10-27", end: "2026-10-31", days: 5 },
    ];
    const body: BodyDay[] = dateRange("2026-09-01", "2026-11-23").map((date) => {
      const day28 = (dateRange("2026-09-01", date).length - 1) % 28;
      const before = day28 >= 23;
      return { date, rhr: 60, hrv: 50, sleep_min: 420, readiness: 70, energy: 3, mood: 3, productivity: before ? 2 : 4, drive: 3 };
    });
    const prof = phaseProfile(periods as never, { cycle_len: 28 }, body, []);
    expect(prof.phases.late_luteal?.productivity).toBeLessThan(-1);
    expect(prof.facts.some((f) => f.includes("продуктивность по вашим отметкам ниже"))).toBe(true);
  });
});
