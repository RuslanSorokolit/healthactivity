import { describe, expect, it } from "vitest";
import { localDay, localTime, mapHealthAutoExport, metricKey, toInstant, workoutType } from "../sources/apple/map";

describe("Health Auto Export helpers", () => {
  it("reads phone-local dates and instants", () => {
    expect(localDay("2026-12-10 07:30:00 +0800")).toBe("2026-12-10");
    expect(localTime("2026-12-10 07:30:00 +0800")).toBe("07:30:00");
    expect(toInstant("2026-12-10 07:30:00 +0800")).toBe("2026-12-09T23:30:00.000Z");
    expect(toInstant("2026-12-10T07:30:00+08:00")).toBe("2026-12-09T23:30:00.000Z");
    expect(localDay("garbage")).toBeNull();
  });

  it("normalizes metric names", () => {
    expect(metricKey("weight_&_body_mass")).toBe("weight_body_mass");
    expect(metricKey("Step Count")).toBe("step_count");
  });

  it("classifies workouts", () => {
    expect(workoutType("Outdoor Run")).toBe("run");
    expect(workoutType("Traditional Strength Training")).toBe("strength");
    expect(workoutType("Functional Strength Training")).toBe("strength");
    expect(workoutType("Outdoor Walk")).toBe("walk");
    expect(workoutType("Hiking")).toBe("hike");
    expect(workoutType("Indoor Cycling")).toBe("ride");
    expect(workoutType("Pool Swim")).toBe("swim");
    expect(workoutType("Yoga")).toBe("mobility");
    expect(workoutType("Elliptical")).toBe("cardio");
    expect(workoutType("High Intensity Interval Training")).toBe("hiit");
  });
});

describe("mapHealthAutoExport", () => {
  it("maps summarized daily metrics", () => {
    const { batch, from, to, unknownMetrics } = mapHealthAutoExport({
      data: {
        metrics: [
          { name: "step_count", units: "count", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 9123.4, source: "Watch|iPhone" }, { date: "2026-12-10 00:00:00 +0800", qty: 2100 }] },
          { name: "active_energy", units: "kJ", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 1673.6 }] },
          { name: "basal_energy_burned", units: "kcal", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 1400 }] },
          { name: "apple_exercise_time", units: "min", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 34 }] },
          { name: "walking_running_distance", units: "mi", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 4 }] },
          { name: "resting_heart_rate", units: "count/min", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 58.4 }] },
          { name: "heart_rate", units: "count/min", data: [{ date: "2026-12-09 00:00:00 +0800", Min: 51, Avg: 72, Max: 151 }] },
          { name: "heart_rate_variability", units: "ms", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 41.26 }] },
          { name: "blood_oxygen_saturation", units: "%", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 0.97 }] },
          { name: "apple_stand_hour", units: "count", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 10 }] },
        ],
      },
    });
    expect(from).toBe("2026-12-09");
    expect(to).toBe("2026-12-10");
    expect(unknownMetrics).toEqual(["apple_stand_hour"]);
    const d = batch.daily.find((r) => r.date === "2026-12-09")!;
    expect(d.steps).toBe(9123);
    expect(d.active_kcal).toBe(400);
    expect(d.total_kcal).toBe(1800);
    expect(d.intensity_moderate_min).toBe(34);
    expect(d.distance_m).toBe(6437);
    expect(d.resting_hr).toBe(58);
    expect(d.min_hr).toBe(51);
    expect(d.max_hr).toBe(151);
    expect(d.hrv_ms).toBe(41.3);
    expect(d.hrv_method).toBe("sdnn");
    expect(d.spo2_avg).toBe(97);
    expect(batch.daily.find((r) => r.date === "2026-12-10")!.steps).toBe(2100);
  });

  it("sums individual readings when data is not summarized", () => {
    const { batch } = mapHealthAutoExport({
      data: {
        metrics: [
          {
            name: "step_count",
            units: "count",
            data: [
              { date: "2026-12-09 08:00:00 +0800", qty: 1000 },
              { date: "2026-12-09 12:00:00 +0800", qty: 2500 },
            ],
          },
          { name: "resting_heart_rate", units: "count/min", data: [{ date: "2026-12-09 08:00:00 +0800", qty: 60 }, { date: "2026-12-09 20:00:00 +0800", qty: 56 }] },
        ],
      },
    });
    expect(batch.daily[0].steps).toBe(3500);
    expect(batch.daily[0].resting_hr).toBe(58);
  });

  it("maps aggregated sleep to the morning it ended and keeps the longest source", () => {
    const { batch } = mapHealthAutoExport({
      data: {
        metrics: [
          {
            name: "sleep_analysis",
            units: "hr",
            data: [
              {
                date: "2026-12-10 00:00:00 +0800",
                totalSleep: 6.5,
                asleep: 0,
                core: 4,
                deep: 1,
                rem: 1.5,
                awake: 0.25,
                inBed: 8,
                sleepStart: "2026-12-09 23:05:00 +0800",
                sleepEnd: "2026-12-10 06:35:00 +0800",
                inBedStart: "2026-12-09 22:45:00 +0800",
                inBedEnd: "2026-12-10 06:45:00 +0800",
                source: "Apple Watch",
              },
              { date: "2026-12-10 00:00:00 +0800", totalSleep: 5, asleep: 5, sleepStart: "2026-12-09 23:30:00 +0800", sleepEnd: "2026-12-10 06:30:00 +0800", source: "iPhone" },
            ],
          },
        ],
      },
    });
    expect(batch.sleep).toHaveLength(1);
    const s = batch.sleep[0];
    expect(s.date).toBe("2026-12-10");
    expect(s.total_min).toBe(390);
    expect(s.deep_min).toBe(60);
    expect(s.light_min).toBe(240);
    expect(s.rem_min).toBe(90);
    expect(s.awake_min).toBe(15);
    expect(s.bedtime_local).toBe("23:05:00");
    expect(s.wake_local).toBe("06:35:00");
    expect(s.start_at).toBe("2026-12-09T15:05:00.000Z");
  });

  it("builds nights from raw sleep samples", () => {
    const { batch } = mapHealthAutoExport({
      data: {
        metrics: [
          {
            name: "sleep_analysis",
            units: "hr",
            data: [
              { startDate: "2026-12-09 23:00:00 +0800", endDate: "2026-12-10 02:00:00 +0800", value: "Core", qty: 3 },
              { startDate: "2026-12-10 02:00:00 +0800", endDate: "2026-12-10 03:00:00 +0800", value: "Deep", qty: 1 },
              { startDate: "2026-12-10 03:00:00 +0800", endDate: "2026-12-10 06:00:00 +0800", value: "REM", qty: 3 },
            ],
          },
        ],
      },
    });
    expect(batch.sleep[0]).toMatchObject({ date: "2026-12-10", total_min: 420, deep_min: 60, bedtime_local: "23:00:00", wake_local: "06:00:00" });
  });

  it("maps workouts (version 2) and body measurements", () => {
    const { batch } = mapHealthAutoExport({
      data: {
        metrics: [
          { name: "weight_body_mass", units: "lb", data: [{ date: "2026-12-10 07:10:00 +0800", qty: 150 }] },
          { name: "body_fat_percentage", units: "%", data: [{ date: "2026-12-10 07:10:00 +0800", qty: 0.24 }] },
        ],
        workouts: [
          {
            id: "A1B2",
            name: "Outdoor Run",
            start: "2026-12-10 06:10:00 +0800",
            end: "2026-12-10 06:45:00 +0800",
            duration: 2100,
            activeEnergyBurned: { qty: 350.4, units: "kcal" },
            distance: { qty: 5.2, units: "km" },
            heartRate: { min: { qty: 98, units: "bpm" }, avg: { qty: 148.2, units: "bpm" }, max: { qty: 171, units: "bpm" } },
            elevationUp: { qty: 32, units: "m" },
          },
          { name: "Yoga", start: "2026-12-10 19:00:00 +0800", end: "2026-12-10 19:30:00 +0800", activeEnergy: { qty: 300, units: "kJ" } },
        ],
      },
    });
    expect(batch.body[0]).toMatchObject({ date: "2026-12-10", weight_kg: 68.04, body_fat_pct: 24 });
    const run = batch.activities.find((a) => a.type === "run")!;
    expect(run).toMatchObject({ source_record_id: "A1B2", local_date: "2026-12-10", duration_s: 2100, distance_m: 5200, kcal: 350, avg_hr: 148, max_hr: 171, elevation_gain_m: 32 });
    expect(run.start_at).toBe("2026-12-09T22:10:00.000Z");
    const yoga = batch.activities.find((a) => a.type === "mobility")!;
    expect(yoga).toMatchObject({ duration_s: 1800, kcal: 72, source_record_id: "2026-12-10 19:00:00 +0800|Yoga" });
  });

  it("ignores empty or malformed payloads", () => {
    expect(mapHealthAutoExport(null).batch.daily).toEqual([]);
    expect(mapHealthAutoExport({ data: { metrics: "x" } }).from).toBeNull();
  });
});
