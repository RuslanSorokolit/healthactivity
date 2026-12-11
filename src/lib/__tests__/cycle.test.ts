import { describe, expect, it } from "vitest";
import { calendarMarks, cycleForPrompt, cycleStats, cycleToday, endPeriodRows, periodsFrom, phaseOn, startPeriodRow, waterRetentionLikely, type CycleDay, type CycleSettings } from "../cycle/rules";
import { addDays } from "../utils/dates";

const S: CycleSettings = { enabled: true, cycle_len: null, period_len: null, hormonal: false };
const period = (start: string, n: number, flow: CycleDay["flow"] = "medium"): CycleDay[] =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(start, i), flow, symptoms: [] }));

describe("cycle", () => {
  it("groups bleeding days into periods; spotting alone is not a period", () => {
    const days = [
      ...period("2026-10-01", 5),
      { date: "2026-10-14", flow: "spotting" as const, symptoms: [] },
      { date: "2026-10-28", flow: "spotting" as const, symptoms: [] },
      ...period("2026-10-29", 4),
      { date: "2026-11-02", flow: "spotting" as const, symptoms: [] },
    ];
    expect(periodsFrom(days)).toEqual([
      { start: "2026-10-01", end: "2026-10-05", days: 5 },
      { start: "2026-10-29", end: "2026-11-02", days: 5 },
    ]);
  });

  it("averages logged cycles and falls back to settings, then 28", () => {
    const p = periodsFrom([...period("2026-09-01", 5), ...period("2026-09-30", 5), ...period("2026-10-30", 4)]);
    const s = cycleStats(p, S);
    expect(s.lengths).toEqual([29, 30]);
    expect(s.cycle_len).toBe(30);
    expect(s.source).toBe("logged");
    expect(cycleStats(p.slice(0, 1), { cycle_len: 32, period_len: 6 })).toMatchObject({ cycle_len: 32, period_len: 6, source: "settings" });
    expect(cycleStats([], { cycle_len: null, period_len: null })).toMatchObject({ cycle_len: 28, period_len: 5, source: "default" });
  });

  it("names the phase by cycle day", () => {
    expect(phaseOn(2, 28, 5)).toBe("menstrual");
    expect(phaseOn(8, 28, 5)).toBe("follicular");
    expect(phaseOn(14, 28, 5)).toBe("ovulation");
    expect(phaseOn(18, 28, 5)).toBe("luteal");
    expect(phaseOn(26, 28, 5)).toBe("late_luteal");
    expect(phaseOn(31, 28, 5)).toBe("late");
  });

  it("assumes a period goes on when only its first day was logged", () => {
    const days = [{ date: "2026-12-09", flow: "medium" as const, symptoms: [] }];
    const c = cycleToday(days, S, "2026-12-11")!;
    expect(c.day).toBe(3);
    expect(c.in_period).toBe(true);
    expect(c.phase).toBe("menstrual");
    expect(c.next_start).toBe("2027-01-06");
    expect(c.confidence).toBe("low");
    expect(cycleToday(days, S, "2026-12-16")!.phase).toBe("follicular");
  });

  it("ends a logged period when bleeding stops", () => {
    const days = period("2026-12-05", 3);
    expect(cycleToday(days, S, "2026-12-08")!.in_period).toBe(true);
    expect(cycleToday(days, S, "2026-12-09")!.phase).toBe("follicular");
  });

  it("«Закончились» fills the days since the start and ends the period at once", () => {
    const start = [startPeriodRow([], "2026-12-07")];
    expect(start[0]).toMatchObject({ date: "2026-12-07", flow: "medium", ended: false });
    const rows = endPeriodRows(start, "2026-12-11");
    expect(rows.map((r) => r.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(rows.at(-1)!.ended).toBe(true);
    const days = [...start, ...rows];
    expect(periodsFrom(days)).toEqual([{ start: "2026-12-07", end: "2026-12-10", days: 4 }]);
    const c = cycleToday(days, S, "2026-12-11")!;
    expect(c.in_period).toBe(false);
    expect(c.phase).toBe("follicular");
    // Bleeding logged again after the mark: the period goes on.
    expect(cycleToday([...days, { date: "2026-12-11", flow: "light", symptoms: [] }], S, "2026-12-11")!.in_period).toBe(true);
    // Bleeding logged today: today is the last day.
    expect(endPeriodRows([...start, { date: "2026-12-08", flow: "heavy", symptoms: [] }, { date: "2026-12-09", flow: "light", symptoms: [] }], "2026-12-09")).toEqual([
      { date: "2026-12-09", flow: "light", symptoms: [], ended: true },
    ]);
    expect(endPeriodRows([], "2026-12-09")).toEqual([]);
  });

  it("predicts with more confidence after regular cycles", () => {
    const days = [...period("2026-08-01", 5), ...period("2026-08-29", 5), ...period("2026-09-26", 5), ...period("2026-10-24", 5)];
    const c = cycleToday(days, S, "2026-11-10")!;
    expect(c.cycle_len).toBe(28);
    expect(c.confidence).toBe("high");
    expect(c.day).toBe(18);
    expect(c.phase).toBe("luteal");
    expect(c.next_start).toBe("2026-11-21");
    expect(c.days_to_next).toBe(11);
    expect(waterRetentionLikely(cycleToday(days, S, "2026-11-18"))).toBe(true);
  });

  it("has no ovulation or phases with hormonal contraception", () => {
    const c = cycleToday(period("2026-12-01", 4), { ...S, hormonal: true }, "2026-12-12")!;
    expect(c.phase).toBe("hormonal");
    expect(c.ovulation).toBeNull();
  });

  it("gives Claude a compact block and nothing without data", () => {
    expect(cycleForPrompt(null, [], S, "2026-12-11")).toBeNull();
    const days = [{ date: "2026-12-11", flow: "heavy" as const, symptoms: ["cramps", "none"] }];
    const c = cycleToday(days, S, "2026-12-11");
    expect(cycleForPrompt(c, days, S, "2026-12-11")).toMatchObject({ day: 1, phase: "menstrual", flow_today: "heavy", symptoms_today: ["Спазмы"] });
  });

  it("marks logged, predicted and fertile days for the calendar", () => {
    const days = period("2026-11-20", 5);
    const c = cycleToday(days, S, "2026-12-01");
    const marks = calendarMarks(days, c, "2026-11-18", "2026-12-25", "2026-12-01");
    expect(marks.find((m) => m.date === "2026-11-21")?.flow).toBe("medium");
    expect(marks.find((m) => m.date === "2026-12-18")?.predicted).toBe(true);
    expect(marks.find((m) => m.date === "2026-12-03")?.fertile).toBe(true);
    expect(marks.find((m) => m.date === "2026-12-01")?.today).toBe(true);
  });
});
