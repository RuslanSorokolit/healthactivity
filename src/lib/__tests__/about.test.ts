import { describe, expect, it } from "vitest";
import { aboutGaps, gapsText, healthFoodLines, healthForPrompt, healthOf, shouldAskAbout } from "../profile/about";
import { computeTargets, lifestyleFactor } from "../plan/nutrition";

describe("questionnaire gaps", () => {
  const full = { sex: "female", birth_year: 1992, height_cm: "165.0", goal: "health", activity_level: "light", device: "apple" };

  it("lists what is missing, in the order the questionnaire asks", () => {
    expect(aboutGaps({}, { hasWeight: false })).toEqual(["sex", "age", "height", "weight", "goal", "activity", "device"]);
    expect(aboutGaps(full, { hasWeight: true })).toEqual([]);
    expect(aboutGaps({ ...full, goal: "bogus", height_cm: null }, { hasWeight: true })).toEqual(["height", "goal"]);
  });

  it("asks once: not after the person answered or dismissed it", () => {
    expect(shouldAskAbout({ ...full, goal: null }, { hasWeight: true })).toBe(true);
    expect(shouldAskAbout({ ...full, goal: null, onboarded_at: "2026-12-11T04:00:00Z" }, { hasWeight: true })).toBe(false);
    expect(shouldAskAbout(full, { hasWeight: true })).toBe(false);
  });

  it("reads naturally in Russian", () => {
    expect(gapsText(["goal"])).toBe("цель");
    expect(gapsText(["sex", "height", "goal"])).toBe("пол, рост и цель");
  });
});

describe("energy without step data", () => {
  it("uses the everyday activity from the questionnaire", () => {
    expect(lifestyleFactor(null)).toBe(1.35);
    expect(lifestyleFactor(null, "sedentary")).toBe(1.25);
    expect(lifestyleFactor(null, "very_active")).toBe(1.7);
    // Real steps win over the answer.
    expect(lifestyleFactor(12000, "sedentary")).toBe(1.6);
  });

  it("changes the formula estimate", () => {
    const base = { sex: "male" as const, age: 36, height_cm: 180, weight_kg: 85, goal: "maintain" as const, sessions_per_week: 3, session_min: 45 };
    const sitting = computeTargets({ ...base, activity_level: "sedentary" });
    const active = computeTargets({ ...base, activity_level: "active" });
    expect(active.kcal).toBeGreaterThan(sitting.kcal);
  });
});

describe("health notes", () => {
  it("keeps only known fields, trims text and drops junk", () => {
    const h = healthOf({ limitations: "  болит   колено ", conditions: 5, diets: ["halal", "nope", "halal"], extra: "x", allergies: "а".repeat(400) });
    expect(h.limitations).toBe("болит колено");
    expect(h.conditions).toBe("");
    expect(h.diets).toEqual(["halal"]);
    expect(h.allergies.length).toBe(300);
    expect(healthOf(null)).toEqual({ limitations: "", conditions: "", medications: "", allergies: "", diets: [] });
  });

  it("sends Claude only what was filled in", () => {
    expect(healthForPrompt(healthOf({}))).toBeNull();
    expect(healthForPrompt(healthOf({ medications: "бета-блокатор", diets: ["no_lactose"] }))).toEqual({
      injuries_and_limitations: null,
      conditions: null,
      regular_medications: "бета-блокатор",
      food_allergies: null,
      food_restrictions: ["Без лактозы"],
    });
  });

  it("gives the food prompt allergies, food rules and conditions, not injuries", () => {
    const lines = healthFoodLines(healthOf({ limitations: "колено", allergies: "орехи", diets: ["halal"], conditions: "диабет" }));
    expect(lines).toEqual(["Аллергии и непереносимость: орехи.", "Ограничения в питании: халяль.", "Болезни и состояния: диабет."]);
  });
});
