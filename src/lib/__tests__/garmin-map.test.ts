import { describe, expect, it } from "vitest";
import {
  activityRows,
  dailySummaryRows,
  hrvRows,
  localClock,
  mapActivity,
  mapBodyBattery,
  mapDailySummary,
  mapHrv,
  mapSleep,
  mapWeights,
  normalizeActivityType,
  sleepRows,
  toIsoInstant,
} from "../sources/garmin/map";

describe("daily summary", () => {
  it("maps the real v2 dailysummaries shape (Vivoactive 5, Dec 2026)", () => {
    const d = mapDailySummary({
      calendarDate: "2026-12-10",
      stress: {
        avgLevel: 19,
        maxLevel: 71,
        qualifier: "unknown",
        restDurationInMillis: 8340000,
        highStressDurationInMillis: 600000,
      },
      pulseOx: {},
      calories: { burnedTotal: 2244, burnedActive: 197, burnedResting: 2047 },
      movement: {
        steps: { goal: 7500, value: 5537, distanceInMeters: 4549 },
        pushes: {},
        floorsAscended: { goal: 10 },
        floorsDescended: {},
      },
      heartRate: { maxValue: 103, minValue: 62, restingValue: 66 },
      bodyBattery: { maxValue: 79, minValue: 67, latestValue: 68, chargedValue: 4, drainedValue: 15 },
      respiration: { avgValue: 14, maxValue: 22, minValue: 8 },
      intensityMinutes: { goal: 150, moderate: 0, vigorous: 0 },
      wellnessChronology: { endTimestampGmt: "2026-12-10T13:19:00.0", endTimestampLocal: "2026-12-10T21:19:00.0" },
      includesActivityData: false,
      includesWellnessData: true,
    })!;
    expect(d).toMatchObject({
      date: "2026-12-10",
      steps: 5537,
      step_goal: 7500,
      distance_m: 4549,
      total_kcal: 2244,
      active_kcal: 197,
      floors: null,
      resting_hr: 66,
      min_hr: 62,
      max_hr: 103,
      stress_avg: 19,
      body_battery_high: 79,
      body_battery_low: 67,
      body_battery_charged: 4,
      body_battery_drained: 15,
      respiration_avg: 14,
      intensity_moderate_min: 0,
      intensity_vigorous_min: 0,
      spo2_avg: null,
    });
    expect(d.extras).toMatchObject({
      body_battery_latest: 68,
      stress_rest_min: 139,
      stress_high_min: 10,
      resting_kcal: 2047,
      data_until: "2026-12-10T13:19:00.000Z",
    });
  });

  it("maps the v2 range shape with nested values", () => {
    const rows = dailySummaryRows({
      data: [
        {
          calendarDate: "2026-12-09",
          movement: { steps: { value: 9876, goal: 8000 }, floorsAscended: { value: 7 } },
          heartRate: { restingValue: 52, minValue: 48, maxValue: 151 },
          bodyBattery: { maxValue: 88, minValue: 21, atWakeValue: 85 },
          stress: { avgLevel: 31.6 },
        },
      ],
    });
    expect(rows).toHaveLength(1);
    const d = mapDailySummary(rows[0])!;
    expect(d).toMatchObject({
      date: "2026-12-09",
      source: "garmin",
      steps: 9876,
      step_goal: 8000,
      floors: 7,
      resting_hr: 52,
      body_battery_high: 88,
      body_battery_low: 21,
      stress_avg: 31.6,
    });
    expect(d.extras?.body_battery_at_wake).toBe(85);
  });

  it("maps the flat single-day shape and ignores Garmin's negative 'no data' markers", () => {
    const d = mapDailySummary({
      calendarDate: "2026-12-10",
      totalSteps: 1200,
      restingHeartRate: 55,
      averageStressLevel: -1,
      bodyBatteryHighestValue: -2,
      activeKilocalories: 120.4,
    })!;
    expect(d.steps).toBe(1200);
    expect(d.resting_hr).toBe(55);
    expect(d.stress_avg).toBeNull();
    expect(d.body_battery_high).toBeNull();
    expect(d.active_kcal).toBe(120);
  });

  it("drops empty shells for days without the watch", () => {
    expect(mapDailySummary({ calendarDate: "2026-12-01", dailyStepGoal: 8000 })).toBeNull();
    expect(mapDailySummary({ foo: 1 })).toBeNull();
  });
});

describe("sleep", () => {
  const night = {
    dailySleepDTO: {
      calendarDate: "2026-12-10",
      sleepTimeSeconds: 26700,
      deepSleepSeconds: 5400,
      lightSleepSeconds: 14400,
      remSleepSeconds: 6900,
      awakeSleepSeconds: 900,
      sleepStartTimestampGMT: 1796838000000,
      sleepEndTimestampGMT: 1796865600000,
      sleepStartTimestampLocal: 1796866800000,
      sleepEndTimestampLocal: 1796894400000,
      sleepScores: { overall: { value: 81, qualifierKey: "GOOD" } },
      sleepNeed: { actual: 470 },
      averageSpO2Value: 95.2,
      lowestSpO2Value: 88,
      avgSleepStress: 14.5,
    },
  };

  it("unwraps dailySleepDTO and converts seconds to minutes", () => {
    const s = mapSleep(sleepRows([night])[0])!;
    expect(s).toMatchObject({
      date: "2026-12-10",
      total_min: 445,
      deep_min: 90,
      light_min: 240,
      rem_min: 115,
      awake_min: 15,
      score: 81,
      need_min: 470,
      avg_spo2: 95.2,
      lowest_spo2: 88,
    });
    expect(s.start_at).toBe(new Date(1796838000000).toISOString());
    expect(s.extras?.quality).toBe("GOOD");
  });

  it("skips dates with no recorded sleep", () => {
    expect(mapSleep({ calendarDate: "2026-12-10", sleepTimeSeconds: 0 })).toBeNull();
  });
});

describe("hrv", () => {
  it("reads lastNightAvg and the balanced range", () => {
    const rows = hrvRows({
      hrvSummaries: [
        { calendarDate: "2026-12-10", lastNightAvg: 48, weeklyAvg: 51, status: "BALANCED", baseline: { balancedLow: 44, balancedUpper: 58 } },
        { calendarDate: "2026-12-09" },
      ],
    });
    const mapped = rows.map(mapHrv);
    expect(mapped[0]).toMatchObject({ hrv_ms: 48, hrv_weekly_avg: 51, hrv_status: "BALANCED", hrv_baseline_low: 44, hrv_baseline_high: 58 });
    expect(mapped[1]).toBeNull();
  });
});

describe("body battery report", () => {
  it("computes high and low from both array layouts", () => {
    const a = mapBodyBattery({ date: "2026-12-10", charged: 60, drained: 55, bodyBatteryValuesArray: [[1, 40], [2, 92], [3, 18]] })!;
    expect(a).toMatchObject({ body_battery_high: 92, body_battery_low: 18, body_battery_charged: 60 });
    const b = mapBodyBattery({ date: "2026-12-10", bodyBatteryValuesArray: [[1, "MEASURED", 70, 2], [2, "MEASURED", 30, 2]] })!;
    expect(b).toMatchObject({ body_battery_high: 70, body_battery_low: 30 });
  });
});

describe("activities", () => {
  it("normalises activity types", () => {
    expect(normalizeActivityType("treadmill_running")).toBe("run");
    expect(normalizeActivityType("indoor_cycling")).toBe("ride");
    expect(normalizeActivityType("strength_training")).toBe("strength");
    expect(normalizeActivityType("yoga")).toBe("mobility");
    expect(normalizeActivityType("hiking")).toBe("hike");
    expect(normalizeActivityType("walking")).toBe("walk");
    expect(normalizeActivityType(null)).toBe("other");
  });

  it("maps a list entry with HR zones and training load", () => {
    const rows = activityRows([
      {
        activityId: 123456789,
        activityName: "Утренний бег",
        activityType: { typeKey: "running" },
        startTimeLocal: "2026-12-10 06:40:00",
        startTimeGMT: "2026-12-09 22:40:00",
        duration: 2710.4,
        distance: 6012.3,
        calories: 455.2,
        averageHR: 148.6,
        maxHR: 171,
        hrTimeInZone_1: 120,
        hrTimeInZone_2: 900.5,
        hrTimeInZone_3: 1500,
        activityTrainingLoad: 112.7,
        aerobicTrainingEffect: 3.4,
      },
    ]);
    const a = mapActivity(rows[0])!;
    expect(a).toMatchObject({
      source_record_id: "123456789",
      type: "run",
      local_date: "2026-12-10",
      start_at: "2026-12-09T22:40:00.000Z",
      duration_s: 2710,
      kcal: 455,
      avg_hr: 149,
      hr_zones_s: [120, 901, 1500, 0, 0],
      training_load: 112.7,
    });
  });
});

describe("weights", () => {
  it("finds weights nested anywhere and converts grams to kg", () => {
    const rows = mapWeights({
      dailyWeightSummaries: [
        { summaryDate: "2026-12-08", allWeightMetrics: [{ samplePk: 1, calendarDate: "2026-12-08", weight: 82450, timestampGMT: 1796700000000, bodyFat: 18.2 }] },
        { summaryDate: "2026-12-09", latestWeight: { samplePk: 2, calendarDate: "2026-12-09", weight: 82100, timestampGMT: 1796790000000 } },
      ],
    });
    expect(rows.map((r) => [r.date, r.weight_kg])).toEqual([
      ["2026-12-08", 82.45],
      ["2026-12-09", 82.1],
    ]);
    expect(rows[0].body_fat_pct).toBe(18.2);
  });
});

describe("timestamps", () => {
  it("parses Garmin GMT text as UTC and local epoch as wall clock", () => {
    expect(toIsoInstant("2026-12-09 22:40:00")).toBe("2026-12-09T22:40:00.000Z");
    expect(localClock(Date.UTC(2026, 11, 9, 23, 5))).toBe("23:05");
    expect(localClock("2026-12-10 06:58:00")).toBe("06:58");
  });
});
