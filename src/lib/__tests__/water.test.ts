import { describe, expect, it } from "vitest";
import { drinkFacts, hotClimate, litres, paceHint, waterDay, waterForPrompt, waterTarget, type WaterRow } from "../water/rules";
import { parseShortcut } from "../sources/apple/shortcut";
import { mapHealthAutoExport } from "../sources/apple/map";
import { parseHealthConnect } from "../sources/health-connect/map";
import { weekNumbers } from "../learning/week-numbers";

const TZ = "Asia/Kuala_Lumpur";
const TODAY = "2026-12-10";

describe("water target", () => {
  it("starts from EFSA drinks for the sex and scales with weight", () => {
    expect(waterTarget({ sex: "female", weightKg: null, hot: false, workoutMin: 0, alcoholLastNight: 0 }).ml).toBe(1600);
    expect(waterTarget({ sex: "male", weightKg: null, hot: false, workoutMin: 0, alcoholLastNight: 0 }).ml).toBe(2000);
    expect(waterTarget({ sex: "male", weightKg: 91, hot: false, workoutMin: 0, alcoholLastNight: 0 }).ml).toBe(2600);
    // Scaling is bounded both ways.
    expect(waterTarget({ sex: "female", weightKg: 40, hot: false, workoutMin: 0, alcoholLastNight: 0 }).ml).toBe(1350);
    expect(waterTarget({ sex: "male", weightKg: 150, hot: false, workoutMin: 0, alcoholLastNight: 0 }).ml).toBe(2600);
  });

  it("adds heat, workouts and a night with alcohol, and says why", () => {
    const t = waterTarget({ sex: "male", weightKg: 80, hot: true, workoutMin: 60, alcoholLastNight: 4 });
    expect(t.parts.map((p) => p.label)).toEqual(["норма для вашего веса (80 кг)", "жара и влажность", "тренировки (60 мин)", "после алкоголя"]);
    expect(t.parts[2].ml).toBe(800);
    expect(t.parts[3].ml).toBe(400);
    expect(t.ml).toBe(t.parts.reduce((s, p) => s + p.ml, 0));
    expect(waterTarget({ sex: "male", weightKg: 80, hot: false, workoutMin: 600, alcoholLastNight: 20 }).ml).toBeLessThanOrEqual(5000);
  });

  it("knows a hot climate by time zone", () => {
    expect(hotClimate("Asia/Kuala_Lumpur")).toBe(true);
    expect(hotClimate("Europe/Moscow")).toBe(false);
    expect(hotClimate(null)).toBe(false);
  });
});

describe("drinks", () => {
  it("counts caffeine, energy and free sugars", () => {
    expect(drinkFacts("water", 500)).toEqual({ caffeine_mg: 0, kcal: 0, sugar_g: 0 });
    expect(drinkFacts("coffee", 200).caffeine_mg).toBe(80);
    expect(drinkFacts("soda", 330)).toMatchObject({ kcal: 139, sugar_g: 35 });
  });

  const rows: WaterRow[] = [
    { date: "2026-12-09", logged_at: "2026-12-09T00:30:00Z", kind: "water", volume_ml: 500, caffeine_mg: 0, kcal: 0, sugar_g: 0, source: "manual" },
    { date: "2026-12-09", logged_at: "2026-12-09T01:00:00Z", kind: "coffee", volume_ml: 200, caffeine_mg: 80, kcal: 2, sugar_g: 0, source: "manual" },
    // 16:30 in Kuala Lumpur: late caffeine.
    { date: "2026-12-09", logged_at: "2026-12-09T08:30:00Z", kind: "coffee_milk", volume_ml: 250, caffeine_mg: 75, kcal: 125, sugar_g: 15, source: "manual" },
    { date: "2026-12-09", logged_at: "2026-12-09T10:00:00Z", kind: "soda", volume_ml: 330, caffeine_mg: 0, kcal: 139, sugar_g: 35, source: "manual" },
    { date: "2026-12-10", logged_at: "2026-12-10T00:10:00Z", kind: "water", volume_ml: 250, caffeine_mg: 0, kcal: 0, sugar_g: 0, source: "manual" },
  ];

  it("sums a day and finds late caffeine", () => {
    const d = waterDay(rows, "2026-12-09", TZ);
    expect(d).toMatchObject({ ml: 1280, caffeine_mg: 155, caffeine_late_mg: 75, kcal: 266, sugar_g: 50, count: 4 });
  });

  it("gives the advice yesterday, today and the week", () => {
    const target = waterTarget({ sex: "male", weightKg: 80, hot: true, workoutMin: 0, alcoholLastNight: 0 });
    const p = waterForPrompt({ rows, today: TODAY, yesterday: "2026-12-09", timeZone: TZ, target, yesterdayTarget: 2800, hot: true, dates7: ["2026-12-08", "2026-12-09"] });
    expect(p).toMatchObject({ logging: true, today_so_far_ml: 250, yesterday_ml: 1280, avg_7d_ml: 1280, days_logged_7d: 1, caffeine_after_14_yesterday_mg: 75, sweet_drinks_yesterday: { free_sugar_g: 50 } });
    expect(waterForPrompt({ rows: [], today: TODAY, yesterday: "2026-12-09", timeZone: TZ, target, yesterdayTarget: 2800, hot: true, dates7: [] })).toEqual({
      logging: false,
      target_ml: target.ml,
      hot_climate: true,
    });
  });

  it("nudges only when clearly behind, in the daytime", () => {
    expect(paceHint(200, 2800, 15)).toMatch(/стакан/);
    expect(paceHint(1600, 2800, 15)).toBeNull();
    expect(paceHint(0, 2800, 9)).toBeNull();
    expect(paceHint(0, 2800, 23)).toBeNull();
    expect(litres(1250)).toBe("1,25");
    expect(litres(2000)).toBe("2");
  });

  it("averages drinks per logged day for the weekly numbers", () => {
    const n = weekNumbers([], "2026-12-14", null, [], [
      { date: "2026-12-08", volume_ml: 2000 },
      { date: "2026-12-09", volume_ml: 1000 },
      { date: "2026-12-09", volume_ml: 500 },
      { date: "2026-12-02", volume_ml: 1200 },
    ]);
    expect(n.water).toEqual({ now: 1750, prev: 1200, days: 2 });
    expect(weekNumbers([], "2026-12-14", null, []).water).toBeNull();
  });
});

describe("water from phones", () => {
  it("reads a #water section from the shortcut, in ml or litres", () => {
    const text = ["#water", "2026-12-07T08:00:00+08:00", "2026-12-08T09:00:00+08:00", "2026-12-08T15:00:00+08:00", "2026-12-09T10:00:00+08:00", "250", "500", "300", "750"].join("\n");
    const r = parseShortcut(text, TZ, TODAY);
    // The oldest day may be cut by the window and is left out.
    expect(r.water).toEqual([
      { date: "2026-12-08", ml: 800 },
      { date: "2026-12-09", ml: 750 },
    ]);
    const l = parseShortcut(["#Вода", "2026-12-08", "2026-12-09", "1,5 л", "2 л"].join("\n"), TZ, TODAY);
    expect(l.water.at(-1)).toEqual({ date: "2026-12-09", ml: 2000 });
  });

  it("reads Dietary Water from Health Auto Export", () => {
    const r = mapHealthAutoExport({
      data: {
        metrics: [
          { name: "dietary_water", units: "mL", data: [{ date: "2026-12-09 00:00:00 +0800", qty: 1850 }] },
          { name: "dietary_water", units: "fl_oz_us", data: [{ date: "2026-12-10 00:00:00 +0800", qty: 10 }] },
        ],
      },
    });
    expect(r.water).toEqual([
      { date: "2026-12-09", ml: 1850 },
      { date: "2026-12-10", ml: 296 },
    ]);
    expect(r.unknownMetrics).toEqual([]);
  });

  it("reads hydration records from Health Connect", () => {
    const p = parseHealthConnect(
      {
        hydration: [
          { liters: 0.35, start_time: "2026-12-09T08:30:00+08:00", end_time: "2026-12-09T08:31:00+08:00", metadata: { id: "h1", data_origin: "com.water.app" } },
          { liters: 9, start_time: "2026-12-09T09:30:00+08:00", metadata: { id: "h2" } },
        ],
      },
      TZ,
      TODAY,
    );
    expect(p.water).toEqual([{ date: "2026-12-09", ml: 350, key: "h1", at: "2026-12-09T00:30:00.000Z" }]);
    expect(p.unknownTypes).toEqual([]);
  });
});
