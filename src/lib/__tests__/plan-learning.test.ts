import { describe, expect, it } from "vitest";
import { bmrOf, computeTargets, effectiveNutrition, trackerTdee } from "../plan/nutrition";
import { adherence, sessionOutcome, weekOf } from "../plan/sessions";
import { daySlots, repeatWeek, sessionRows } from "../plan/rows";
import { adaptStepGoal, adaptiveTdee, nudgeKcalByTrend, stepGoalOn, weightTrendKgWeek } from "../learning/targets";
import { bedtimeMinutes, compareGroups, findPatterns, minutesToClock, type LearnDay } from "../learning/patterns";
import { feedbackSummary, taskStats } from "../learning/stats";
import { addDays } from "../utils/dates";

describe("nutrition targets", () => {
  const base = {
    sex: "male" as const,
    age: 36,
    height_cm: 180,
    weight_kg: 88,
    goal: "lose_weight" as const,
    sessions_per_week: 3,
    session_min: 45,
  };

  it("uses Mifflin–St Jeor", () => {
    expect(bmrOf("male", 88, 180, 36)).toBe(1830);
    expect(bmrOf("female", 60, 165, 30)).toBe(1320);
  });

  it("plans a moderate deficit for weight loss with enough protein", () => {
    const t = computeTargets(base);
    expect(t.tdee_method).toBe("formula");
    expect(t.delta_kcal).toBeLessThan(-300);
    expect(t.delta_kcal).toBeGreaterThan(-700);
    expect(t.rate_kg_week).toBeLessThan(0);
    expect(t.protein_g).toBeGreaterThanOrEqual(140);
    expect(t.protein_g * 4 + t.fat_g * 9 + t.carbs_g * 4).toBeGreaterThan(t.kcal - 40);
    expect(t.protein_g * 4 + t.fat_g * 9 + t.carbs_g * 4).toBeLessThan(t.kcal + 40);
  });

  it("caps the pace at 1% of body weight a week and never goes below the floor", () => {
    const fast = computeTargets({ ...base, rate_kg_week: -3 });
    expect(fast.rate_kg_week!).toBeGreaterThanOrEqual(-0.9);
    const small = computeTargets({ ...base, sex: "female", weight_kg: 50, height_cm: 155, age: 60, rate_kg_week: -0.5, sessions_per_week: 0 });
    expect(small.kcal).toBeGreaterThanOrEqual(1200);
  });

  it("prefers the tracker's measured energy use", () => {
    const t = computeTargets({ ...base, tracker_tdee: 2900 });
    expect(t.tdee).toBe(2900);
    expect(t.tdee_method).toBe("tracker");
  });

  it("adds a small surplus for muscle gain and keeps maintenance otherwise", () => {
    expect(computeTargets({ ...base, goal: "gain_muscle" }).delta_kcal).toBeGreaterThan(150);
    expect(computeTargets({ ...base, goal: "maintain" }).delta_kcal).toBe(0);
  });

  it("needs a week of complete days for the tracker estimate", () => {
    expect(trackerTdee([2500, 2600, null, 900])).toBeNull();
    expect(trackerTdee([2500, 2600, 2700, 2400, 2550, 2650, 2450])).toBe(2550);
  });

  it("moves an adapted calorie change into carbohydrates", () => {
    const plan = { kcal: 2200, protein_g: 150, fat_g: 65, carbs_g: 250, fiber_g: 31 };
    expect(effectiveNutrition(plan, null)?.adapted).toBe(false);
    const e = effectiveNutrition(plan, 2100)!;
    expect(e.kcal).toBe(2100);
    expect(e.carbs_g).toBe(225);
    expect(e.protein_g).toBe(150);
  });
});

describe("plan sessions", () => {
  const today = "2026-12-17";
  const s = (date: string, kind: "run" | "strength" | "rest", duration_min = 40, mark: "done" | "skipped" | null = null) => ({ date, kind, duration_min, mark });

  it("matches recorded workouts to the plan", () => {
    const acts = [{ local_date: "2026-12-15", type: "run", duration_s: 35 * 60 }];
    expect(sessionOutcome(s("2026-12-15", "run"), acts, today).state).toBe("done");
    expect(sessionOutcome(s("2026-12-15", "strength"), acts, today).state).toBe("partial");
    expect(sessionOutcome(s("2026-12-16", "run"), acts, today).state).toBe("missed");
    expect(sessionOutcome(s(today, "run"), acts, today).state).toBe("today");
    expect(sessionOutcome(s("2026-12-18", "run"), acts, today).state).toBe("upcoming");
    expect(sessionOutcome(s("2026-12-16", "strength", 40, "done"), acts, today).state).toBe("done");
    expect(sessionOutcome(s("2026-12-16", "rest"), acts, today).state).toBe("rest");
  });

  it("counts adherence over due sessions only", () => {
    const acts = [{ local_date: "2026-12-14", type: "strength", duration_s: 45 * 60 }];
    const a = adherence(
      [s("2026-12-14", "strength"), s("2026-12-15", "rest"), s("2026-12-16", "run"), s(today, "run"), s("2026-12-18", "run")],
      acts,
      today,
    );
    expect(a).toEqual({ planned: 2, done: 1, partial: 0, missed: 1, rate: 0.5 });
  });

  it("numbers weeks from the plan start", () => {
    expect(weekOf("2026-12-10", "2026-12-10")).toBe(1);
    expect(weekOf("2026-12-10", "2026-12-16")).toBe(1);
    expect(weekOf("2026-12-10", "2026-12-17")).toBe(2);
  });

  it("turns Claude's sessions into rows and fills gaps with rest", () => {
    const slots = daySlots("2026-12-10", 3);
    const rows = sessionRows(
      slots,
      [
        { day: 1, kind: "strength", title: "Всё тело", duration_min: 45, intensity: "moderate", hr_low: null, hr_high: null, details: "", exercises: [{ name: "Присед", sets: 3, reps: "10", rest_s: 90, note: "" }] },
        { day: 3, kind: "run", title: "Зона 2", duration_min: 30, intensity: "easy", hr_low: 150, hr_high: 130, details: "", exercises: [] },
      ],
      { planId: "p", userId: "u", startsOn: "2026-12-10" },
    );
    expect(rows.map((r) => r.kind)).toEqual(["strength", "rest", "run"]);
    expect(rows[1].duration_min).toBe(0);
    expect([rows[2].hr_low, rows[2].hr_high]).toEqual([130, 150]);
  });

  it("repeats the same weekday from last week", () => {
    const past = [{ date: "2026-12-10", kind: "run" as const, title: "Бег", duration_min: 30, intensity: "easy" as const, hr_low: null, hr_high: null, details: "", exercises: [] }];
    const rows = repeatWeek(past, ["2026-12-17", "2026-12-18"], { planId: "p", userId: "u", startsOn: "2026-12-10" });
    expect(rows[0].kind).toBe("run");
    expect(rows[1].kind).toBe("rest");
  });
});

describe("adaptive targets", () => {
  const today = "2026-12-21";
  const week = (values: number[]) => values.map((steps, i) => ({ date: addDays(today, -values.length + i), steps }));

  it("starts from the tracker goal", () => {
    const r = adaptStepGoal({ current: null, trackerGoal: 7400, planTarget: null, days: [], today });
    expect(r).toMatchObject({ value: 7500, changed: true });
  });

  it("raises the goal after a strong week and lowers it after a weak one", () => {
    const up = adaptStepGoal({ current: 8000, trackerGoal: null, planTarget: null, days: week([9000, 8500, 8200, 9100, 8800, 7000, 8600]), today });
    expect(up).toMatchObject({ value: 8500, changed: true });
    const down = adaptStepGoal({ current: 10000, trackerGoal: null, planTarget: null, days: week([5000, 6000, 5500, 4800, 6200, 5100, 10500]), today });
    expect(down.changed).toBe(true);
    expect(down.value).toBe(9000);
    const hold = adaptStepGoal({ current: 10000, trackerGoal: null, planTarget: 10000, days: week([10500, 10200, 11000, 10100, 10400, 10900, 10300]), today });
    expect(hold.changed).toBe(false);
  });

  it("knows which goal was in force on a date", () => {
    const targets = {
      steps: { value: 9000, since: "2026-12-21", reason: "" },
      history: [
        { date: "2026-12-10", key: "steps" as const, from: null, to: 8000, reason: "" },
        { date: "2026-12-21", key: "steps" as const, from: 8000, to: 9000, reason: "" },
      ],
    };
    expect(stepGoalOn("2026-12-09", targets)).toBeNull();
    expect(stepGoalOn("2026-12-15", targets)).toBe(8000);
    expect(stepGoalOn("2026-12-22", targets)).toBe(9000);
  });

  it("measures the weight trend and the real energy use", () => {
    const weights = Array.from({ length: 8 }, (_, i) => ({ date: addDays("2026-12-01", i * 2), weight_kg: 90 - i * 0.1 }));
    expect(weightTrendKgWeek(weights)).toBeCloseTo(-0.35, 2);
    const intake = Array.from({ length: 14 }, (_, i) => ({ date: addDays("2026-12-03", i), kcal: 2200, meals: 3 }));
    const r = adaptiveTdee({ intake, weights: weights.map((w) => ({ ...w })), today: "2026-12-18", prior: null });
    expect(r).not.toBeNull();
    expect(r!.observed).toBeGreaterThan(2500);
    const capped = adaptiveTdee({ intake, weights, today: "2026-12-18", prior: 2000 });
    expect(capped!.tdee).toBe(2150);
  });

  it("nudges calories only when the pace is well off", () => {
    expect(nudgeKcalByTrend({ kcal: 2200, floor: 1700, rateTarget: -0.5, trend: -0.1, weightKg: 88 })?.kcal).toBe(2100);
    expect(nudgeKcalByTrend({ kcal: 2200, floor: 1700, rateTarget: -0.5, trend: -0.45, weightKg: 88 })).toBeNull();
    expect(nudgeKcalByTrend({ kcal: 2200, floor: 1700, rateTarget: -0.5, trend: -1.2, weightKg: 88 })?.kcal).toBe(2300);
  });
});

describe("patterns", () => {
  it("converts bedtimes", () => {
    expect(bedtimeMinutes("23:30")).toBe(330);
    expect(bedtimeMinutes("01:00")).toBe(420);
    expect(minutesToClock(330)).toBe("23:30");
    expect(minutesToClock(425)).toBe("01:00");
  });

  it("needs clear differences in both groups", () => {
    expect(compareGroups([[true, 80], [true, 82], [true, 81], [false, 70], [false, 71], [false, 69]], { minAbs: 5, minEach: 3 })).not.toBeNull();
    expect(compareGroups([[true, 80], [true, 82], [false, 70]], { minAbs: 5 })).toBeNull();
    expect(compareGroups([[true, 80], [true, 70], [true, 75], [false, 76], [false, 74], [false, 75]], { minAbs: 5, minEach: 3 })).toBeNull();
  });

  const day = (date: string, over: Partial<LearnDay>): LearnDay => ({
    date,
    steps: 8000,
    sleep_min: 420,
    sleep_score: 75,
    bedtime_min: 330,
    hrv: 50,
    rhr: 60,
    readiness: 70,
    stress: 30,
    workout_min: 0,
    workout_load: 0,
    workout_hour: null,
    energy: null,
    mood: null,
    focus: null,
    last_meal_hour: null,
    reaction_ms: null,
    focus_min: 0,
    focus_rating: null,
    caffeine_late: null,
    morning_light: null,
    breath: null,
    alcohol: null,
    ...over,
  });

  it("finds that early bedtimes go with better sleep", () => {
    const days = Array.from({ length: 28 }, (_, i) => {
      const early = i % 2 === 0;
      return day(addDays("2026-11-01", i), { bedtime_min: early ? 270 + (i % 3) * 5 : 400 + (i % 3) * 5, sleep_score: early ? 82 + (i % 3) : 66 + (i % 3) });
    });
    const found = findPatterns(days, 8000);
    const bed = found.find((f) => f.key === "bedtime_sleep");
    expect(bed).toBeDefined();
    expect(bed!.body).toContain("оценка сна");
  });

  it("stays quiet with too little data", () => {
    expect(findPatterns([day("2026-12-10", {})], 8000)).toEqual([]);
  });
});

describe("learning stats", () => {
  it("counts task completion by category, ignoring today", () => {
    const recs = [
      { date: "2026-12-09", content: { tasks: [{ id: "t1", title: "Бег 30 мин", category: "training" }, { id: "t2", title: "Отбой 23:00", category: "sleep" }] }, task_state: { t1: true } },
      { date: "2026-12-10", content: { tasks: [{ id: "t1", title: "Силовая", category: "training" }] }, task_state: {} },
      { date: "2026-12-11", content: { tasks: [{ id: "t1", title: "Сегодня", category: "training" }] }, task_state: { t1: true } },
    ];
    const s = taskStats(recs, "2026-12-11");
    expect(s.days).toBe(2);
    expect(s.by_category.training).toEqual({ given: 2, done: 1, rate: 0.5 });
    expect(s.by_category.sleep?.rate).toBe(0);
    expect(s.skipped_examples).toContain("Отбой 23:00");
  });

  it("summarises votes with reasons", () => {
    const f = feedbackSummary([
      { date: "2026-12-10", section: "training", vote: -1, reason: "too_hard", comment: null },
      { date: "2026-12-11", section: "training", vote: 1, reason: null, comment: null },
    ]);
    expect(f.up).toBe(1);
    expect(f.by_section.training?.reasons.too_hard).toBe(1);
    expect(f.recent[0].vote).toBe("👍");
    expect(f.recent[1].reason).toBe("Слишком тяжело");
  });
});
