import { describe, expect, it } from "vitest";
import { cycleStats, periodsFrom, type CycleDay, type CycleSettings } from "../cycle/rules";
import { as28, cycleExtras, cycleFlags, cyclePosition, phaseProfile, phaseRanges, shiftOn, typicalShift, upcomingPhases, type BodyDay } from "../cycle/physiology";
import { computeReadiness, type ReadinessDay } from "../metrics/readiness";
import { addDays, dateRange } from "../utils/dates";

const S: CycleSettings = { enabled: true, cycle_len: null, period_len: null, hormonal: false };
const period = (start: string, n: number, flow: CycleDay["flow"] = "medium"): CycleDay[] =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(start, i), flow, symptoms: [] }));

/** Regular 28-day cycles from a start date. */
function cycles(start: string, count: number, len = 28, periodDays = 5): CycleDay[] {
  return Array.from({ length: count }, (_, k) => period(addDays(start, k * len), periodDays)).flat();
}

describe("cycle physiology", () => {
  const days = cycles("2026-07-01", 6);
  const periods = periodsFrom(days);
  const stats = cycleStats(periods, S);

  it("finds the cycle day and phase on past dates", () => {
    expect(cyclePosition(periods, stats, "2026-07-03")).toMatchObject({ day: 3, len: 28, phase: "menstrual" });
    expect(cyclePosition(periods, stats, "2026-07-20")).toMatchObject({ day: 20, phase: "luteal" });
    expect(cyclePosition(periods, stats, "2026-07-26")).toMatchObject({ day: 26, phase: "late_luteal" });
    expect(cyclePosition(periods, stats, "2026-07-10")).toMatchObject({ day: 10, phase: "follicular" });
    expect(cyclePosition(periods, stats, "2026-06-20")).toBeNull();
    // Long after the last logged period with nothing new: unknown.
    expect(cyclePosition(periods, stats, addDays(periods.at(-1)!.start, 45))).toBeNull();
  });

  it("maps any cycle length onto 28 days with a fixed luteal phase", () => {
    expect(as28(5, 28)).toBe(5);
    expect(as28(26, 28)).toBe(26);
    expect(as28(33, 35)).toBe(26);
    expect(as28(10, 35)).toBeCloseTo(6.67, 1);
  });

  it("expects a lower pulse after the period and a higher one before the next", () => {
    const early = typicalShift(5, 28);
    const late = typicalShift(26, 28);
    expect(early.rhr).toBeLessThan(0);
    expect(early.hrvPct).toBeGreaterThan(0);
    expect(late.rhr).toBeGreaterThan(0);
    expect(late.hrvPct).toBeLessThan(0);
    expect(Math.abs(late.rhr)).toBeLessThanOrEqual(2);
  });

  it("learns her own numbers by phase and prefers them over typical ones", () => {
    // Her pulse is 4 higher and sleep 40 min shorter in the last days before the period.
    const body: BodyDay[] = dateRange("2026-07-01", "2026-12-15").map((date) => {
      const pos = cyclePosition(periods, stats, date);
      const before = pos?.phase === "late_luteal";
      return { date, rhr: before ? 62 : 58, hrv: before ? 40 : 50, sleep_min: before ? 400 : 440, readiness: null, energy: before ? 2 : 3.5, mood: null };
    });
    const withSymptoms = days.concat(
      cycles("2026-07-24", 5).map((d) => ({ date: d.date, flow: null, symptoms: ["bloating", "bad_sleep"] })),
    );
    const prof = phaseProfile(periods, stats, body, withSymptoms);
    const ll = prof.phases.late_luteal!;
    expect(ll.rhr).toBeGreaterThan(3);
    expect(ll.sleep_min).toBeLessThan(-30);
    expect(ll.hrv_pct).toBeLessThan(-10);
    expect(ll.symptoms).toEqual(expect.arrayContaining(["bloating", "bad_sleep"]));
    expect(prof.facts.join(" ")).toMatch(/За несколько дней до месячных/);

    const s = shiftOn("2026-12-12", { periods, stats, hormonal: false, profile: prof.phases })!;
    expect(s.personal).toBe(true);
    expect(s.rhr).toBeGreaterThan(3);
    expect(shiftOn("2026-12-12", { periods, stats, hormonal: true })).toBeNull();
  });

  it("needs two cycles of data before a phase counts", () => {
    const one = periodsFrom(cycles("2026-11-01", 1));
    const body: BodyDay[] = dateRange("2026-11-01", "2026-11-28").map((date) => ({ date, rhr: 60, hrv: 50, sleep_min: 420, readiness: 70, energy: 3, mood: 3 }));
    expect(phaseProfile(one, cycleStats(one, S), body, []).phases).toEqual({});
  });

  it("flags signs worth a doctor against normal limits", () => {
    const short = periodsFrom(cycles("2026-08-01", 5, 21));
    expect(cycleFlags(short, cycleStats(short, S), [], "2026-09-30").map((f) => f.key)).toContain("short");
    const long = periodsFrom(cycles("2026-03-01", 4, 42));
    expect(cycleFlags(long, cycleStats(long, S), [], "2026-07-01", { losingWeight: true }).find((f) => f.key === "long")?.text).toMatch(/дефицит/);
    const heavy = cycles("2026-08-01", 3).map((d, i) => ({ ...d, flow: i % 5 < 2 ? ("heavy" as const) : d.flow }));
    const hp = periodsFrom(heavy);
    expect(cycleFlags(hp, cycleStats(hp, S), heavy, "2026-10-01").map((f) => f.key)).toContain("heavy");
    expect(cycleFlags(periods, stats, days, addDays(periods.at(-1)!.start, 95)).map((f) => f.key)).toContain("absent");
    expect(cycleFlags(periods, stats, days, addDays(periods.at(-1)!.start, 40)).map((f) => f.key)).toContain("very_late");
    expect(cycleFlags(periods, stats, days, addDays(periods.at(-1)!.start, 10))).toEqual([]);
    expect(cycleFlags(short, cycleStats(short, S), [], "2026-09-30", { hormonal: true })).toEqual([]);
  });

  it("predicts the coming phases and merges them into ranges", () => {
    const last = periods.at(-1)!.start;
    const today = addDays(last, 20);
    const next = upcomingPhases(periods, stats, today, 10, false);
    expect(next).toHaveLength(10);
    expect(next[0].phase).toBe("luteal");
    expect(next.find((d) => d.date === addDays(last, 28))?.phase).toBe("menstrual");
    const ranges = phaseRanges(next);
    expect(ranges.map((r) => r.phase)).toEqual(["luteal", "late_luteal", "menstrual"]);
    expect(upcomingPhases(periods, stats, today, 5, true)).toEqual([]);
  });

  it("gives the advice what readiness already allows for", () => {
    const last = periods.at(-1)!.start;
    const x = cycleExtras({ days, hormonal: false, stats, periods, phase: "late_luteal" }, addDays(last, 25), { mentionDoctor: true });
    expect(x.readiness_adjusted_for_phase?.rhr_bpm).toBeGreaterThan(0);
    expect(x.red_flags).toBeNull();
    expect(x.mention_doctor_today).toBeUndefined();
    expect(x.coming_days?.[0].phase).toBe("late_luteal");
  });
});

describe("readiness with the cycle", () => {
  const base: ReadinessDay[] = Array.from({ length: 28 }, (_, i) => ({ date: addDays("2026-12-10", i - 28), hrv_ms: 50 + (i % 5) - 2, resting_hr: 58 + (i % 3) - 1, sleep_min: 440 }));
  const today: ReadinessDay = { date: "2026-12-10", hrv_ms: 46, resting_hr: 60, sleep_min: 440 };

  it("does not read the usual pre-period shift as poor recovery", () => {
    const plain = computeReadiness(today, base);
    const adjusted = computeReadiness(today, base, null, { rhr: 2, hrvPct: -8, personal: true });
    expect(adjusted.score!).toBeGreaterThan(plain.score!);
    const rhr = adjusted.components.find((c) => c.key === "rhr")!;
    expect(rhr.baseline).toBe(60);
    expect(rhr.note).toMatch(/поправкой на фазу цикла/);
    expect(adjusted.components.find((c) => c.key === "hrv")!.note).toMatch(/поправкой/);
  });

  it("still sees real fatigue beyond the phase shift", () => {
    const tired = computeReadiness({ ...today, resting_hr: 66, hrv_ms: 36 }, base, null, { rhr: 2, hrvPct: -8, personal: false });
    const normal = computeReadiness(today, base, null, { rhr: 2, hrvPct: -8, personal: false });
    expect(tired.score!).toBeLessThan(normal.score! - 10);
    expect(tired.limiting[0]).toMatch(/hrv|rhr/);
  });
});
