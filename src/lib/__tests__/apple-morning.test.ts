/**
 * Apple Watch through the shortcut, sent in the morning (Liza, 2026-12-14): the night's sleep
 * hadn't reached the iPhone yet, HRV was the average of night readings while her norm was of
 * whole days (daytime readings are much lower), and Apple's resting pulse for the day so far
 * was only from the night. Readiness showed 92 «Время для нагрузки» on the heart alone.
 */
import { describe, expect, it } from "vitest";
import { hrvByNight, parseShortcut, type Pair } from "../sources/apple/shortcut";
import { computeReadiness, type ReadinessDay } from "../metrics/readiness";
import { mergeDays } from "../data/days";
import type { SleepRow } from "../sources/types";
import { addDays } from "../utils/dates";

const TZ = "Asia/Kuala_Lumpur";

function pair(iso: string, value: number): Pair {
  return { stamp: { date: iso.slice(0, 10), time: iso.slice(11, 19), ms: Date.parse(iso) }, value };
}

function night(date: string, start: string, end: string): SleepRow {
  return { date, source: "apple_health", start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString() };
}

describe("HRV from the night (Apple)", () => {
  it("averages the readings taken during that night's sleep, not the whole day", () => {
    const rows = hrvByNight(
      [
        pair("2026-12-12T23:02:00+08:00", 20), // before falling asleep: left out
        pair("2026-12-13T01:02:00+08:00", 80),
        pair("2026-12-13T05:02:00+08:00", 60),
        pair("2026-12-13T15:00:00+08:00", 25), // daytime: only in the day's average
      ],
      [night("2026-12-13", "2026-12-12T23:26:00+08:00", "2026-12-13T09:09:00+08:00")],
    );
    const d13 = rows.find((r) => r.date === "2026-12-13")!;
    expect(d13).toMatchObject({ hrv_ms: 70, window: "sleep" });
    expect(d13.day_avg).toBe(55);
    // The evening before has daytime readings only.
    expect(rows.find((r) => r.date === "2026-12-12")).toMatchObject({ window: "day", hrv_ms: 20 });
  });

  it("uses midnight to 9:00 while the night hasn't reached the phone", () => {
    const rows = hrvByNight([pair("2026-12-14T01:02:00+08:00", 90), pair("2026-12-14T07:02:00+08:00", 50), pair("2026-12-14T11:00:00+08:00", 20)], []);
    expect(rows).toEqual([{ date: "2026-12-14", hrv_ms: 70, window: "night", day_avg: 53.3 }]);
  });

  it("keeps the day's average for readings without a time", () => {
    const rows = hrvByNight([{ stamp: { date: "2026-12-14", time: null, ms: null }, value: 40 }], []);
    expect(rows).toEqual([{ date: "2026-12-14", hrv_ms: 40, window: null, day_avg: 40 }]);
  });
});

describe("shortcut text sent in the morning", () => {
  const body = [
    "#rhr",
    "2026-12-13T00:04:03+08:00",
    "2026-12-14T00:02:33+08:00",
    "62",
    "52",
    "#hrv",
    "2026-12-13T03:02:09+08:00",
    "2026-12-13T15:09:53+08:00",
    "2026-12-14T03:02:12+08:00",
    "2026-12-14T07:02:13+08:00",
    "60",
    "30",
    "80",
    "60",
    "#sleep",
    "2026-12-12T23:30:00+08:00",
    "2026-12-13T08:30:00+08:00",
    "Повільний",
    "#end",
  ].join("\n");

  it("marks today's resting pulse as not final and past days as final", () => {
    const r = parseShortcut(body, TZ, "2026-12-14");
    const d13 = r.batch.daily.find((d) => d.date === "2026-12-13")!;
    const d14 = r.batch.daily.find((d) => d.date === "2026-12-14")!;
    expect(d13.extras).toMatchObject({ rhr_partial: false, hrv_window: "sleep", hrv_day_avg: 45 });
    expect(d13.hrv_ms).toBe(60);
    expect(d14.extras).toMatchObject({ rhr_partial: true, hrv_window: "night" });
    expect(d14.hrv_ms).toBe(70);
    expect(r.counts.hrv).toBe(2);
  });

  it("carries the flags into the merged day", () => {
    const r = parseShortcut(body, TZ, "2026-12-14");
    const days = mergeDays(r.batch.daily as unknown as Record<string, unknown>[], []);
    expect(days.find((d) => d.date === "2026-12-14")).toMatchObject({ resting_hr: 52, resting_hr_partial: true, hrv_daytime: false });
    expect(days.find((d) => d.date === "2026-12-13")).toMatchObject({ resting_hr: 62, resting_hr_partial: false });
  });
});

describe("readiness in the morning", () => {
  const end = "2026-12-14";
  const prior: ReadinessDay[] = Array.from({ length: 10 }, (_, i) => ({
    date: addDays(end, i - 10),
    hrv_ms: 70 + (i % 3) * 5,
    resting_hr: 66 + (i % 2),
    sleep_min: 460,
  }));

  it("leaves a not-final resting pulse out of the score and out of the norm", () => {
    const hist = [...prior.slice(0, -1), { ...prior.at(-1)!, resting_hr: 40, resting_hr_partial: true }];
    const today: ReadinessDay = { date: end, hrv_ms: 75, resting_hr: 52, resting_hr_partial: true, sleep_min: 450 };
    const r = computeReadiness(today, [...hist, today]);
    const rhr = r.components.find((c) => c.key === "rhr")!;
    expect(rhr.weight).toBe(0);
    expect(rhr.note).toMatch(/в оценку он не входит/);
    expect(rhr.baseline).toBe(66); // the partial 40 of yesterday isn't in the norm (with it: 64)
    expect(r.limiting).not.toContain("rhr");
    // Same day with a final value counts it.
    const fin = computeReadiness({ ...today, resting_hr_partial: false }, [...hist, today]);
    expect(fin.components.find((c) => c.key === "rhr")!.weight).toBeGreaterThan(0);
  });

  it("is preliminary without sleep when the watch usually gives one", () => {
    const today: ReadinessDay = { date: end, hrv_ms: 75, resting_hr: 66 };
    expect(computeReadiness(today, [...prior, today]).missing).toEqual(["sleep"]);
    expect(computeReadiness({ ...today, sleep_min: 430 }, [...prior, today]).missing).toEqual([]);
    // A tracker that never sends sleep: nothing is missing.
    const noSleep = prior.map((d) => ({ ...d, sleep_min: null }));
    expect(computeReadiness(today, [...noSleep, today]).missing).toEqual([]);
  });

  it("leaves daytime-only HRV out of the score and the norm", () => {
    const hist = [...prior.slice(0, -1), { ...prior.at(-1)!, hrv_ms: 20, hrv_daytime: true }];
    const today: ReadinessDay = { date: end, hrv_ms: 30, hrv_daytime: true, resting_hr: 66, sleep_min: 460 };
    const r = computeReadiness(today, [...hist, today]);
    expect(r.components.find((c) => c.key === "hrv")).toBeUndefined();
    const ok = computeReadiness({ ...today, hrv_ms: 75, hrv_daytime: false }, [...hist, today]);
    const hrv = ok.components.find((c) => c.key === "hrv")!;
    expect(hrv.baseline).toBeGreaterThan(70); // the daytime 20 isn't in the norm
  });
});
