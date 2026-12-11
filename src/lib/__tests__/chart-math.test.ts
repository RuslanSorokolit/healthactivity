import { describe, expect, it } from "vitest";
import { monotonePath, niceTicks, xLabelIndexes } from "../chart-math";

describe("chart math", () => {
  it("makes round ticks", () => {
    expect(niceTicks(92.2, 96)).toEqual([92, 93, 94, 95, 96]);
    expect(niceTicks(0, 11800)).toEqual([0, 5000, 10000, 15000]);
    expect(niceTicks(32.5, 44.6)).toEqual([30, 35, 40, 45]);
  });
  it("uses whole hours for minutes", () => {
    const t = niceTicks(0, 526, 4, 60);
    expect(t.every((v) => v % 60 === 0)).toBe(true);
    expect(t.at(-1)).toBeGreaterThanOrEqual(526);
  });
  it("labels the last point and spreads the rest", () => {
    expect(xLabelIndexes(5)).toEqual([0, 1, 2, 3, 4]);
    const idx = xLabelIndexes(28);
    expect(idx.at(-1)).toBe(27);
    expect(idx.length).toBeLessThanOrEqual(6);
  });
  it("draws a smooth path through every point", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([[0, 10]])).toBe("M0,10");
    const d = monotonePath([[0, 10], [50, 20], [100, 5]]);
    expect(d.startsWith("M0,10C")).toBe(true);
    expect(d.endsWith("100,5")).toBe(true);
  });
});
