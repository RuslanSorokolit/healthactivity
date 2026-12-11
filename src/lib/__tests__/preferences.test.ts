import { describe, expect, it } from "vitest";
import { alcoholRhythm, feedbackPreferences, learnedAboutPerson, sleepRhythm, taskPreferences } from "../learning/preferences";
import type { FeedbackRow, TaskStats } from "../learning/stats";
import { addDays } from "../utils/dates";

const today = "2026-12-11"; // Friday
const fb = (date: string, section: string, vote: number, reason: string | null = null): FeedbackRow => ({ date, section, vote, reason, comment: null });

describe("learned preferences", () => {
  it("turns repeated reasons into rules and ignores single votes", () => {
    expect(feedbackPreferences([fb("2026-12-10", "training", -1, "too_hard")], today)).toEqual([]);
    const keys = feedbackPreferences(
      [
        fb("2026-12-01", "training", -1, "too_hard"),
        fb("2026-12-05", "plan", -1, "too_hard"),
        fb("2026-12-06", "training", -1, "no_time"),
        fb("2026-12-08", "focus", -1, "no_time"),
        fb("2026-12-02", "sleep", 1),
        fb("2026-12-03", "sleep", 1),
        fb("2026-12-04", "sleep", 1),
        fb("2026-10-01", "training", -1, "too_easy"),
      ],
      today,
    ).map((p) => p.key);
    expect(keys).toEqual(["training_lighter", "short_sessions", "liked_sleep"]);
  });

  it("makes rarely done kinds of tasks easier", () => {
    const tasks: TaskStats = {
      days: 10,
      given: 30,
      done: 15,
      rate: 0.5,
      by_category: { sleep: { given: 8, done: 2, rate: 0.25 }, training: { given: 10, done: 9, rate: 0.9 }, focus: { given: 3, done: 0, rate: 0 } },
      skipped_examples: [],
      done_examples: [],
    };
    expect(taskPreferences(tasks).map((p) => p.key)).toEqual(["tasks_easier_sleep", "tasks_more_training"]);
  });

  it("finds the usual party evenings", () => {
    const rows = [0, 1, 2, 3].flatMap((w) => [
      { date: addDays("2026-11-13", w * 7 - 21), std_drinks: 4 },
      { date: addDays("2026-11-12", w * 7 - 21), std_drinks: 1 },
    ]);
    const r = alcoholRhythm(rows, today)!;
    expect(r.weekdays).toEqual([4]);
    expect(r.tonight_likely).toBe(true);
    expect(alcoholRhythm([], today)).toBeNull();
  });

  it("measures short sleep and the weekend shift", () => {
    const days = Array.from({ length: 14 }, (_, i) => {
      const date = addDays(today, -i);
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
      const weekend = wd === 6 || wd === 0;
      return { date, sleep_min: 360, bedtime_min: weekend ? 390 : 300 };
    });
    const r = sleepRhythm(days, today)!;
    expect(r.avg_sleep_min).toBe(360);
    expect(r.shift_min).toBe(90);
    const prefs = learnedAboutPerson({ today, feedback: [], tasks: null, alcohol: [], sleepDays: days }).preferences.map((p) => p.key);
    expect(prefs).toEqual(["sleep_debt", "sleep_weekend_shift"]);
  });
});
