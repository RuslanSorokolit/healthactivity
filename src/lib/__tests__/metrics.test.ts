import { describe, expect, it } from "vitest";
import { computeReadiness, readinessLabel, type ReadinessDay } from "../metrics/readiness";
import { activityLoad, loadSummary } from "../metrics/load";
import { projectedDate, weeklyTrend } from "../metrics/weight";
import { mergeDays } from "../data/days";
import { scoreDays } from "../metrics/scores";
import { addDays, chunkRange, dateRange, formatMinutes, localDate } from "../utils/dates";

function history(n: number, end: string, f: (i: number) => Partial<ReadinessDay>): ReadinessDay[] {
  return Array.from({ length: n }, (_, i) => ({ date: addDays(end, i - n), ...f(i) }));
}

describe("readiness", () => {
  const base = history(28, "2026-12-10", (i) => ({
    hrv_ms: 50 + (i % 5) - 2,
    resting_hr: 52 + (i % 3) - 1,
    sleep_min: 440 + (i % 4) * 10,
    sleep_score: 78,
    body_battery_wake: 80,
  }));

  it("scores a normal day near the personal norm", () => {
    const r = computeReadiness({ date: "2026-12-10", hrv_ms: 50, resting_hr: 52, sleep_min: 460, sleep_score: 80, sleep_need_min: 460, body_battery_wake: 80 }, base);
    expect(r.calibrating).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(65);
    expect(r.score).toBeLessThanOrEqual(85);
  });

  it("drops for low HRV, high resting HR and short sleep", () => {
    const r = computeReadiness({ date: "2026-12-10", hrv_ms: 38, resting_hr: 60, sleep_min: 300, sleep_score: 45, sleep_need_min: 470, body_battery_wake: 35 }, base);
    expect(r.score).toBeLessThan(45);
    expect(r.limiting[0]).toBeDefined();
    expect(readinessLabel(r.score).tone).toBe("low");
  });

  it("penalises a training-load spike", () => {
    const today = { date: "2026-12-10", hrv_ms: 50, resting_hr: 52, sleep_min: 460, sleep_score: 80, body_battery_wake: 80 };
    const calm = computeReadiness(today, base, { acute7: 300, chronicWeekly: 300, acwr: 1, yesterday: 40, dailyAvg28: 43, sessions7: 4 });
    const spike = computeReadiness(today, base, { acute7: 480, chronicWeekly: 300, acwr: 1.6, yesterday: 120, dailyAvg28: 43, sessions7: 6 });
    expect(spike.score! - calm.score!).toBe(-10);
    expect(spike.components.some((c) => c.key === "load")).toBe(true);
  });

  it("works with only a few days (calibration) using the tracker's HRV range", () => {
    const r = computeReadiness({ date: "2026-12-10", hrv_ms: 45, hrv_baseline_low: 40, hrv_baseline_high: 60, sleep_min: 420 }, []);
    expect(r.calibrating).toBe(true);
    expect(r.score).not.toBeNull();
  });

  it("returns no score without any data", () => {
    expect(computeReadiness({ date: "2026-12-10" }, []).score).toBeNull();
  });
});

describe("training load", () => {
  it("prefers the tracker's load, then HR zones, then duration", () => {
    expect(activityLoad({ local_date: "2026-12-10", type: "run", training_load: 90 })).toBe(90);
    expect(activityLoad({ local_date: "2026-12-10", type: "run", hr_zones_s: [600, 600, 0, 0, 0] })).toBe(30);
    expect(activityLoad({ local_date: "2026-12-10", type: "walk", duration_s: 3600 })).toBe(36);
  });

  it("computes acute vs chronic ratio, excluding today", () => {
    const acts = [
      ...Array.from({ length: 20 }, (_, i) => ({ local_date: addDays("2026-12-10", -28 + i), type: "run", training_load: 50 })),
      { local_date: "2026-12-09", type: "run", training_load: 200 },
      { local_date: "2026-12-10", type: "run", training_load: 999 },
    ];
    const s = loadSummary(acts, "2026-12-10");
    expect(s.yesterday).toBe(200);
    expect(s.acute7).toBe(200);
    expect(s.acwr).not.toBeNull();
  });
});

describe("weight trend", () => {
  it("fits kg per week and projects the goal date", () => {
    const pts = Array.from({ length: 10 }, (_, i) => ({ date: addDays("2026-11-12", i * 3), weight_kg: 85 - i * 0.15 }));
    const today = pts.at(-1)!.date;
    const trend = weeklyTrend(pts, today)!;
    expect(trend).toBeCloseTo(-0.35, 1);
    const when = projectedDate(pts.at(-1)!.weight_kg, 80, trend, today);
    expect(when).not.toBeNull();
    expect(projectedDate(83, 80, 0.2, today)).toBeNull();
  });
});

describe("merging trackers", () => {
  it("takes each metric from the highest-priority source that has it", () => {
    const days = mergeDays(
      [
        { date: "2026-12-10", source: "apple_health", steps: 9000, resting_hr: 58, hrv_ms: 40 },
        {
          date: "2026-12-10",
          source: "garmin",
          steps: 8500,
          resting_hr: null,
          extras: { body_battery_at_wake: 77, body_battery_latest: 64, data_until: "2026-12-10T01:13:00.000Z" },
        },
      ],
      [{ date: "2026-12-10", source: "garmin", total_min: 430, bedtime_local: "23:10:00", wake_local: "06:40:00" }],
    );
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      steps: 8500,
      resting_hr: 58,
      hrv_ms: 40,
      body_battery_wake: 77,
      body_battery_now: 64,
      data_until: "2026-12-10T01:13:00.000Z",
    });
    expect(days[0].sleep).toMatchObject({ total_min: 430, bedtime_local: "23:10", wake_local: "06:40" });
  });

  it("scores each requested day against its own history", () => {
    const rows = Array.from({ length: 35 }, (_, i) => ({ date: addDays("2026-11-06", i), source: "garmin", hrv_ms: 50 + (i % 3), resting_hr: 52 }));
    const scored = scoreDays(mergeDays(rows, []), [], ["2026-12-09", "2026-12-10"]);
    expect(scored.map((s) => s.date)).toEqual(["2026-12-09", "2026-12-10"]);
    expect(scored[1].readiness.calibrating).toBe(false);
  });
});

describe("dates", () => {
  it("handles ranges, chunks and time zones", () => {
    expect(dateRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(chunkRange("2026-09-12", "2026-12-10", 28)).toHaveLength(4);
    expect(localDate("Asia/Kuala_Lumpur", new Date("2026-12-10T17:30:00Z"))).toBe("2026-12-11");
    expect(formatMinutes(445)).toBe("7 ч 25 мин");
  });
});
