import { describe, expect, it } from "vitest";
import { dayContextLines, effectiveStatus, isPortionFactor, mealTypeByHour, repeatCandidates, scaleGrams, ANALYSIS_STALE_MS } from "../food/rules";

describe("food rules", () => {
  it("guesses the meal by hour", () => {
    expect(mealTypeByHour(8)).toBe("breakfast");
    expect(mealTypeByHour(13)).toBe("lunch");
    expect(mealTypeByHour(19)).toBe("dinner");
    expect(mealTypeByHour(23)).toBe("snack");
    expect(mealTypeByHour(2)).toBe("snack");
  });

  it("scales portions and accepts only the offered factors", () => {
    expect(scaleGrams(200, 0.5)).toBe(100);
    expect(scaleGrams(1, 0.5)).toBe(1);
    expect(scaleGrams(150, 1.5)).toBe(225);
    expect(isPortionFactor(0.75)).toBe(true);
    expect(isPortionFactor(3)).toBe(false);
  });

  it("marks an analysis that never came back as stale", () => {
    const now = Date.parse("2026-12-11T10:00:00Z");
    expect(effectiveStatus("analyzing", new Date(now - 60_000).toISOString(), now)).toBe("analyzing");
    expect(effectiveStatus("analyzing", new Date(now - ANALYSIS_STALE_MS - 1000).toISOString(), now)).toBe("stale");
    expect(effectiveStatus("ready", new Date(0).toISOString(), now)).toBe("ready");
  });

  it("offers each recent dish once, newest first, skipping ones already eaten today", () => {
    const meals = [
      { id: "a", title: "Овсянка с бананом", kcal: 420, local_date: "2026-12-09", eaten_at: "2026-12-09T01:00:00Z" },
      { id: "b", title: "овсянка  с бананом", kcal: 430, local_date: "2026-12-10", eaten_at: "2026-12-10T01:00:00Z" },
      { id: "c", title: "Nasi lemak", kcal: 650, local_date: "2026-12-10", eaten_at: "2026-12-10T05:00:00Z" },
      { id: "d", title: "Кофе", kcal: 0, local_date: "2026-12-10", eaten_at: "2026-12-10T06:00:00Z" },
      { id: "e", title: "Салат", kcal: 200, local_date: "2026-12-11", eaten_at: "2026-12-11T05:00:00Z" },
      { id: "f", title: "Салат", kcal: 210, local_date: "2026-12-08", eaten_at: "2026-12-08T05:00:00Z" },
    ];
    expect(repeatCandidates(meals, "2026-12-11").map((m) => m.id)).toEqual(["c", "b"]);
  });

  it("describes the day for the tip", () => {
    expect(dayContextLines({ kcal_target: 2100, protein_target: 140, eaten_kcal: 900.4, eaten_protein: 50, meals_before: 2 })).toEqual([
      "Цель на день: 2100 ккал, белок 140 г.",
      "До этого приёма за день съедено: 900 ккал, белок 50 г (приёмов: 2).",
    ]);
    expect(dayContextLines({ kcal_target: null, protein_target: null, eaten_kcal: 0, eaten_protein: 0, meals_before: 0 })[1]).toContain("первый");
  });
});
