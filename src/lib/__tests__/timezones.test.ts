import { describe, expect, it } from "vitest";
import { findTz, formatOffset, makeTzOption, matchTz, modernTz, timezoneOptions, tzLabel, tzSeasonNote } from "@/lib/profile/timezones";

const DEC = new Date("2026-12-11T05:00:00Z");
const JUL = new Date("2026-07-11T05:00:00Z");

describe("time-zone labels", () => {
  it("formats offsets with hours, minutes and a real minus", () => {
    expect(formatOffset(480)).toBe("UTC+8");
    expect(formatOffset(330)).toBe("UTC+5:30");
    expect(formatOffset(-180)).toBe("UTC−3");
    expect(formatOffset(-210)).toBe("UTC−3:30");
    expect(formatOffset(0)).toBe("UTC+0");
  });

  it("names zones in Russian with the main city and the country", () => {
    expect(tzLabel(makeTzOption("Asia/Kuala_Lumpur", DEC))).toBe("UTC+8 · Куала-Лумпур, Малайзия");
    expect(tzLabel(makeTzOption("Europe/Moscow", DEC))).toBe("UTC+3 · Москва, Санкт-Петербург, Россия");
    expect(tzLabel(makeTzOption("Asia/Yekaterinburg", DEC))).toBe("UTC+5 · Екатеринбург, Россия");
    expect(makeTzOption("Europe/Kyiv", DEC).n).toBe("Киев, Одесса, Львов, Украина");
    expect(makeTzOption("UTC", DEC).n).toBe("Всемирное время (UTC)");
  });

  it("notes summer time on both hemispheres", () => {
    expect(tzSeasonNote(makeTzOption("Europe/Berlin", DEC))).toBe("летом UTC+2");
    expect(tzSeasonNote(makeTzOption("Europe/Berlin", JUL))).toBe("зимой UTC+1");
    expect(tzSeasonNote(makeTzOption("Australia/Sydney", DEC))).toBe("зимой UTC+10");
    expect(tzSeasonNote(makeTzOption("Asia/Kuala_Lumpur", DEC))).toBeNull();
  });
});

describe("time-zone list", () => {
  const list = timezoneOptions([], DEC);

  it("has every zone once, sorted west to east, with modern names", () => {
    expect(list.length).toBeGreaterThan(400);
    expect(new Set(list.map((o) => o.id)).size).toBe(list.length);
    for (let i = 1; i < list.length; i++) expect(list[i].o).toBeGreaterThanOrEqual(list[i - 1].o);
    expect(list.some((o) => o.id === "Europe/Kyiv")).toBe(true);
    expect(list.some((o) => o.id === "Europe/Kiev")).toBe(false);
    expect(list.some((o) => o.id === "UTC")).toBe(true);
    expect(list.every((o) => !/GMT|undefined/.test(o.n))).toBe(true);
  });

  it("finds a zone by either of its names", () => {
    expect(modernTz("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(findTz(list, "Europe/Kiev")?.id).toBe("Europe/Kyiv");
    expect(findTz(list, "Asia/Kolkata")?.n).toContain("Индия");
    expect(findTz(list, "Etc/UTC")?.id).toBe("UTC");
    expect(findTz(list, null)).toBeUndefined();
  });

  it("keeps a stored zone that the list lacks", () => {
    const withExtra = timezoneOptions(["Etc/GMT-8"], DEC);
    expect(findTz(withExtra, "Etc/GMT-8")?.o).toBe(480);
    expect(withExtra.length).toBe(list.length + 1);
  });

  it("searches by city, country, English name and offset", () => {
    const ids = (q: string) => list.filter((o) => matchTz(o, q)).map((o) => o.id);
    expect(ids("киев")).toEqual(["Europe/Kyiv"]);
    expect(ids("Ёкатеринбург")).toEqual(["Asia/Yekaterinburg"]);
    expect(ids("kuala")).toEqual(["Asia/Kuala_Lumpur"]);
    expect(ids("бали")).toEqual(["Asia/Makassar"]);
    expect(ids("+8")).toContain("Asia/Kuala_Lumpur");
    expect(ids("+8").every((id) => findTz(list, id)!.o === 480)).toBe(true);
    expect(ids("utc-3")).toContain("America/Sao_Paulo");
    expect(ids("5:30")).toContain("Asia/Kolkata");
    expect(ids("")).toHaveLength(list.length);
  });
});
