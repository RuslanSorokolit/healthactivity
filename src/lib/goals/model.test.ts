import { describe, expect, it } from "vitest";
import { computeBodyAge, type BodyAgeInput } from "../body-age/model";
import { assessGoal, bodyAgeAt, fatAfter, planPath, paceStatus, progressShare, vo2Gain, weightAt, weightForFat, type GoalData } from "./model";

const TODAY = "2026-12-12";

/** Close to a real starting point: 36 years, 94 kg with 27% fat, no training yet, 231 g of alcohol a week. */
function sample(over: Partial<BodyAgeInput> = {}): BodyAgeInput {
  return {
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
    hrv: { value: 40, method: null, days: 20 },
    coverageDays: 25,
    ...over,
  };
}

function dataOf(input: BodyAgeInput, extra: Partial<GoalData> = {}): GoalData {
  return { today: TODAY, input, bodyAge: computeBodyAge(input), trainingPerWeek: 0, waterL: 1.5, weightGoalKg: 85, ...extra };
}

describe("paces", () => {
  it("VO2max gains follow the one-year training study", () => {
    expect(vo2Gain(13, "real", false)).toBeCloseTo(0.16 * 0.52, 3);
    expect(vo2Gain(52, "real", false)).toBeCloseTo(0.16, 3);
    expect(vo2Gain(52, "real", true)).toBeCloseTo(0.064, 3);
  });
  it("weight moves by a share of the body a week and stops at the target", () => {
    expect(weightAt(100, 90, 1, "real")).toBeCloseTo(99.5, 5);
    expect(weightAt(100, 90, 200, "real")).toBe(90);
    expect(weightAt(70, 75, 1, "real")).toBeCloseTo(70.175, 3);
  });
  it("fat % and the weight for a fat % agree", () => {
    const w = weightForFat(94, 27.1, 20);
    expect(fatAfter(94, 27.1, 94 - w)).toBeCloseTo(20, 5);
  });
});

describe("body age goal", () => {
  const data = dataOf(sample());
  it("starts from today's body age", () => {
    const r0 = bodyAgeAt(data, 0, "real")!;
    expect(r0.bodyAge).toBeCloseTo(data.bodyAge!.bodyAge, 5);
  });
  it("calls 28 out of reach and gives honest numbers instead", () => {
    const a = assessGoal({ kind: "body_age", target: 28, deadline: null }, data);
    console.log(JSON.stringify({ now: a.now, verdict: a.verdict, real: a.etaReal, fast: a.etaFast, year: a.bestYear, ever: a.bestEver, ms: a.milestones, c: a.contributions }));
    expect(a.verdict).toBe("unrealistic");
    expect(a.bestYear).toBeGreaterThan(28);
  });
  it("a modest target is realistic with a date", () => {
    const now = assessGoal({ kind: "body_age", target: 40, deadline: null }, data);
    console.log(JSON.stringify({ now: now.now, verdict: now.verdict, real: now.etaReal, fast: now.etaFast, ms: now.milestones, c: now.contributions }));
    expect(now.verdict).toBe("realistic");
    expect(now.etaReal).not.toBeNull();
  });
});

describe("other goals", () => {
  const data = dataOf(sample());
  it("weight 85 is realistic in about 20 weeks", () => {
    const a = assessGoal({ kind: "weight", target: 85, deadline: null }, data);
    expect(a.verdict).toBe("realistic");
    expect(a.weeksReal).toBeGreaterThanOrEqual(19);
    expect(a.weeksReal).toBeLessThanOrEqual(21);
    expect(a.weeksFast).toBeLessThanOrEqual(11);
  });
  it("weight 85 by the end of January is not even possible at the fastest safe pace", () => {
    expect(assessGoal({ kind: "weight", target: 85, deadline: "2027-01-31" }, data).verdict).toBe("unrealistic");
  });
  it("weight 85 by mid-March is ambitious", () => {
    expect(assessGoal({ kind: "weight", target: 85, deadline: "2027-03-10" }, data).verdict).toBe("ambitious");
  });
  it("a weight below BMI 18.5 is refused", () => {
    expect(assessGoal({ kind: "weight", target: 55, deadline: null }, data)).toMatchObject({ verdict: "unsafe", unsafe: "bmi_low" });
  });
  it("10 000 steps: realistic in 7 weeks", () => {
    expect(assessGoal({ kind: "steps", target: 10000, deadline: null }, data).weeksReal).toBe(7);
  });
  it("sleep of 10 hours is not advised", () => {
    expect(assessGoal({ kind: "sleep", target: 10, deadline: null }, data).verdict).toBe("unsafe");
  });
  it("VO2max 62 is out of reach for an untrained person", () => {
    const a = assessGoal({ kind: "vo2max", target: 62, deadline: null }, dataOf(sample(), { weightGoalKg: null }));
    expect(a.verdict).toBe("unrealistic");
    expect(a.rough).toBe(true);
  });
  it("custom and HRV goals have no forecast", () => {
    expect(assessGoal({ kind: "custom", target: 10, deadline: null }, data).verdict).toBe("unknown");
    expect(assessGoal({ kind: "hrv", target: 60, deadline: null }, data).verdict).toBe("unknown");
  });
  it("a goal already reached is done", () => {
    expect(assessGoal({ kind: "rhr", target: 65, deadline: null }, data).verdict).toBe("done");
  });
});

describe("following the plan", () => {
  const data = dataOf(sample());
  const path = planPath({ kind: "weight", target: 85, deadline: null }, data);
  it("is ahead when the weight dropped faster than planned", () => {
    expect(paceStatus("weight", "down", path, 90, "2027-01-23").status).toBe("ahead");
    expect(paceStatus("weight", "down", path, 94, "2027-01-23").status).toBe("behind");
    expect(paceStatus("weight", "down", path, 94, "2026-12-15").status).toBe("early");
  });
  it("progress share", () => {
    expect(progressShare(94, 89.5, 85)).toBeCloseTo(0.5, 5);
    expect(progressShare(94, 96, 85)).toBe(0);
  });
});
