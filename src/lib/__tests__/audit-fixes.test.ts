import { describe, expect, it } from "vitest";
import { earliestStale } from "../sync/stale";
import { appDailyLimit, dailyBudget, maxBudget } from "../ai/models";
import { deltaText, shownAge, yearsShort } from "../body-age/texts";
import { paceHint } from "../water/rules";

describe("days whose readiness is older than their data", () => {
  const scores = [
    { date: "2026-12-05", computed_at: "2026-12-11T03:11:55.051Z" },
    { date: "2026-12-06", computed_at: "2026-12-11T03:11:55.051Z" },
    { date: "2026-12-10", computed_at: "2026-12-11T04:04:41.985Z" },
  ];

  it("finds nights recounted after scoring (Liza, 11 Dec 2026)", () => {
    const sleep = [
      { date: "2026-12-05", updated_at: "2026-12-11T04:04:29.729Z" },
      { date: "2026-12-06", updated_at: "2026-12-11T04:04:29.729Z" },
      { date: "2026-12-10", updated_at: "2026-12-11T04:04:29.729Z" },
    ];
    expect(earliestStale(scores, sleep)).toBe("2026-12-05");
  });

  it("is quiet when everything was scored after it was saved", () => {
    const saved = scores.map((s) => ({ date: s.date, updated_at: "2026-12-11T03:11:54.616Z" }));
    expect(earliestStale(scores, saved)).toBeNull();
  });

  it("ignores clock differences of a second or two and days without a score", () => {
    expect(earliestStale(scores, [{ date: "2026-12-05", updated_at: "2026-12-11T03:11:56.500Z" }])).toBeNull();
    expect(earliestStale(scores, [{ date: "2026-12-07", updated_at: "2026-12-11T09:00:00Z" }])).toBeNull();
    expect(earliestStale(scores, [{ date: null, updated_at: "2026-12-11T09:00:00Z" }])).toBeNull();
  });
});

describe("Claude spending limits", () => {
  it("lets a person raise the daily limit only to $3; the administrator up to $50", () => {
    expect(maxBudget(false)).toBe(3);
    expect(maxBudget(true)).toBe(50);
    expect(dailyBudget({ daily_budget_usd: 40 })).toBe(3);
    expect(dailyBudget({ daily_budget_usd: 40 }, true)).toBe(40);
    expect(dailyBudget({ daily_budget_usd: 2 })).toBe(2);
    expect(dailyBudget({})).toBe(1);
    expect(dailyBudget({ daily_budget_usd: -5 }, true)).toBe(1);
  });

  it("has an app-wide safety net that Vercel can override", () => {
    expect(appDailyLimit(undefined)).toBe(20);
    expect(appDailyLimit("35")).toBe(35);
    expect(appDailyLimit("oops")).toBe(20);
  });
});

describe("body age wording", () => {
  it("writes years in words, not «г.» (read as grams next to weight)", () => {
    expect(yearsShort(1.2)).toBe("+1,2 года");
    expect(yearsShort(-0.6)).toBe("−0,6 года");
    expect(yearsShort(2)).toBe("+2 года");
    expect(yearsShort(0.01)).toBe("0");
  });

  it("shows a number that agrees with the sentence under it", () => {
    // Passport 36.4, body 36.8: «как по паспорту», so 36, not 37.
    expect(shownAge(36.8, 0.4)).toBe(36);
    expect(deltaText(0.4)).toBe("как по паспорту");
    // Passport 36.4, body 38.3: two years older.
    expect(shownAge(38.3, 1.9)).toBe(38);
    expect(deltaText(1.9)).toBe("на 2 года старше паспорта");
    expect(shownAge(33.1, -3.3)).toBe(33);
  });
});

describe("water pace", () => {
  it("rounds the usual amount to a tenth of a litre", () => {
    expect(paceHint(0, 2500, 13)).toMatch(/около 1,1 л/);
  });
});
