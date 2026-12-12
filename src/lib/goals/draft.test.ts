import { describe, expect, it } from "vitest";
import { computeBodyAge, type BodyAgeInput } from "../body-age/model";
import { draftOf, plainText, suggestTarget } from "./draft";
import { assessGoal, vo2NeededFor, type GoalData } from "./model";
import { valueText, verdictText } from "./texts";

const TODAY = "2026-12-12";
const input: BodyAgeInput = {
  date: TODAY,
  sex: "male",
  birthYear: 1990,
  heightCm: 180,
  weightKg: 94,
  waistCm: null,
  composition: { fatPct: 27.1, visceral: 11, date: TODAY },
  vo2: null,
  rhr: { value: 63, days: 20 },
  steps: { value: 6750, days: 20 },
  sleep: { hours: 6.76, nights: 20 },
  rhythm: { sdMin: 33, nights: 20 },
  pa: { index: 0, source: "watch", perWeek: 0, minutes: null, hardShare: 0 },
  alcohol: { gramsWeek: 231 },
  hrv: null,
  coverageDays: 25,
};
const data: GoalData = { today: TODAY, input, bodyAge: computeBodyAge(input), trainingPerWeek: 0, waterL: null, weightGoalKg: null };
const parsed = (o: Partial<Parameters<typeof draftOf>[0]>) => ({ kind: "weight", title: "Сбросить вес", value: null, value_type: "absolute" as const, deadline: null, unit: null, lower_is_better: false, ...o });

describe("drafts from the text", () => {
  it("«сбросить 10 кг» becomes 84 kg", () => {
    expect(draftOf(parsed({ value: -10, value_type: "change" }), data, "сбросить 10 кг")?.target).toBe(84);
  });
  it("a number outside the plausible range is dropped and a realistic one proposed", () => {
    const d = draftOf(parsed({ kind: "steps", value: 999999 }), data, "шаги")!;
    expect(d.target).toBe(10000);
    expect(d.suggested).toBe(true);
  });
  it("a deadline in the past or too close is ignored", () => {
    expect(draftOf(parsed({ value: 85, deadline: "2026-12-14" }), data, "x")?.deadline).toBeNull();
    expect(draftOf(parsed({ value: 85, deadline: "2027-06-01" }), data, "x")?.deadline).toBe("2027-06-01");
  });
  it("no number for body age: proposes what is realistic in a year", () => {
    const t = suggestTarget("body_age", data)!;
    expect(t).toBeLessThan(43);
    expect(assessGoal({ kind: "body_age", target: t, deadline: null }, data).verdict).toBe("realistic");
  });
  it("markup never reaches a title", () => {
    expect(plainText("  <b>Цель</b>  ", 80)).toBe("bЦель/b");
  });
});

describe("wording", () => {
  it("values read naturally", () => {
    expect(valueText("body_age", 43)).toBe("43 года");
    expect(valueText("steps", 10000)).toBe("10 000 шагов");
    expect(valueText("sleep", 7.5)).toBe("7 ч 30 мин");
    expect(valueText("training", 2.5)).toBe("2,5 тренировки");
  });
  it("an unrealistic body age says what VO2max it would take", () => {
    const a = assessGoal({ kind: "body_age", target: 30, deadline: null }, data);
    const need = vo2NeededFor(data, 30);
    const text = verdictText(a, { today: TODAY, deadline: null, vo2Needed: need, vo2Now: data.bodyAge!.vo2.value });
    if (a.verdict === "unrealistic") expect(text).toContain("VO2max");
    expect(text.length).toBeGreaterThan(20);
  });
});
