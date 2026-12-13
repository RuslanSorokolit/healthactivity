import { describe, expect, it } from "vitest";
import { fatGauge, healthyWeightRange, healthyWeightText, muscleGauge, musclePercentile, proteinGauge, visceralGauge, waterGauge } from "../body/composition";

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
    expect(visceralGauge(11)).toMatchObject({ status: "выше нормы", tone: "warn", norm: "норма от 1 до 9" });
    expect(visceralGauge(30)!.at).toBe(20);
    expect(waterGauge(54.4, "male")).toMatchObject({ status: "в норме", tone: "good", norm: "норма 50–65%" });
    expect(proteinGauge(13.5)).toMatchObject({ status: "ниже нормы", tone: "warn" });
    expect(proteinGauge(21)!.status).toBe("выше нормы, это хорошо");
    expect(fatGauge(20, null, 36)).toBeNull();
  });
});
