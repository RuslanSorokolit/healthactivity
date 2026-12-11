import { describe, expect, it } from "vitest";
import { cycleWeekNote, weekNumbers } from "../learning/week-numbers";
import type { LearnDay } from "../learning/patterns";
import { addDays } from "../utils/dates";

function day(date: string, v: Partial<LearnDay>): LearnDay {
  return {
    date,
    steps: null,
    sleep_min: null,
    sleep_score: null,
    bedtime_min: null,
    hrv: null,
    rhr: null,
    readiness: null,
    stress: null,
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
    ...v,
  } as LearnDay;
}

describe("weekNumbers", () => {
  const week = "2026-12-07"; // Monday
  const days: LearnDay[] = [];
  for (let i = 1; i <= 14; i++) {
    const date = addDays(week, -i);
    const last = i <= 7;
    days.push(day(date, { steps: last ? 9000 : 7000, sleep_min: last ? 450 : 400, workout_min: last && i % 2 ? 40 : 0 }));
  }

  it("compares last week with the week before", () => {
    const n = weekNumbers(days, week, [{ date: addDays(week, -2), std_drinks: 2 }, { date: addDays(week, -9), std_drinks: 3.5 }], [
      { local_date: addDays(week, -1), status: "ready" },
      { local_date: addDays(week, -1), status: "ready" },
      { local_date: addDays(week, -3), status: "failed" },
    ]);
    expect(n.days_with_data).toBe(7);
    expect(n.steps).toEqual({ now: 9000, prev: 7000 });
    expect(n.sleep_min).toEqual({ now: 450, prev: 400 });
    expect(n.workouts).toEqual({ now: 4, prev: 0 });
    expect(n.alcohol).toEqual({ now: 2, prev: 3.5 });
    expect(n.food_days).toBe(1);
    expect(n.hrv).toEqual({ now: null, prev: null });
  });

  it("has no alcohol block for people who do not log it", () => {
    expect(weekNumbers(days, week, null, []).alcohol).toBeNull();
  });
});

describe("cycleWeekNote", () => {
  it("names the phase and an upcoming period", () => {
    const note = cycleWeekNote({
      day: 22,
      phase: "luteal",
      cycle_len: 28,
      period_len: 5,
      last_start: "2026-11-16",
      next_start: "2026-12-14",
      days_to_next: 6,
      window: 2,
      confidence: "medium",
      in_period: false,
      ovulation: "2026-11-29",
    });
    expect(note).toContain("день 22");
    expect(note).toContain("через 6");
  });
  it("is null without a cycle", () => expect(cycleWeekNote(null)).toBeNull());
});
