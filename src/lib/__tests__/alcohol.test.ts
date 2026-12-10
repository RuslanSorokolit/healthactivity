import { describe, expect, it } from "vitest";
import { alcoholDays, alcoholForPrompt, alcoholLevel, drinkKcal, eveningOf, recoveryTips, standardDrinks, type DrinkRow } from "../alcohol/rules";
import { findPatterns, type LearnDay } from "../learning/patterns";
import { addDays } from "../utils/dates";

describe("alcohol rules", () => {
  it("counts standard drinks of 10 g and calories", () => {
    expect(standardDrinks(500, 5)).toBe(2);
    expect(standardDrinks(150, 12)).toBe(1.4);
    expect(standardDrinks(40, 40, 3)).toBe(3.8);
    expect(drinkKcal("beer", 500, 5)).toBe(208);
    expect(drinkKcal("spirits", 40, 40)).toBe(88);
  });

  it("puts drinks after midnight on the evening before", () => {
    const tz = "Asia/Kuala_Lumpur";
    expect(eveningOf(tz, new Date("2026-12-12T17:30:00Z"))).toBe("2026-12-12"); // 01:30 on the 13th
    expect(eveningOf(tz, new Date("2026-12-12T14:00:00Z"))).toBe("2026-12-12"); // 22:00
    expect(eveningOf(tz, new Date("2026-12-13T00:00:00Z"))).toBe("2026-12-13"); // 08:00
  });

  it("levels and tips", () => {
    expect(alcoholLevel(0)).toBe("none");
    expect(alcoholLevel(1.4)).toBe("light");
    expect(alcoholLevel(3)).toBe("moderate");
    expect(alcoholLevel(6)).toBe("heavy");
    expect(recoveryTips(1)).toEqual([]);
    expect(recoveryTips(6).length).toBeGreaterThan(3);
  });

  it("summarises evenings for the advice", () => {
    const row = (date: string, std: number): DrinkRow => ({ date, drank_at: `${date}T15:00:00Z`, kind: "beer", volume_ml: 500, abv: 5, count: 1, std_drinks: std, kcal: 200 });
    expect(alcoholForPrompt([], "2026-12-13", "UTC")).toBeNull();
    const rows = [row("2026-12-12", 2), row("2026-12-12", 2), row("2026-12-09", 1)];
    expect(alcoholDays(rows).map((d) => d.std_drinks)).toEqual([1, 4]);
    const p = alcoholForPrompt(rows, "2026-12-13", "UTC")!;
    expect(p.last_evening).toMatchObject({ date: "2026-12-12", portions: 4, level: "moderate" });
    expect(p.portions_7d).toBe(5);
  });
});

describe("alcohol patterns", () => {
  const day = (date: string, over: Partial<LearnDay>): LearnDay => ({
    date, steps: 8000, sleep_min: 420, sleep_score: 75, bedtime_min: 330, hrv: 50, rhr: 60, readiness: 70, stress: 30,
    workout_min: 0, workout_load: 0, workout_hour: null, energy: null, mood: null, focus: null, last_meal_hour: null,
    reaction_ms: null, focus_min: 0, focus_rating: null, caffeine_late: null, morning_light: null, breath: null, alcohol: 0,
    ...over,
  });

  it("finds lower HRV and worse sleep after drinking evenings", () => {
    const start = "2026-11-01";
    const drinking = new Set([3, 8, 13, 18, 23]);
    const days = Array.from({ length: 28 }, (_, i) => {
      const after = drinking.has(i - 1);
      return day(addDays(start, i), {
        alcohol: drinking.has(i) ? 4 : 0,
        hrv: after ? 38 + (i % 3) : 52 + (i % 4),
        sleep_score: after ? 62 + (i % 3) : 78 + (i % 4),
      });
    });
    const keys = findPatterns(days, 8000).map((p) => p.key);
    expect(keys).toContain("alcohol_hrv");
    expect(keys).toContain("alcohol_sleep");
  });

  it("stays silent for people who do not log alcohol", () => {
    const days = Array.from({ length: 28 }, (_, i) => day(addDays("2026-11-01", i), { alcohol: null, hrv: 50 + (i % 5) }));
    expect(findPatterns(days, 8000).some((p) => p.key.startsWith("alcohol"))).toBe(false);
  });
});
