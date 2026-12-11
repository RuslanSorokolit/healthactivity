import { describe, expect, it } from "vitest";
import { aggregate, parsePeriod, periodFor, spans, valuesIn, windowLabel } from "../trends/periods";
import { change, comparisonFor, verdict, weightGoodWhenUp } from "../trends/summary";

const TODAY = "2026-12-11"; // a Friday

describe("periods", () => {
  it("parses the period and old range links", () => {
    expect(parsePeriod("year")).toBe("year");
    expect(parsePeriod(undefined, "7")).toBe("week");
    expect(parsePeriod(undefined, "28")).toBe("month");
    expect(parsePeriod(undefined, "90")).toBe("quarter");
    expect(parsePeriod("nonsense")).toBe("month");
  });

  it("week and month are day by day with an equal stretch before", () => {
    const w = periodFor("week", TODAY);
    expect(w).toMatchObject({ start: "2026-12-05", end: TODAY, bucket: "day", prev: { from: "2026-11-28", to: "2026-12-04" } });
    expect(spans(w)).toHaveLength(7);
    const m = periodFor("month", TODAY);
    expect(spans(m)).toHaveLength(30);
    expect(m.prev).toEqual({ from: "2026-10-13", to: "2026-11-11" });
  });

  it("3 months is 13 Monday-to-Sunday weeks, the last one partial", () => {
    const q = periodFor("quarter", TODAY);
    expect(q.start).toBe("2026-09-14"); // a Monday
    const s = spans(q);
    expect(s).toHaveLength(13);
    expect(s[0]).toMatchObject({ from: "2026-09-14", to: "2026-09-20", label: "14–20 сен", tick: "14 сен" });
    expect(s.at(-1)).toMatchObject({ from: "2026-12-07", to: TODAY });
    expect(s[2].label).toBe("28 сен – 4 окт");
  });

  it("a year is 12 calendar months", () => {
    const y = periodFor("year", TODAY);
    expect(y.start).toBe("2026-01-01");
    const s = spans(y);
    expect(s).toHaveLength(12);
    expect(s[0]).toMatchObject({ from: "2026-01-01", to: "2026-01-31", tick: "янв 26", label: "январь 2026" });
    expect(s[1].to).toBe("2026-02-28");
    expect(s.at(-1)).toMatchObject({ from: "2026-12-01", to: TODAY, tick: "дек" });
  });

  it("averages only the days with data, or counts gaps as zero when asked", () => {
    const values = new Map([["2026-12-07", 10], ["2026-12-08", 20]]);
    const s = [{ from: "2026-12-07", to: "2026-12-10" }];
    expect(aggregate(s, (d) => values.get(d))[0].value).toBe(15);
    expect(aggregate(s, (d) => values.get(d), { zeroFill: true })[0].value).toBe(7.5);
    expect(valuesIn({ from: "2026-12-01", to: "2026-12-31" }, (d) => values.get(d))).toEqual([10, 20]);
  });

  it("labels windows", () => {
    expect(windowLabel({ from: "2026-12-02", to: "2026-12-08" })).toBe("2–8 дек");
    expect(windowLabel({ from: "2026-11-28", to: "2026-12-04" })).toBe("28 ноя – 4 дек");
  });
});

describe("summary", () => {
  it("ignores everyday noise and colors real changes", () => {
    expect(change("sleep", 430, 420).tone).toBe("same");
    expect(change("sleep", 450, 420).tone).toBe("good");
    expect(change("rhr", 60, 57).tone).toBe("bad");
    expect(change("rhr", 57.5, 57).tone).toBe("same");
    expect(change("steps", 9500, 9000).tone).toBe("same"); // under 10%
    expect(change("steps", 7000, 9000).tone).toBe("bad");
    expect(change("hrv", null, 40).tone).toBeNull();
  });

  it("weight is good when it moves towards the goal", () => {
    expect(weightGoodWhenUp(85, 92)).toBe(false);
    expect(weightGoodWhenUp(70, 62)).toBe(true);
    expect(weightGoodWhenUp(null, 92)).toBeNull();
    expect(change("weight", 91.2, 92, weightGoodWhenUp(85, 92)).tone).toBe("good");
    expect(change("weight", 92.8, 92, null).tone).toBe("neutral");
  });

  it("year compares the last 30 days with the first 30 days of data", () => {
    const y = periodFor("year", TODAY);
    expect(comparisonFor(y, "2026-11-20").prev).toBeNull();
    const c = comparisonFor(y, "2026-06-01");
    expect(c.prev).toEqual({ from: "2026-06-01", to: "2026-06-30" });
    expect(c.now).toEqual({ from: "2026-11-12", to: TODAY });
    expect(c.than).toBe("5 месяцев назад");
  });

  it("writes a one-line verdict", () => {
    const w = periodFor("week", TODAY);
    const cmp = comparisonFor(w, null);
    expect(verdict([change("sleep", 450, 420), change("hrv", 45, 40), change("steps", 6000, 9000)], cmp, "week")).toBe(
      "Лучше, чем на прошлой неделе: сон и HRV. Хуже: шаги.",
    );
    expect(verdict([change("sleep", 425, 420)], cmp, "week")).toBe("Всё примерно как на прошлой неделе.");
    expect(verdict([change("rhr", 62, 58)], cmp, "week")).toBe("Пульс покоя хуже, чем на прошлой неделе. Стоит присмотреться.");
    expect(verdict([change("sleep", 425, null)], cmp, "week")).toBe("Сравнить пока не с чем: за прошлую неделю данных мало.");
  });
});
