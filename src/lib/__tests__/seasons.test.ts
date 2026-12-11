import { describe, expect, it } from "vitest";
import { daysLeft, previousSeason, rankSeason, seasonDue, seasonOf, tierFor, tierProgress, tierThresholds } from "../game/seasons";

describe("seasons", () => {
  it("a season is a calendar month", () => {
    const s = seasonOf("2026-12-11");
    expect(s).toMatchObject({ id: "2026-12", start: "2026-12-01", end: "2026-12-31", days: 31, name: "Декабрь", fullName: "Декабрь 2026" });
    expect(seasonOf("2027-02-10")).toMatchObject({ end: "2027-02-28", days: 28 });
    expect(previousSeason(seasonOf("2027-01-05")).id).toBe("2026-12");
    expect(daysLeft(s, "2026-12-11")).toBe(21);
  });

  it("tiers scale with the days a person had", () => {
    const s = seasonOf("2026-12-11");
    expect(tierThresholds(s, null)).toEqual([930, 1860, 2790, 3720]);
    // Joined on the 10th: 22 days.
    expect(tierThresholds(s, "2026-12-10")).toEqual([660, 1320, 1980, 2640]);
    expect(tierFor(2000, tierThresholds(s, "2026-12-10"))).toBe(3);
    expect(tierFor(100, tierThresholds(s, null))).toBe(0);
  });

  it("shows the way to the next tier", () => {
    const t = [100, 200, 300, 400];
    expect(tierProgress(150, t)).toMatchObject({ tier: 1, toNext: 50, progress: 0.5 });
    expect(tierProgress(500, t)).toMatchObject({ tier: 4, next: null, toNext: 0 });
  });

  it("ranks with shared places, and no place without points", () => {
    const r = rankSeason([{ id: "a", points: 50 }, { id: "b", points: 90 }, { id: "c", points: 90 }, { id: "d", points: 0 }]);
    expect(r.map((x) => [x.id, x.rank])).toEqual([["b", 1], ["c", 1], ["a", 3], ["d", null]]);
  });

  it("is summed up from noon UTC on the 2nd of the next month", () => {
    const nov = seasonOf("2026-11-15");
    expect(seasonDue(nov, Date.parse("2026-12-02T11:59:00Z"))).toBe(false);
    expect(seasonDue(nov, Date.parse("2026-12-02T12:00:00Z"))).toBe(true);
  });
});
