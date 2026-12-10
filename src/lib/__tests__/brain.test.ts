import { describe, expect, it } from "vitest";
import { brainDay, clockToHour, hourToClock, type NightLite } from "../brain/day";
import { bestFocusHours, finishedMinutes, focusDays, isStale } from "../brain/focus";
import { compareReaction, reactionBaseline, summarizeReaction } from "../brain/reaction";
import { findPatterns, type LearnDay } from "../learning/patterns";
import { dayPoints } from "../game/points";
import { emptyFacts } from "../game/types";
import { addDays } from "../utils/dates";

describe("reaction test", () => {
  it("summarises valid responses and drops guesses and misses", () => {
    const rts = [250, 260, 270, 280, 290, 300, 310, 320, 600, 240, 50, 5000];
    const s = summarizeReaction(rts, 2)!;
    expect(s.trials).toBe(10); // 50 ms and 5 s are dropped
    expect(s.median_ms).toBe(285);
    expect(s.lapses).toBe(1);
    expect(s.false_starts).toBe(2);
    expect(s.slow10_ms).toBe(600);
    expect(s.mean_speed).toBeGreaterThan(3);
  });

  it("needs enough responses", () => {
    expect(summarizeReaction([300, 310, 320], 0)).toBeNull();
  });

  it("compares with the person's own earlier tests on the same screen", () => {
    const tests = [
      { date: "2026-12-01", taken_at: "2026-12-01T01:00:00Z", device: "touch", median_ms: 300 },
      { date: "2026-12-02", taken_at: "2026-12-02T01:00:00Z", device: "touch", median_ms: 310 },
      { date: "2026-12-03", taken_at: "2026-12-03T01:00:00Z", device: "touch", median_ms: 290 },
      { date: "2026-12-03", taken_at: "2026-12-03T02:00:00Z", device: "mouse", median_ms: 220 },
      { date: "2026-12-04", taken_at: "2026-12-04T01:00:00Z", device: "touch", median_ms: 400 }, // today: not in the norm
    ];
    const base = reactionBaseline(tests, "touch", "2026-12-04")!;
    expect(base).toEqual({ median_ms: 300, n: 3 });
    expect(reactionBaseline(tests, "mouse", "2026-12-04")).toBeNull();
    expect(compareReaction(306, base).level).toBe("usual");
    expect(compareReaction(320, base).level).toBe("slower");
    expect(compareReaction(345, base).level).toBe("much_slower");
    expect(compareReaction(280, base).level).toBe("better");
  });
});

describe("focus sessions", () => {
  const s = (over: object) => ({ id: "x", date: "2026-12-10", started_at: "2026-12-10T01:00:00Z", local_hour: 9, planned_min: 50, status: "done", actual_min: 50, rating: 4, ...over });

  it("counts minutes up to the planned length", () => {
    const start = "2026-12-10T01:00:00Z";
    expect(finishedMinutes(start, 50, Date.parse(start) + 20 * 60_000)).toBe(20);
    expect(finishedMinutes(start, 50, Date.parse(start) + 3 * 3600_000)).toBe(50);
    expect(isStale({ status: "running", started_at: start, planned_min: 50 }, Date.parse(start) + 4 * 3600_000)).toBe(true);
    const days = focusDays([s({}), s({ status: "running", actual_min: null, started_at: start })], "2026-12-10", 2, Date.parse(start) + 30 * 60_000);
    expect(days.map((d) => d.minutes)).toEqual([0, 80]);
  });

  it("finds the best hours only when they clearly stand out", () => {
    const morning = Array.from({ length: 4 }, () => s({ local_hour: 9.5, rating: 5 }));
    const afternoon = Array.from({ length: 5 }, () => s({ local_hour: 15, rating: 3 }));
    const best = bestFocusHours([...morning, ...afternoon])!;
    expect(best).toMatchObject({ from: 8, to: 10, rating: 5 });
    expect(bestFocusHours(morning)).toBeNull(); // too few sessions
    expect(bestFocusHours([...afternoon, ...Array.from({ length: 4 }, () => s({ local_hour: 9, rating: 3 }))])).toBeNull(); // no difference
  });
});

describe("brain day", () => {
  const night = (date: string, bed: string, wake: string, total: number): NightLite => ({ date, bedtime_local: bed, wake_local: wake, total_min: total, need_min: 450 });
  const nights = Array.from({ length: 7 }, (_, i) => night(addDays("2026-12-10", -i), "23:00", "07:00", 450));

  it("converts clock times", () => {
    expect(clockToHour("07:30")).toBe(7.5);
    expect(hourToClock(24.5)).toBe("00:30");
    expect(hourToClock(15.5)).toBe("15:30");
  });

  it("lays out the day from today's wake time and the usual bedtime", () => {
    const d = brainDay({ today: "2026-12-10", nowHour: 10, nights, hrv_status: "BALANCED", hrv_ms: 50, hrv_baseline_low: 40, body_battery_wake: 80, reaction: null, bestHours: null });
    expect(d.wake).toBe("07:00");
    expect(d.bedtime).toBe("23:00");
    expect(d.phases.find((p) => p.key === "peak")).toMatchObject({ from: 9, to: 12 });
    expect(d.now).toBe("peak");
    expect(d.caffeineCutoff).toBe("15:00");
    expect(d.lightBy).toBe("08:00");
    expect(d.level).toBe("clear");
  });

  it("calls a short, irregular night with a slow reaction a tired day", () => {
    const bad = [night("2026-12-10", "01:30", "06:30", 300), night("2026-12-09", "23:00", "06:30", 360), night("2026-12-08", "00:30", "06:30", 330), ...nights.slice(3)];
    const d = brainDay({
      today: "2026-12-10",
      nowHour: 22,
      nights: bad,
      hrv_status: "LOW",
      hrv_ms: 30,
      hrv_baseline_low: 40,
      body_battery_wake: 30,
      reaction: { level: "much_slower", delta_pct: 14, text: "на 14% медленнее", median_ms: 340 },
      bestHours: null,
    });
    expect(d.level).toBe("tired");
    expect(d.factors.find((f) => f.key === "sleep")?.status).toBe("low");
    expect(d.factors.find((f) => f.key === "debt")?.status).toBe("low");
    expect(d.now).toBe("wind_down"); // usual bedtime 23:00, the hour and a half before it
  });

  it("uses personal best hours for the peak", () => {
    const d = brainDay({ today: "2026-12-10", nowHour: 8, nights, hrv_status: null, hrv_ms: null, hrv_baseline_low: null, body_battery_wake: null, reaction: null, bestHours: { from: 14, to: 16, rating: 4.5, overall: 3.8, n: 4 } });
    expect(d.personalPeak).toBe(true);
    expect(d.phases.find((p) => p.key === "peak")).toMatchObject({ from: 14, to: 16 });
  });
});

describe("brain patterns and points", () => {
  const day = (date: string, over: Partial<LearnDay>): LearnDay => ({
    date, steps: 8000, sleep_min: 420, sleep_score: 75, bedtime_min: 330, hrv: 50, rhr: 60, readiness: 70, stress: 30,
    workout_min: 0, workout_load: 0, workout_hour: null, energy: null, mood: null, focus: null, last_meal_hour: null,
    reaction_ms: null, focus_min: 0, focus_rating: null, caffeine_late: null, morning_light: null, breath: null, alcohol: null,
    ...over,
  });

  it("finds that short sleep slows reactions and late caffeine hurts sleep", () => {
    const days = Array.from({ length: 28 }, (_, i) => {
      const good = i % 2 === 0;
      const late = i % 3 === 0;
      return day(addDays("2026-11-01", i), {
        sleep_min: good ? 440 : 360,
        reaction_ms: good ? 280 + (i % 3) * 3 : 320 + (i % 3) * 3,
        caffeine_late: late,
      });
    }).map((d, i, all) => {
      // Sleep the night after a late-caffeine day is worse.
      const prev = all[i - 1];
      return prev?.caffeine_late ? { ...d, sleep_score: 64 + (i % 2) } : { ...d, sleep_score: 78 + (i % 2) };
    });
    const found = findPatterns(days, 8000);
    expect(found.find((f) => f.key === "sleep_reaction")?.title).toBe("Выспались — реакция быстрее");
    expect(found.find((f) => f.key === "caffeine_sleep")?.title).toBe("Поздний кофеин ухудшает сон");
  });

  it("gives focus points for deep work and a reaction test", () => {
    const part = (over: object) => dayPoints({ ...emptyFacts("2026-12-10"), ...over }).parts.find((p) => p.key === "focus")!;
    expect(part({ focus_min: 20 }).points).toBe(0);
    expect(part({ focus_min: 50 }).points).toBe(5);
    expect(part({ focus_min: 50, brain_test: true }).points).toBe(10);
    expect(part({}).detail).toBe("не было");
  });
});
