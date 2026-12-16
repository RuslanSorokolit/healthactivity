import { describe, expect, it } from "vitest";
import { DEFAULT_GROUP_SHARE, groupShareOf, shareFromForm, sharedText } from "../groups/share";
import { buildTable, type MemberSnapshot } from "../groups/table";

const TODAY = "2026-12-16";

function member(over: Partial<MemberSnapshot> = {}): MemberSnapshot {
  return {
    user_id: over.user_id ?? "a",
    name: "Анна",
    avatar: null,
    level: 3,
    is_me: false,
    today: TODAY,
    share: { ...DEFAULT_GROUP_SHARE },
    days: [],
    weights: [],
    cycle: null,
    ...over,
  };
}

const row = (rows: ReturnType<typeof buildTable>, key: string) => rows.find((r) => r.key === key);

describe("what a member shows to a group", () => {
  it("defaults: activity, sleep and recovery on; weight, food, alcohol and cycle off", () => {
    expect(groupShareOf(null)).toEqual({ activity: true, sleep: true, recovery: true, body: false, food: false, alcohol: false, cycle: false });
    expect(groupShareOf({ body: true, sleep: false, alcohol: "yes" })).toMatchObject({ body: true, sleep: false, alcohol: false, activity: true });
  });

  it("reads every checkbox from the form, so a missing one means off", () => {
    const form = new Map([["share_activity", "on"], ["share_cycle", "on"]]);
    expect(shareFromForm((n) => form.get(n))).toEqual({ activity: true, sleep: false, recovery: false, body: false, food: false, alcohol: false, cycle: true });
  });

  it("describes it in plain Russian for the invitation", () => {
    expect(sharedText(DEFAULT_GROUP_SHARE)).toBe("шаги и тренировки, сон и готовность, пульс и HRV");
    expect(sharedText({ ...DEFAULT_GROUP_SHARE, activity: false, sleep: false, recovery: false })).toBe("только очки, серии и награды");
    expect(sharedText({ ...DEFAULT_GROUP_SHARE, cycle: true }, { cycle: false })).not.toContain("цикл");
  });
});

describe("the group table", () => {
  const anna = member({
    user_id: "anna",
    days: [
      { date: TODAY, points: 120, goal: 100, steps: 9000, active_min: 40, workouts: 1, workout_min: 45, sleep_min: 450, sleep_score: 82, readiness: 78, resting_hr: 55, hrv_ms: 61, alcohol_std: 0, kcal: 1500, meals: 3 },
      { date: "2026-12-15", points: 80, goal: 100, steps: 6000, sleep_min: 380, readiness: 60, alcohol_std: 3 },
    ],
    weights: [{ date: "2026-12-10", weight_kg: 61.2 }, { date: TODAY, weight_kg: 60.8 }],
    cycle: { phase: "luteal", day: 21 },
  });
  const ivan = member({
    user_id: "ivan",
    name: "Иван",
    is_me: true,
    share: { ...DEFAULT_GROUP_SHARE, sleep: false },
    days: [{ date: TODAY, points: 60, goal: 100, steps: 12000, active_min: 10, workouts: 0, workout_min: 0, sleep_min: 300, readiness: 50 }],
  });

  it("never shows a value the member hides, and leaves out rows nobody shows", () => {
    const rows = buildTable([anna, ivan], "today");
    expect(row(rows, "sleep")!.cells[1]).toEqual({ kind: "hidden" });
    expect(row(rows, "sleep")!.cells[0]).toMatchObject({ kind: "value", text: "7 ч 30 мин", sub: "оценка 82", tone: "good" });
    // Weight, food, alcohol, cycle are off by default: no rows at all, though Anna has the data.
    for (const key of ["weight", "food", "water", "alcohol", "cycle"]) expect(row(rows, key)).toBeUndefined();
  });

  it("marks the best result when at least two people have a number", () => {
    const rows = buildTable([anna, ivan], "today");
    const steps = row(rows, "steps")!.cells;
    expect(steps[0]).toMatchObject({ text: "9\u00a0000" });
    expect(steps[1]).toMatchObject({ text: "12\u00a0000", best: true });
    expect(steps[0]).not.toHaveProperty("best");
    expect(row(rows, "readiness")!.cells[0]).toMatchObject({ text: "78", sub: "высокая", tone: "good" });
    expect(row(rows, "workouts")!.cells[0]).toMatchObject({ text: "1 тренировка", sub: "45 мин", best: true });
    expect(row(rows, "workouts")!.cells[1]).toMatchObject({ text: "нет" });
  });

  it("shows personal rows only when someone turns them on, without singling out the others", () => {
    const shared = { ...anna, share: { ...anna.share, alcohol: true, cycle: true, body: true } };
    const rows = buildTable([shared, ivan], "today");
    expect(row(rows, "alcohol")!.cells).toEqual([{ kind: "value", text: "3 порции" }, { kind: "empty" }]);
    expect(row(rows, "cycle")!.cells[0]).toMatchObject({ text: "🌖 Лютеиновая фаза", sub: "21-й день" });
    expect(row(rows, "cycle")!.cells[1]).toEqual({ kind: "empty" });
    expect(row(rows, "weight")!.cells[1]).toEqual({ kind: "hidden" });
    expect(row(rows, "weight")!.cells[0]).toMatchObject({ text: "60,8 кг", sub: "сегодня" });
  });

  it("sums and averages the last 7 days", () => {
    const shared = { ...anna, share: { ...anna.share, body: true, alcohol: true } };
    const rows = buildTable([shared, ivan], "week");
    expect(row(rows, "points")!.cells[0]).toMatchObject({ text: "200", sub: "норма 1 из 7 дней", best: true });
    expect(row(rows, "steps")!.cells[0]).toMatchObject({ text: "7\u00a0500" });
    expect(row(rows, "sleep")!.cells[0]).toMatchObject({ text: "6 ч 55 мин", sub: "2 ночи" });
    expect(row(rows, "weight")!.cells[0]).toMatchObject({ text: "60,8 кг", sub: "−0,4 кг" });
    expect(row(rows, "alcohol")!.cells[0]).toMatchObject({ text: "3 порции", sub: "1 вечер" });
    expect(row(rows, "body_battery")).toBeUndefined();
  });

  it("uses each member's own today (another time zone)", () => {
    const behind = member({ user_id: "b", today: "2026-12-15", days: [{ date: "2026-12-15", points: 90, goal: 100, steps: 5000 }, { date: TODAY, points: 999 }] });
    const rows = buildTable([behind], "today");
    expect(row(rows, "steps")!.cells[0]).toMatchObject({ text: "5\u00a0000" });
    expect(row(rows, "points")!.cells[0]).toMatchObject({ text: "90" });
  });

  it("marks a readiness without the night as preliminary, with no colour", () => {
    const m = member({ days: [{ date: TODAY, readiness: 70, readiness_preliminary: true }] });
    expect(row(buildTable([m], "today"), "readiness")!.cells[0]).toEqual({ kind: "value", text: "70", sub: "предварительно, без сна" });
  });
});
