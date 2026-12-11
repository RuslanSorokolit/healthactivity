import { describe, expect, it } from "vitest";
import {
  PA_DEFAULT,
  alcoholYears,
  bmiEquivalent,
  bmiYears,
  fatYears,
  visceralYears,
  chronologicalAge,
  computeBodyAge,
  estimateVo2,
  fitnessAgeOf,
  leversFor,
  missingFor,
  paIndexOf,
  rhrYears,
  rhythmYears,
  sleepYears,
  stepsYears,
  vo2Reference,
  type BodyAgeInput,
} from "../body-age/model";
import { bodyAgeInputOn, bodyAgeSeries, midSleep, workoutIntensity, type BodyAgeData } from "../body-age/window";
import { cacheOf } from "../body-age/cache";
import { mergeDays, type DayRecord } from "../data/days";
import { mapFitnessAge, mapVo2Max } from "../sources/garmin/map";
import { parseShortcut } from "../sources/apple/shortcut";
import { mapHealthAutoExport } from "../sources/apple/map";
import { addDays } from "../utils/dates";

const base: BodyAgeInput = {
  date: "2026-12-11",
  sex: "male",
  birthYear: 1990,
  heightCm: 180,
  weightKg: 94,
  waistCm: null,
  vo2: null,
  rhr: { value: 59, days: 14 },
  steps: { value: 6500, days: 14 },
  sleep: { hours: 7.2, nights: 14 },
  rhythm: { sdMin: 50, nights: 14 },
  pa: { index: PA_DEFAULT, source: "default", perWeek: null, minutes: null, hardShare: 0 },
  alcohol: null,
  hrv: null,
  coverageDays: 14,
};

describe("reference and fitness age", () => {
  it("follows the HUNT healthy means", () => {
    expect(vo2Reference(25, "male")).toBeCloseTo(53.9, 0);
    expect(vo2Reference(65, "male")).toBeCloseTo(39.1, 0);
    expect(vo2Reference(35, "female")).toBeCloseTo(40.3, 0);
  });
  it("inverts the reference", () => {
    expect(fitnessAgeOf(vo2Reference(42, "male"), "male")).toBeCloseTo(42, 5);
    expect(fitnessAgeOf(70, "male")).toBe(18);
  });
  it("uses a mid-year birthday", () => {
    expect(chronologicalAge(1990, "2026-12-11")).toBeCloseTo(36.45, 1);
  });
});

describe("NTNU estimate", () => {
  it("matches the published BMI equation", () => {
    const e = estimateVo2({ sex: "male", age: 36, bmi: 24, waistCm: null, rhr: 60, pa: 8.5 })!;
    expect(e.value).toBeCloseTo(92.05 - 0.327 * 36 - 0.933 * 24 - 0.167 * 60 + 0.257 * 8.5, 1);
    expect(e.method).toBe("bmi");
  });
  it("prefers the waist equation", () => {
    const e = estimateVo2({ sex: "female", age: 34, bmi: 22, waistCm: 76, rhr: 64, pa: 5 })!;
    expect(e.method).toBe("waist");
    expect(e.value).toBeCloseTo(74.74 - 0.247 * 34 - 0.259 * 76 - 0.114 * 64 + 0.198 * 5, 1);
  });
});

describe("activity index", () => {
  const d = (date: string, minutes: number, intensity: 0 | 5 | 10) => ({ date, minutes, intensity });
  it("is zero without sweaty sessions", () => {
    expect(paIndexOf([d("2026-12-01", 60, 0)], 28).index).toBe(0);
  });
  it("scores 2–3 sweaty 45-minute sessions a week as 8.5", () => {
    const days = Array.from({ length: 10 }, (_, i) => d(addDays("2026-11-14", i * 3), 45, 5));
    const p = paIndexOf(days, 28);
    expect(p.perWeek).toBeCloseTo(2.5, 1);
    expect(p.index).toBeCloseTo(8.5, 1);
  });
  it("counts hard sessions as near exhaustion", () => {
    const days = Array.from({ length: 20 }, (_, i) => d(addDays("2026-11-14", i), 40, 10));
    expect(paIndexOf(days, 28).index).toBeCloseTo(14.5, 1);
  });
  it("classifies workouts by pulse", () => {
    const hrMax = 208 - 0.7 * 36;
    expect(workoutIntensity({ local_date: "x", type: "run", duration_s: 1800, avg_hr: 160 }, hrMax)).toBe(10);
    expect(workoutIntensity({ local_date: "x", type: "run", duration_s: 1800, avg_hr: 130 }, hrMax)).toBe(5);
    expect(workoutIntensity({ local_date: "x", type: "walk", duration_s: 1800, avg_hr: 95 }, hrMax)).toBe(0);
    expect(workoutIntensity({ local_date: "x", type: "strength", duration_s: 1800, avg_hr: 100 }, hrMax)).toBe(5);
    expect(workoutIntensity({ local_date: "x", type: "walk", duration_s: 1800, avg_hr: null }, hrMax)).toBe(0);
  });
});

describe("factor curves", () => {
  it("are neutral in the healthy middle", () => {
    expect(rhrYears(60)).toBe(0);
    expect(bmiYears(23)).toBe(0);
    expect(stepsYears(7000, 36)).toBeCloseTo(0, 5);
    expect(sleepYears(7.5)).toBe(0);
    expect(rhythmYears(60)).toBe(0);
    expect(alcoholYears(50)).toBe(0);
  });
  it("move the right way and stay capped", () => {
    expect(rhrYears(80)).toBeGreaterThan(3);
    expect(rhrYears(40)).toBe(-1.5);
    expect(bmiYears(30)).toBeCloseTo(2.1, 1);
    expect(stepsYears(3500, 36)).toBeCloseTo(2.56, 1);
    expect(stepsYears(20000, 36)).toBeCloseTo(-2, 1);
    expect(sleepYears(5)).toBe(2);
    expect(rhythmYears(20)).toBe(-0.5);
    expect(alcoholYears(300)).toBeGreaterThan(1.5);
  });
});

describe("body age", () => {
  it("needs birth year, sex, pulse and weight", () => {
    expect(missingFor({ ...base, sex: null, rhr: null })).toEqual(["sex", "rhr"]);
    expect(computeBodyAge({ ...base, birthYear: null })).toBeNull();
    expect(missingFor({ ...base, weightKg: null })).toEqual(["body"]);
    // With a watch VO2max the weight is optional.
    expect(missingFor({ ...base, weightKg: null, vo2: { value: 45, source: "garmin", date: "2026-12-01" } })).toEqual([]);
  });

  it("gives a sensible estimate for an overweight man without workouts data", () => {
    const r = computeBodyAge(base)!;
    expect(r.chronological).toBeCloseTo(36.45, 1);
    expect(r.bodyAge).toBeGreaterThan(38);
    expect(r.bodyAge).toBeLessThan(44);
    expect(r.preliminary).toBe(true);
    expect(r.reasons).toContain("pa_default");
    expect(r.vo2.method).toBe("bmi");
    const sum = r.factors.reduce((s, f) => s + f.years, 0);
    expect(r.delta).toBeCloseTo(sum, 1);
  });

  it("makes a fit, light person younger", () => {
    const r = computeBodyAge({
      ...base,
      weightKg: 74,
      vo2: { value: 54, source: "garmin", date: "2026-12-05" },
      rhr: { value: 50, days: 20 },
      steps: { value: 11000, days: 20 },
      rhythm: { sdMin: 25, nights: 20 },
      pa: { index: 12, source: "watch", perWeek: 4, minutes: 50, hardShare: 0.3 },
      coverageDays: 28,
    })!;
    expect(r.bodyAge).toBeLessThan(r.chronological - 3);
    expect(r.preliminary).toBe(false);
    expect(r.vo2.method).toBe("measured");
  });

  it("offers levers that add up to an achievable age", () => {
    const { levers, achievable } = leversFor(base);
    const r = computeBodyAge(base)!;
    expect(levers.map((l) => l.key)).toEqual(expect.arrayContaining(["training", "weight", "steps"]));
    expect(levers.every((l) => l.gain > 0)).toBe(true);
    expect(achievable!).toBeLessThan(r.bodyAge - 1);
    const weight = levers.find((l) => l.key === "weight")!;
    expect(weight.to).toBeCloseTo(89.3, 1);
    // The person's own goal wins.
    expect(leversFor(base, { weightGoalKg: 85 }).levers.find((l) => l.key === "weight")!.to).toBe(85);
  });

  it("scales a measured VO2max when weight goes down", () => {
    const input = { ...base, vo2: { value: 40, source: "garmin", date: "2026-12-01" } };
    const w = leversFor(input).levers.find((l) => l.key === "weight");
    expect(w).toBeTruthy();
    expect(w!.gain).toBeGreaterThan(0.5);
  });
});

describe("body by smart-scale fat", () => {
  it("maps fat % to the BMI it typically goes with (Deurenberg 1991)", () => {
    // 36-year-old man, 27 % fat ≈ BMI 29.1 — about what his weight says (28.9).
    expect(bmiEquivalent(27.1, 36.45, "male")).toBeCloseTo(29.1, 1);
    // A woman of 30 at 30 % fat ≈ BMI 24.
    expect(bmiEquivalent(30, 30, "female")).toBeCloseTo(23.75, 1);
  });

  it("does not count muscle as fat and catches high fat at a normal weight", () => {
    // Muscular: BMI 28, but 15 % fat → no body years.
    expect(fatYears(15, 36, "male")).toBe(0);
    // Normal weight, high fat: 32 % at 36 → BMI-equivalent ≈ 33.
    expect(fatYears(32, 36, "male")).toBeGreaterThan(3);
    // Very low fat costs a little, capped.
    expect(fatYears(4, 36, "male")).toBeCloseTo(1.2, 5);
    expect(fatYears(2, 30, "female")).toBe(2);
  });

  it("adds a little for visceral fat above 9", () => {
    expect(visceralYears(9)).toBe(0);
    expect(visceralYears(11)).toBeCloseTo(0.4, 5);
    expect(visceralYears(40)).toBe(2);
  });

  it("uses the scale instead of BMI and offers fat loss as the lever", () => {
    const input: BodyAgeInput = { ...base, weightKg: 93.6, composition: { fatPct: 27.1, visceral: 11, date: "2026-11-11" } };
    const r = computeBodyAge(input)!;
    expect(r.body.by).toBe("fat");
    expect(r.body.fatPct).toBe(27.1);
    expect(r.body.bmiEq).toBeCloseTo(29.1, 1);
    const body = r.factors.find((f) => f.key === "body")!;
    expect(body.years).toBeCloseTo(bmiYears(bmiEquivalent(27.1, r.chronological, "male")) + 0.4, 1);
    const w = leversFor(input).levers.find((l) => l.key === "weight")!;
    expect(w.fatFrom).toBe(27.1);
    expect(w.fatTo!).toBeLessThan(27.1);
    // 5 % down first (not all the way to 20 % fat at once).
    expect(w.to).toBeCloseTo(88.9, 1);
    // A muscular man with the same weight gets no body years and no weight lever.
    const lean = { ...input, composition: { fatPct: 15, visceral: 6, date: "2026-11-11" } };
    expect(computeBodyAge(lean)!.factors.find((f) => f.key === "body")!.years).toBe(0);
    expect(leversFor(lean).levers.find((l) => l.key === "weight")).toBeUndefined();
  });

  it("takes the newest scale reading from the last two months", () => {
    const data: BodyAgeData = {
      profile: { sex: "male", birth_year: 1990, height_cm: 180 },
      days: [],
      activities: [],
      weights: [
        { date: "2026-09-01", weight_kg: 96, waist_cm: null, body_fat_pct: 29, visceral_fat: 13 },
        { date: "2026-11-11", weight_kg: 93.6, waist_cm: null, body_fat_pct: 27.1, visceral_fat: 11 },
        { date: "2026-12-10", weight_kg: 93, waist_cm: null, body_fat_pct: null, visceral_fat: null },
      ],
      drinks: null,
    };
    const i = bodyAgeInputOn(data, "2026-12-11");
    expect(i.weightKg).toBe(93);
    expect(i.composition).toEqual({ fatPct: 27.1, visceral: 11, date: "2026-11-11" });
    // Older than 60 days: back to BMI.
    expect(bodyAgeInputOn(data, "2027-02-01").composition).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// From stored days
// ---------------------------------------------------------------------------

function day(date: string, p: Partial<DayRecord>): DayRecord {
  const [d] = mergeDays([{ date, source: "garmin", ...p }], []);
  return { ...d, ...p, date };
}

describe("inputs from stored days", () => {
  const today = "2026-12-11";
  const days: DayRecord[] = [];
  for (let i = 40; i >= 0; i--) {
    const date = addDays(today, -i);
    days.push(
      day(date, {
        steps: 8000 + (i % 3) * 500,
        resting_hr: 58 + (i % 4),
        intensity_vigorous_min: i % 3 === 0 ? 25 : 0,
        intensity_moderate_min: 20,
        sleep: {
          source: "garmin", start_at: null, end_at: null, bedtime_local: i % 2 ? "23:30" : "00:10", wake_local: "07:30",
          total_min: 420, deep_min: null, light_min: null, rem_min: null, awake_min: null, score: null, need_min: null,
          avg_hr: null, avg_spo2: null, lowest_spo2: null, avg_respiration: null, avg_stress: null, awake_count: null,
        },
        vo2max: i === 20 ? 46 : null,
        vo2max_source: i === 20 ? "garmin" : null,
      }),
    );
  }
  const data: BodyAgeData = {
    profile: { sex: "male", birth_year: 1990, height_cm: 180 },
    days,
    activities: [],
    weights: [{ date: "2026-12-01", weight_kg: 82, waist_cm: null }],
    drinks: [{ date: "2026-12-05", std_drinks: 4 }],
  };

  it("reads a 28-day window", () => {
    const input = bodyAgeInputOn(data, today);
    expect(input.coverageDays).toBe(28);
    expect(input.rhr!.value).toBeGreaterThanOrEqual(58);
    expect(input.steps!.value).toBeGreaterThanOrEqual(8000);
    expect(input.sleep!.hours).toBe(7);
    expect(input.rhythm!.sdMin).toBeGreaterThan(5);
    expect(input.vo2).toEqual({ value: 46, source: "garmin", date: addDays(today, -20) });
    expect(input.pa.source).toBe("watch");
    expect(input.pa.index).toBeGreaterThan(6);
    // 4 drinks since the log started 7 days ago: 40 g a week.
    expect(input.alcohol!.gramsWeek).toBeCloseTo(40, 0);
    expect(input.weightKg).toBe(82);
  });

  it("builds a series and a cache", () => {
    const series = bodyAgeSeries(data, addDays(today, -14), today);
    expect(series.length).toBe(15);
    expect(series.at(-1)!.date).toBe(today);
    const cache = cacheOf(
      {
        today,
        input: bodyAgeInputOn(data, today),
        result: computeBodyAge(bodyAgeInputOn(data, today)),
        missing: [],
        levers: [],
        achievable: null,
        series,
        change28: null,
      },
      null,
    )!;
    expect(cache.weekly.at(-1)!.d).toBe(today);
    expect(cache.weekly.length).toBe(3);
    expect(cache.baseline?.date).toBe(series[0].date);
  });

  it("finds the middle of the night across midnight", () => {
    // 03:00 is 15 hours after noon.
    expect(midSleep("23:00", "07:00")).toBe(15 * 60);
    expect(midSleep("01:00", "09:00")).toBe((13 * 60 + 21 * 60) / 2);
  });
});

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

describe("VO2max from trackers", () => {
  it("maps Garmin max metrics", () => {
    const rows = mapVo2Max([
      { userId: 1, generic: { calendarDate: "2026-12-09", vo2MaxPreciseValue: 45.3, vo2MaxValue: 45, fitnessAge: 33 }, cycling: null },
      { userId: 1, generic: null, cycling: { calendarDate: "2026-12-10", vo2MaxPreciseValue: 48.1 } },
      { userId: 1, generic: { calendarDate: "2026-12-11", vo2MaxPreciseValue: null } },
    ]);
    expect(rows).toEqual([
      { date: "2026-12-09", source: "garmin", extras: { vo2max: 45.3, vo2max_sport: "running", garmin_fitness_age: 33 } },
      { date: "2026-12-10", source: "garmin", extras: { vo2max: 48.1, vo2max_sport: "cycling" } },
    ]);
  });

  it("maps Garmin fitness age", () => {
    const row = mapFitnessAge(
      {
        chronologicalAge: 36,
        fitnessAge: 41.2,
        achievableFitnessAge: 34,
        components: { rhr: { value: 59 }, bmi: { value: 29, targetValue: 24.9, improvementValue: 3.1 }, vigorousDaysAvg: { value: 0.5, targetValue: 3 } },
      },
      "2026-12-11",
    )!;
    expect(row.date).toBe("2026-12-11");
    expect(row.extras).toMatchObject({ garmin_fitness_age: 41.2, garmin_fitness_age_achievable: 34 });
    expect((row.extras!.garmin_fitness_age_components as Record<string, unknown>).bmi).toEqual({ value: 29, target: 24.9, improvement: 3.1 });
    expect(mapFitnessAge({}, "2026-12-11")).toBeNull();
  });

  it("reads the optional #vo2 shortcut section", () => {
    const body = ["#steps", "2026-12-09", "2026-12-10", "5000", "6000", "#vo2", "2026-12-08T18:00:00+08:00", "41,2"].join("\n");
    const r = parseShortcut(body, "Asia/Kuala_Lumpur", "2026-12-11");
    expect(r.counts.vo2).toBe(1);
    expect(r.batch.daily.find((d) => d.date === "2026-12-08")?.extras?.vo2max).toBe(41.2);
  });

  it("reads Apple Cardio Fitness from Health Auto Export", () => {
    const r = mapHealthAutoExport({ data: { metrics: [{ name: "vo2_max", units: "ml/(kg·min)", data: [{ date: "2026-12-09 18:00:00 +0800", qty: 38.4 }] }] } });
    expect(r.batch.daily[0].extras?.vo2max).toBe(38.4);
  });

  it("merges VO2max into the day record", () => {
    const [d] = mergeDays([{ date: "2026-12-09", source: "apple_health", extras: { vo2max: 38.4 } }], []);
    expect(d.vo2max).toBe(38.4);
    expect(d.vo2max_source).toBe("apple_health");
  });
});
