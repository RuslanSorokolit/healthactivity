import { describe, expect, it } from "vitest";
import { parseShortcut, readNumber, readStamp, sectionOf, shortcutText, stageOf } from "../sources/apple/shortcut";

const TZ = "Asia/Kuala_Lumpur";
const TODAY = "2026-12-10";

describe("Health Sync shortcut: lines", () => {
  it("reads ISO and phone-formatted dates", () => {
    expect(readStamp("2026-12-09", TZ)).toEqual({ date: "2026-12-09", time: null, ms: null });
    const iso = readStamp("2026-12-09T23:10:00+08:00", TZ)!;
    expect(iso.date).toBe("2026-12-09");
    expect(iso.time).toBe("23:10:00");
    expect(new Date(iso.ms!).toISOString()).toBe("2026-12-09T15:10:00.000Z");
    // UTC is moved to the person's zone.
    expect(readStamp("2026-12-09T23:10:00Z", TZ)!.date).toBe("2026-12-10");
    expect(readStamp("10 дек. 2026 г., 7:30", TZ)).toMatchObject({ date: "2026-12-10", time: "07:30:00" });
    expect(readStamp("10 декабря 2026 г. в 07:30", TZ)).toMatchObject({ date: "2026-12-10", time: "07:30:00" });
    expect(readStamp("Dec 9, 2026 at 11:10 PM", TZ)).toMatchObject({ date: "2026-12-09", time: "23:10:00" });
    expect(readStamp("10.12.2026", TZ)).toMatchObject({ date: "2026-12-10", time: null });
    expect(readStamp("8123", TZ)).toBeNull();
  });

  it("reads numbers in Russian and English formats", () => {
    expect(readNumber("8123")).toBe(8123);
    expect(readNumber("8 123")).toBe(8123);
    expect(readNumber("8\u00a0123")).toBe(8123);
    expect(readNumber("512,4", 20_000)).toBe(512.4);
    expect(readNumber("6,543", 200_000)).toBe(6543);
    expect(readNumber("512,345", 20_000)).toBe(512.345);
    expect(readNumber("52 уд/мин")).toBe(52);
    expect(readNumber("Core")).toBeNull();
  });

  it("knows section names and sleep stages in both languages", () => {
    expect(sectionOf("steps")).toBe("steps");
    expect(sectionOf("Шаги")).toBe("steps");
    expect(sectionOf("energy")).toBe("energy");
    expect(sectionOf("exercise")).toBe("exercise");
    expect(sectionOf("rhr")).toBe("rhr");
    expect(sectionOf("hrv")).toBe("hrv");
    expect(sectionOf("sleep")).toBe("sleep");
    expect(sectionOf("whatever")).toBeNull();
    expect(stageOf("Deep")).toBe("deep");
    expect(stageOf("Глубокий сон")).toBe("deep");
    expect(stageOf("REM")).toBe("rem");
    expect(stageOf("Быстрый сон")).toBe("rem");
    expect(stageOf("Core")).toBe("core");
    expect(stageOf("Основной сон")).toBe("core");
    expect(stageOf("Awake")).toBe("awake");
    expect(stageOf("In Bed")).toBe("inbed");
    expect(stageOf("Asleep")).toBe("asleep");
    // Ukrainian iPhone (seen on a real phone): Повільний / Глибокий / Швидкий / Без сну
    expect(stageOf("Повільний")).toBe("core");
    expect(stageOf("Глибокий")).toBe("deep");
    expect(stageOf("Швидкий")).toBe("rem");
    expect(stageOf("Без сну")).toBe("awake");
  });

  it("turns JSON fields into sections", () => {
    expect(shortcutText('{"steps":"2026-12-09\\n8000"}')).toBe("#steps\n2026-12-09\n8000");
  });
});

describe("Health Sync shortcut: whole text", () => {
  const text = [
    "#steps",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "3000", // cut by the 7-day window: dropped
    "8123",
    "10 456",
    "2500",
    "#energy",
    "2026-12-08",
    "2026-12-09",
    "410,5",
    "530",
    "#exercise",
    "2026-12-08",
    "2026-12-09",
    "25",
    "40",
    "#rhr",
    "2026-12-09",
    "2026-12-10",
    "58",
    "56",
    "#hrv",
    "2026-12-10",
    "2026-12-10",
    "41",
    "45",
    "#sleep",
    // starts
    "2026-12-09T23:10:00+08:00",
    "2026-12-10T00:00:00+08:00",
    "2026-12-10T02:30:00+08:00",
    "2026-12-10T03:00:00+08:00",
    "2026-12-10T03:10:00+08:00",
    "2026-12-09T23:00:00+08:00",
    // ends
    "2026-12-10T00:00:00+08:00",
    "2026-12-10T02:30:00+08:00",
    "2026-12-10T03:00:00+08:00",
    "2026-12-10T03:10:00+08:00",
    "2026-12-10T06:40:00+08:00",
    "2026-12-10T06:50:00+08:00",
    // stages
    "Core",
    "Deep",
    "REM",
    "Awake",
    "Core",
    "In Bed",
  ].join("\n");

  it("pairs dates with values and builds days", () => {
    const r = parseShortcut(text, TZ, TODAY);
    const d = new Map(r.batch.daily.map((x) => [x.date, x]));
    expect(d.has("2026-12-07")).toBe(false);
    expect(d.get("2026-12-08")).toMatchObject({ steps: 8123 });
    expect(d.get("2026-12-09")).toMatchObject({ steps: 10456, active_kcal: 530, intensity_moderate_min: 40, resting_hr: 58 });
    expect(d.get("2026-12-08")?.active_kcal).toBeUndefined(); // oldest energy day dropped
    expect(d.get("2026-12-10")).toMatchObject({ steps: 2500, resting_hr: 56, hrv_ms: 43, hrv_method: "sdnn" });
    expect(r.counts.steps).toBe(3);
    expect(r.problems).toEqual([]);
  });

  it("builds the night from stages", () => {
    const r = parseShortcut(text, TZ, TODAY);
    expect(r.batch.sleep).toHaveLength(1);
    const n = r.batch.sleep[0];
    expect(n.date).toBe("2026-12-10");
    expect(n.bedtime_local).toBe("23:10:00");
    expect(n.wake_local).toBe("06:40:00");
    // 50 core + 150 deep + 30 rem + 210 core = 440 min asleep, 10 min awake.
    expect(n.total_min).toBe(440);
    expect(n.deep_min).toBe(150);
    expect(n.rem_min).toBe(30);
    expect(n.light_min).toBe(260);
    expect(n.awake_min).toBe(10);
    expect(n.awake_count).toBe(1);
    expect(r.from).toBe("2026-12-08");
    expect(r.to).toBe("2026-12-10");
  });

  it("accepts 'date | value' lines and numeric sleep codes", () => {
    const r = parseShortcut(
      [
        "#steps",
        "2026-12-08 | 7000",
        "2026-12-09 | 9000",
        "#sleep",
        "2026-12-09T23:00:00+08:00",
        "2026-12-10T03:00:00+08:00",
        "2026-12-10T03:00:00+08:00",
        "2026-12-10T07:00:00+08:00",
        "4",
        "5",
      ].join("\n"),
      TZ,
      TODAY,
    );
    expect(r.batch.daily.find((x) => x.date === "2026-12-09")?.steps).toBe(9000);
    expect(r.batch.sleep[0]).toMatchObject({ date: "2026-12-10", total_min: 480, deep_min: 240, rem_min: 240 });
  });

  it("reports what it could not read", () => {
    const r = parseShortcut("#steps\nвчера\n8000", TZ, TODAY);
    expect(r.from).toBeNull();
    expect(r.problems).toContain("steps_mismatch");
    expect(parseShortcut("hello", TZ, TODAY).problems).toContain("no_sections");
    const noTime = parseShortcut("#sleep\n2026-12-09\n2026-12-10\nCore", TZ, TODAY);
    expect(noTime.problems).toContain("sleep_no_time");
  });
});

describe("Health Sync shortcut: the ready-made one (scripts/shortcut), iPhone in Ukrainian", () => {
  const text = [
    "#ver 1",
    "#steps",
    "2026-12-08T00:00:00+08:00",
    "2026-12-09T00:00:00+08:00",
    "2026-12-10T00:00:00+08:00",
    "4 120",
    "9\u00a0876",
    "2 301",
    "#energy",
    "2026-12-09T00:00:00+08:00",
    "2026-12-10T00:00:00+08:00",
    "512,345",
    "120,5",
    "#exercise",
    "#distance",
    "2026-12-09T00:00:00+08:00",
    "2026-12-10T00:00:00+08:00",
    "3,4",
    "7,25",
    "#rhr",
    "2026-12-10T08:05:00+08:00",
    "61",
    "#hrv",
    "2026-12-10T01:12:00+08:00",
    "2026-12-10T05:40:00+08:00",
    "38,5",
    "44,5",
    "#weight",
    "#sleep",
    "2026-12-09T23:30:00+08:00",
    "2026-12-10T01:00:00+08:00",
    "2026-12-10T02:00:00+08:00",
    "2026-12-10T02:10:00+08:00",
    "2026-12-10T01:00:00+08:00",
    "2026-12-10T02:00:00+08:00",
    "2026-12-10T02:10:00+08:00",
    "2026-12-10T06:30:00+08:00",
    "Основний",
    "Глибокий",
    "Неспання",
    "REM",
    "#end",
  ].join("\n");

  it("reads every section and the night", () => {
    const r = parseShortcut(text, TZ, TODAY);
    const d = new Map(r.batch.daily.map((x) => [x.date, x]));
    expect(d.get("2026-12-09")).toMatchObject({ steps: 9876 });
    expect(d.get("2026-12-09")?.distance_m).toBeUndefined(); // the oldest day of a list is cut by the window
    expect(d.get("2026-12-10")).toMatchObject({ steps: 2301, active_kcal: 121, distance_m: 7250, resting_hr: 61, hrv_ms: 41.5 });
    expect(r.batch.sleep[0]).toMatchObject({ date: "2026-12-10", deep_min: 60, rem_min: 260, light_min: 90, awake_min: 10, total_min: 410 });
    expect(r.problems).toEqual([]);
  });

  it("knows Ukrainian stage names and dates", () => {
    expect(stageOf("Глибокий")).toBe("deep");
    expect(stageOf("Основний")).toBe("core");
    expect(stageOf("Неспання")).toBe("awake");
    expect(stageOf("У ліжку")).toBe("inbed");
    expect(stageOf("Швидкий сон")).toBe("rem");
    expect(readStamp("10 груд. 2026 р. о 07:30", TZ)).toMatchObject({ date: "2026-12-10", time: "07:30:00" });
    expect(readStamp("3 квіт. 2026 р., 23:05", TZ)).toMatchObject({ date: "2026-04-03", time: "23:05:00" });
  });
});

describe("menstrual flow from Apple", () => {
  it("reads HealthKit codes and words in three languages", async () => {
    const { flowFromApple, cycleDaysFrom } = await import("../sources/apple/cycle");
    expect(flowFromApple(2)).toBe("light");
    expect(flowFromApple("4")).toBe("heavy");
    expect(flowFromApple(5)).toBe("none");
    expect(flowFromApple("Medium")).toBe("medium");
    expect(flowFromApple("Умеренные")).toBe("medium");
    expect(flowFromApple("Обильные")).toBe("heavy");
    expect(flowFromApple("Слабкі")).toBe("light");
    expect(flowFromApple("Рясні")).toBe("heavy");
    expect(flowFromApple("Не указано")).toBe("medium");
    expect(flowFromApple("Нет")).toBe("none");
    expect(flowFromApple("что-то")).toBeNull();
    expect(cycleDaysFrom([{ date: "2026-12-01", value: "Light" }, { date: "2026-12-01", value: "Heavy" }, { date: "2026-12-02", value: 5 }])).toEqual([
      { date: "2026-12-01", flow: "heavy" },
      { date: "2026-12-02", flow: null },
    ]);
  });

  it("parses an optional #cycle section of the shortcut", () => {
    const text = ["#steps", "2026-12-08", "2026-12-09", "5000", "6000", "#cycle", "2026-12-07T08:00:00+08:00", "2026-12-08T08:00:00+08:00", "Medium", "Light"].join("\n");
    const r = parseShortcut(text, "Asia/Kuala_Lumpur", "2026-12-10");
    expect(r.cycle).toEqual([
      { date: "2026-12-07", flow: "medium" },
      { date: "2026-12-08", flow: "light" },
    ]);
    expect(r.counts.cycle).toBe(2);
    expect(r.batch.daily.length).toBe(1);
  });
});
