import { describe, expect, it } from "vitest";
import { changeSince, fatGauge, healthyWeightRange, healthyWeightText, muscleGauge, musclePercentile, proteinGauge, visceralGauge, waterGauge } from "../body/composition";
import { waistDue, waistForPrompt, waistGauge, waistNorm, type WaistPoint } from "../body/waist";

describe("composition norms on the card", () => {
  it("healthy weight comes from the person's own fat-free mass, not from height", () => {
    // Man, 36, 94.3 kg at 27.3% fat (68.6 kg fat-free): healthy 14–20% fat with the same muscle.
    const h = healthyWeightRange(94.3, 27.3, "male", 36)!;
    expect(h).toMatchObject({ lo: 80, hi: 85, fatLo: 14, fatHi: 20 });
    expect(h.fatFreeKg).toBeCloseTo(68.6, 1);
    // Woman, 34, 76.6 kg at 36.5% fat: healthy 27–33%.
    expect(healthyWeightRange(76.6, 36.5, "female", 34)).toMatchObject({ lo: 67, hi: 72, fatLo: 27, fatHi: 33 });
    expect(healthyWeightRange(80, 20, null, 36)).toBeNull();
    expect(healthyWeightRange(80, null, "male", 36)).toBeNull();
  });

  it("explains today's weight, the goal and the scale's own BMI number in plain words", () => {
    const h = healthyWeightRange(94.3, 27.3, "male", 36)!;
    const t = healthyWeightText(h, 94.3, 27.3, "male", 36, 85, 70);
    expect(t.now).toBe("Сейчас 94,3 кг — на 9 кг выше здорового веса.");
    expect(t.nowTone).toBe("warn");
    expect(t.goal).toBe("Ваша цель 85 кг — как раз в этом диапазоне.");
    expect(t.scale).toBe("Весы советуют 70 кг: они считают только по росту и не видят мышцы.");
    // A goal far below the range would cost muscle; one above it is a first step.
    expect(healthyWeightText(h, 94.3, 27.3, "male", 36, 70, null).goal).toContain("слишком низкая");
    expect(healthyWeightText(h, 94.3, 27.3, "male", 36, 77, null).goal).toContain("спортивная форма");
    expect(healthyWeightText(h, 94.3, 27.3, "male", 36, 90, null).goal).toContain("первый шаг");
    // In range: no scolding.
    const fit = healthyWeightRange(82, 17, "male", 36)!;
    expect(healthyWeightText(fit, 82, 17, "male", 36, null, null)).toMatchObject({ now: "Сейчас 82 кг — это здоровый вес.", nowTone: "good", goal: null, scale: null });
  });

  it("muscle is compared by fat-free mass index percentiles (NHANES III)", () => {
    expect(musclePercentile(68.6, 180, "male")).toBeCloseTo(86, 0);
    expect(musclePercentile(19.16 * 3.24, 180, "male")).toBeCloseTo(50, 5);
    expect(musclePercentile(48.6, "170.0" as unknown as number, "female")).toBeCloseTo(74, 0);
    expect(musclePercentile(40, 180, "male")).toBe(5);
    expect(musclePercentile(68.6, null, "male")).toBeNull();
    const g = muscleGauge(94.3, 27.3, 180, "male")!;
    expect(g.status).toBe("больше, чем у 8 из 10 мужчин");
    expect(g.tone).toBe("good");
    expect(muscleGauge(60, 30, 175, "male")!.status).toBe("мало");
  });

  it("each bar says the norm and colors the reading's zone", () => {
    const fat = fatGauge(27.3, "male", 36)!;
    expect(fat).toMatchObject({ status: "намного выше нормы", tone: "bad", norm: "норма 8–20%" });
    expect(fat.bands.map((b) => b.tone)).toEqual(["warn", "good", "warn", "bad"]);
    expect(fat.bands[0].from).toBe(fat.min);
    expect(fat.bands.at(-1)!.to).toBe(fat.max);
    expect(visceralGauge(11)).toMatchObject({ status: "выше нормы на 2", tone: "warn", norm: "норма до 9" });
    expect(visceralGauge(9)).toMatchObject({ status: "в норме", tone: "good" });
    expect(visceralGauge(16)).toMatchObject({ status: "намного выше нормы", tone: "bad" });
    expect(visceralGauge(30)!.at).toBe(20);
    expect(waterGauge(54.4, "male")).toMatchObject({ status: "в норме", tone: "good", norm: "норма 50–65%" });
    expect(proteinGauge(13.5)).toMatchObject({ status: "ниже нормы", tone: "warn" });
    expect(proteinGauge(21)!.status).toBe("выше нормы, это хорошо");
    expect(fatGauge(20, null, 36)).toBeNull();
  });

  it("change over a month compares whole readings: a month ago, or the first one with less history", () => {
    // Ruslan's visceral fat: 12 in October, 11 for a month, 10 today.
    const v = [
      { date: "2026-10-22", value: 12 },
      { date: "2026-10-30", value: 11 },
      { date: "2026-11-11", value: 11 },
      { date: "2026-12-13", value: 11 },
      { date: "2026-12-16", value: 10 },
    ];
    expect(changeSince(v, "2026-12-16")).toEqual({ before: 11, now: 10, beforeDate: "2026-11-11", span: "month" });
    // Two weeks of history: against the first reading.
    expect(changeSince([{ date: "2026-12-01", value: 98 }, { date: "2026-12-15", value: 96 }], "2026-12-16")).toMatchObject({ before: 98, now: 96, span: "first" });
    // Less than a week, or nothing within two months back: no line.
    expect(changeSince([{ date: "2026-12-12", value: 98 }, { date: "2026-12-15", value: 96 }], "2026-12-16")).toBeNull();
    expect(changeSince([{ date: "2026-08-01", value: 99 }, { date: "2026-12-15", value: 96 }], "2026-12-16")).toBeNull();
    expect(changeSince([], "2026-12-16")).toBeNull();
  });
});

const wp = (date: string, cm: number, weight: number | null = null): WaistPoint => ({ id: date, source: "manual", date, measured_at: `${date}T01:00:00Z`, waist_cm: cm, weight_kg: weight });

describe("waist", () => {
  it("norm is half the height (NICE), WHO cut-offs without a height", () => {
    expect(waistNorm("male", 180)).toEqual({ max: 90, high: 108, by: "height" });
    expect(waistNorm("female", "165")).toEqual({ max: 83, high: 99, by: "height" });
    expect(waistNorm("male", null)).toEqual({ max: 94, high: 102, by: "sex" });
    expect(waistNorm("female", null)).toEqual({ max: 80, high: 88, by: "sex" });
    expect(waistNorm(null, null)).toBeNull();
  });

  it("the bar says how far above the norm the waist is", () => {
    expect(waistGauge(96, "male", 180)).toMatchObject({ status: "выше нормы на 6 см", tone: "warn", norm: "норма до 90 см — половина роста" });
    expect(waistGauge(88, "male", 180)).toMatchObject({ status: "в норме", tone: "good" });
    expect(waistGauge(110, "male", 180)).toMatchObject({ status: "намного выше нормы, на 20 см", tone: "bad" });
    expect(waistGauge(96, null, null)).toBeNull();
  });

  it("reminds a week after the last measurement and gives up after four weeks", () => {
    expect(waistDue([], "2026-12-16")).toBeNull();
    expect(waistDue([wp("2026-12-12", 96)], "2026-12-16")).toMatchObject({ daysSince: 4, due: false, remind: false, nextDate: "2026-12-19" });
    expect(waistDue([wp("2026-12-09", 96)], "2026-12-16")).toMatchObject({ daysSince: 7, due: true, remind: true });
    expect(waistDue([wp("2026-11-10", 96)], "2026-12-16")).toMatchObject({ due: true, remind: false });
  });

  it("gives the advice the latest waist, its zone and the change", () => {
    const pts = [wp("2026-11-10", 98, 94), wp("2026-11-24", 97), wp("2026-12-15", 96)];
    expect(waistForPrompt(pts, "2026-12-16", "male", 180)).toEqual({
      cm: 96,
      days_ago: 1,
      norm_max_cm: 90,
      zone: "high",
      change_cm: -2,
      change_days: 35,
      measurements_60d: 3,
    });
    expect(waistForPrompt([wp("2026-09-01", 98)], "2026-12-16", "male", 180)).toBeNull();
  });
});
