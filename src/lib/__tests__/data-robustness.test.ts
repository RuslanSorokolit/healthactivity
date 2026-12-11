import { describe, expect, it } from "vitest";
import { parseShortcut, stageOf, unitOf } from "../sources/apple/shortcut";
import { mapHealthAutoExport } from "../sources/apple/map";
import { sanitizeBatch, sanityText } from "../sources/sanity";
import { emptyBatch, type SleepRow } from "../sources/types";

const TZ = "Asia/Kuala_Lumpur";
const TODAY = "2026-12-11";

/**
 * One night as the ready-made shortcut sends it: all starts, then all ends, then all stage words.
 * The night before is added (cut by the window, dropped by the parser) so the tested night is kept.
 */
function nightText(stages: Array<[string, string, string]>): string {
  const prev: Array<[string, string, string]> = [["2026-12-09T23:00:00+08:00", "2026-12-10T06:00:00+08:00", stages[0][2]]];
  const all = [...prev, ...stages];
  return ["#ver 1", "#sleep", ...all.map((s) => s[0]), ...all.map((s) => s[1]), ...all.map((s) => s[2]), "#end"].join("\n");
}

/** A 7-hour night 23:00–06:00 in four stages, with the stage words given. */
function night(core: string, deep: string, rem: string, awake: string): SleepRow {
  const text = nightText([
    ["2026-12-10T23:00:00+08:00", "2026-12-11T01:00:00+08:00", core],
    ["2026-12-11T01:00:00+08:00", "2026-12-11T02:00:00+08:00", deep],
    ["2026-12-11T02:00:00+08:00", "2026-12-11T02:10:00+08:00", awake],
    ["2026-12-11T02:10:00+08:00", "2026-12-11T04:00:00+08:00", rem],
    ["2026-12-11T04:00:00+08:00", "2026-12-11T06:00:00+08:00", core],
  ]);
  const { batch } = parseShortcut(text, TZ, TODAY);
  const n = batch.sleep.find((s) => s.date === "2026-12-11");
  if (!n) throw new Error("night not found");
  return n;
}

describe("sleep stages in the phone's language", () => {
  it("reads the stage names of a real Ukrainian iPhone (Повільний, Глибокий, Швидкий, Без сну)", () => {
    const n = night("Повільний", "Глибокий", "Швидкий", "Без сну");
    expect(n).toMatchObject({ total_min: 410, light_min: 240, deep_min: 60, rem_min: 110, awake_min: 10 });
  });

  it.each([
    ["English", "Core", "Deep", "REM", "Awake"],
    ["Russian", "Основной", "Глубокий", "Быстрый сон", "Бодрствование"],
    ["German", "Kernschlaf", "Tiefschlaf", "REM-Schlaf", "Wach"],
    ["Spanish", "Sueño básico", "Sueño profundo", "Sueño REM", "Despierto"],
    ["French", "Sommeil léger", "Sommeil profond", "Sommeil paradoxal", "Éveillé"],
    ["Polish", "Sen podstawowy", "Sen głęboki", "Faza REM", "Czuwanie"],
  ])("%s", (_lang, core, deep, rem, awake) => {
    expect(night(core, deep, rem, awake)).toMatchObject({ total_min: 410, light_min: 240, deep_min: 60, rem_min: 110, awake_min: 10 });
  });

  it("never loses a night to a stage word nobody listed", () => {
    expect(stageOf("Zzzblorp")).toBe("unknown");
    const text = nightText([
      ["2026-12-10T23:00:00+08:00", "2026-12-11T01:00:00+08:00", "Zzzblorp"],
      ["2026-12-11T01:00:00+08:00", "2026-12-11T02:00:00+08:00", "Deep"],
      ["2026-12-11T02:00:00+08:00", "2026-12-11T04:00:00+08:00", "REM"],
      ["2026-12-11T04:00:00+08:00", "2026-12-11T06:00:00+08:00", "Zzzblorp"],
    ]);
    const r = parseShortcut(text, TZ, TODAY);
    // The unknown pieces fill the gaps between known stages: they count as light sleep.
    expect(r.batch.sleep.find((s) => s.date === "2026-12-11")).toMatchObject({ total_min: 420, light_min: 240 });
    expect(r.problems).toContain("sleep_unknown_stage");
    expect(r.unknownStages).toEqual(["Zzzblorp"]);
  });

  it("leaves out an unknown word that only covers known stages (like 'in bed' does)", () => {
    const text = nightText([
      ["2026-12-10T22:30:00+08:00", "2026-12-11T06:30:00+08:00", "Blorp"],
      ["2026-12-10T23:00:00+08:00", "2026-12-11T03:00:00+08:00", "Core"],
      ["2026-12-11T03:00:00+08:00", "2026-12-11T06:00:00+08:00", "Deep"],
    ]);
    expect(parseShortcut(text, TZ, TODAY).batch.sleep.find((s) => s.date === "2026-12-11")).toMatchObject({ total_min: 420 });
  });

  it("reads stage words from Health Auto Export samples in any language", () => {
    const { batch } = mapHealthAutoExport({
      data: {
        metrics: [
          {
            name: "sleep_analysis",
            units: "hr",
            data: [
              { startDate: "2026-12-09 23:00:00 +0800", endDate: "2026-12-10 02:00:00 +0800", value: "Повільний", qty: 3 },
              { startDate: "2026-12-10 02:00:00 +0800", endDate: "2026-12-10 03:00:00 +0800", value: "Глибокий", qty: 1 },
              { startDate: "2026-12-10 03:00:00 +0800", endDate: "2026-12-10 06:00:00 +0800", value: "Швидкий", qty: 3 },
            ],
          },
        ],
      },
    });
    expect(batch.sleep[0]).toMatchObject({ total_min: 420, deep_min: 60, light_min: 180, rem_min: 180 });
  });
});

describe("units the phone prints", () => {
  it("knows unit words", () => {
    expect(unitOf("kg")).toBe("kg");
    expect(unitOf("кг")).toBe("kg");
    expect(unitOf("lb")).toBe("lb");
    expect(unitOf("фунтов")).toBe("lb");
    expect(unitOf("mi")).toBe("mi");
    expect(unitOf("km")).toBe("km");
    expect(unitOf("kJ")).toBe("kj");
    expect(unitOf("ккал")).toBe("kcal");
    expect(unitOf("Глибокий")).toBeNull();
  });

  it("converts pounds, miles and kilojoules (unit lines or units after values)", () => {
    const text = [
      "#energy",
      "2026-12-09T00:00:00+08:00",
      "2026-12-10T00:00:00+08:00",
      "2000",
      "2092",
      "kJ",
      "kJ",
      "#distance",
      "2026-12-09T00:00:00+08:00",
      "2026-12-10T00:00:00+08:00",
      "1 mi",
      "2 mi",
      "#weight",
      "2026-12-10T07:00:00+08:00",
      "154,3 lb",
      "#end",
    ].join("\n");
    const { batch } = parseShortcut(text, TZ, TODAY);
    const d = batch.daily.find((x) => x.date === "2026-12-10");
    expect(d?.active_kcal).toBe(500);
    expect(d?.distance_m).toBe(3219);
    expect(batch.body[0].weight_kg).toBeCloseTo(69.99, 1);
  });

  it("keeps the old guess when no unit is printed (km under 300, kilograms)", () => {
    const text = ["#distance", "2026-12-09T00:00:00+08:00", "2026-12-10T00:00:00+08:00", "3,4", "7,25", "#weight", "2026-12-10T07:00:00+08:00", "72,5", "#end"].join("\n");
    const { batch } = parseShortcut(text, TZ, TODAY);
    expect(batch.daily.find((x) => x.date === "2026-12-10")?.distance_m).toBe(7250);
    expect(batch.body[0].weight_kg).toBe(72.5);
  });
});

describe("sanity check before saving", () => {
  const sleepRow = (over: Partial<SleepRow>): SleepRow => ({
    date: "2026-12-11",
    source: "apple_health",
    start_at: "2026-12-10T15:00:00.000Z",
    end_at: "2026-12-10T22:00:00.000Z",
    ...over,
  });

  it("fixes a night that lost its main stage (the Ukrainian iPhone case) and says so", () => {
    const batch = { ...emptyBatch(), sleep: [sleepRow({ total_min: 159, deep_min: 32, rem_min: 127, light_min: 0, awake_min: null })] };
    const r = sanitizeBatch(batch);
    expect(r.batch.sleep[0]).toMatchObject({ total_min: 420, light_min: 261, deep_min: 32, rem_min: 127 });
    expect(r.batch.sleep[0].extras).toMatchObject({ estimated: "stages_incomplete", stages_total_min: 159 });
    expect(r.warnings).toEqual(["sleep_stages_incomplete"]);
    expect(sanityText("sleep_stages_incomplete")).toBeTruthy();
  });

  it("leaves a normal night alone, also one with a long awake stretch", () => {
    expect(sanitizeBatch({ ...emptyBatch(), sleep: [sleepRow({ total_min: 400, awake_min: 20 })] }).warnings).toEqual([]);
    expect(sanitizeBatch({ ...emptyBatch(), sleep: [sleepRow({ total_min: 200, awake_min: 210 })] }).warnings).toEqual([]);
    // A short nap is not "incomplete".
    const nap = sleepRow({ start_at: "2026-12-11T05:00:00.000Z", end_at: "2026-12-11T06:30:00.000Z", total_min: 30 });
    expect(sanitizeBatch({ ...emptyBatch(), sleep: [nap] }).warnings).toEqual([]);
  });

  it("caps sleep longer than the night", () => {
    const r = sanitizeBatch({ ...emptyBatch(), sleep: [sleepRow({ total_min: 900, awake_min: 20 })] });
    expect(r.batch.sleep[0].total_min).toBe(400);
    expect(r.warnings).toEqual(["sleep_longer_than_night"]);
  });

  it("drops impossible day values instead of showing them", () => {
    const r = sanitizeBatch({ ...emptyBatch(), daily: [{ date: "2026-12-10", source: "health_connect", steps: 9_000_000, active_kcal: 450_000, resting_hr: 300, hrv_ms: 45 }] });
    expect(r.batch.daily[0]).toMatchObject({ steps: null, active_kcal: null, resting_hr: null, hrv_ms: 45 });
    expect(r.warnings.sort()).toEqual(["active_kcal_implausible", "resting_hr_implausible", "steps_implausible"]);
  });

  it("turns pounds stored as kilograms back into kilograms, using the last weight", () => {
    const body = [{ source: "apple_health" as const, source_record_id: "d1", measured_at: "2026-12-10T00:00:00Z", date: "2026-12-10", weight_kg: 154 }];
    const r = sanitizeBatch({ ...emptyBatch(), body }, { lastWeightKg: 70 });
    expect(r.batch.body[0].weight_kg).toBeCloseTo(69.85, 1);
    expect(r.warnings).toEqual(["weight_in_pounds"]);
    // Without a weight to compare with, or with a real change, nothing is touched.
    expect(sanitizeBatch({ ...emptyBatch(), body }).batch.body[0].weight_kg).toBe(154);
    expect(sanitizeBatch({ ...emptyBatch(), body }, { lastWeightKg: 150 }).warnings).toEqual([]);
  });
});
