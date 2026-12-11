import { describe, expect, it } from "vitest";
import { COLUMN_GAP, MOVE_COST, balanceColumns, columnHeights, type ColumnCard } from "./balance";
import { checkinHeight, textLines } from "./today-heights";

describe("balanceColumns", () => {
  // Roughly Ruslan's morning: big advice on the left, a long check-in on the right.
  const today: ColumnCard[] = [
    { key: "advice", height: 930, pin: "main" },
    { key: "plan", height: 86, pin: "main" },
    { key: "tasks", height: 283, pin: "side" },
    { key: "food", height: 365, mainHeight: 349, prefer: "side" },
    { key: "night", height: 292, mainHeight: 272, prefer: "main" },
    { key: "checkin", height: 725, mainHeight: 709, prefer: "side" },
    { key: "body-age", height: 106, mainHeight: 86, prefer: "main" },
    { key: "progress", height: 98, prefer: "side" },
  ];

  it("keeps cards where they belong when that is already about level", () => {
    const place = balanceColumns(today);
    expect(place).toMatchObject({ advice: "main", plan: "main", tasks: "side", food: "side", night: "main", checkin: "side", "body-age": "main", progress: "side" });
    const h = columnHeights(today, place);
    expect(Math.abs(h.main - h.side)).toBeLessThan(200);
  });

  it("never moves pinned cards", () => {
    const cards: ColumnCard[] = [
      { key: "a", height: 2000, pin: "main" },
      { key: "b", height: 100, pin: "main" },
      { key: "c", height: 100, prefer: "main" },
    ];
    expect(balanceColumns(cards)).toEqual({ a: "main", b: "main", c: "side" });
  });

  it("moves a card when the columns would otherwise end far apart", () => {
    // No advice yet: the left column is short, so the food card moves there.
    const cards: ColumnCard[] = [
      { key: "advice", height: 170, pin: "main" },
      { key: "plan", height: 86, pin: "main" },
      { key: "cycle", height: 294, pin: "side" },
      { key: "food", height: 365, mainHeight: 349, prefer: "side" },
      { key: "night", height: 292, mainHeight: 272, prefer: "main" },
      { key: "checkin", height: 642, mainHeight: 626, prefer: "side" },
      { key: "body-age", height: 106, mainHeight: 86, prefer: "main" },
      { key: "progress", height: 98, prefer: "main" },
    ];
    const place = balanceColumns(cards);
    expect(place.food).toBe("main");
    const h = columnHeights(cards, place);
    const stay = columnHeights(cards, { ...place, food: "side" });
    expect(Math.abs(h.main - h.side)).toBeLessThan(Math.abs(stay.main - stay.side) - MOVE_COST);
  });

  it("does not move a card for a small gain", () => {
    const cards: ColumnCard[] = [
      { key: "a", height: 500, pin: "main" },
      { key: "b", height: 400, pin: "side" },
      { key: "c", height: 50, prefer: "side" },
    ];
    // Moving c would even things out by less than MOVE_COST.
    expect(balanceColumns(cards).c).toBe("side");
  });

  it("counts the gaps between cards", () => {
    const cards: ColumnCard[] = [
      { key: "a", height: 100, pin: "main" },
      { key: "b", height: 100, pin: "main" },
      { key: "c", height: 100, pin: "side" },
    ];
    expect(columnHeights(cards, balanceColumns(cards))).toEqual({ main: 200 + COLUMN_GAP, side: 100 });
  });

  it("puts unpinned cards without a preference in the side column", () => {
    expect(balanceColumns([{ key: "x", height: 10 }])).toEqual({ x: "side" });
  });
});

describe("today heights", () => {
  it("counts wrapped and manual lines", () => {
    expect(textLines("", 10)).toBe(0);
    expect(textLines("12345", 10)).toBe(1);
    expect(textLines("12345678901", 10)).toBe(2);
    expect(textLines("a\nb", 10)).toBe(2);
  });

  it("makes the check-in shorter once the morning is folded", () => {
    const open = checkinHeight({ weekGoal: false, folded: false, block: "today", goalQuestion: false });
    const folded = checkinHeight({ weekGoal: false, folded: true, block: "today", goalQuestion: false });
    expect(folded).toBeLessThan(open - 300);
  });
});
