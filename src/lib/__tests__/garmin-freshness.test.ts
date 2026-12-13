import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GarminClient } from "../sources/garmin/client";
import { fetchGarminRange } from "../sources/garmin/adapter";
import { mapBodyBattery, mapDayDetails } from "../sources/garmin/map";
import { garminFreshness, inSeconds, stillProcessing, type GarminFreshness } from "../sources/garmin/freshness";
import { emptyBatch } from "../sources/types";

// Ruslan's day on 2026-12-13 (Kuala Lumpur, UTC+8). Local midnight = 2026-12-12T16:00Z.
const MIDNIGHT = Date.parse("2026-12-12T16:00:00Z");
const local = (hh: number, mm: number) => MIDNIGHT + (hh * 60 + mm) * 60_000;
const STALE_POINTS = [[MIDNIGHT, 5], [local(6, 39), 30], [local(10, 9), 41], [local(13, 24), 36], [local(16, 4), 28]];
const FRESH_POINTS = [...STALE_POINTS, [local(19, 42), 17]];
const UPLOAD = "2026-12-13T11:58:42.106"; // 19:58 local, as Garmin writes it (GMT, no zone)

function jwt(expSeconds: number): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64({ exp: expSeconds })}.sig`;
}

/** A fake Garmin answering by path. */
function fakeGarmin(routes: Record<string, unknown>) {
  const log: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    log.push(`${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/personal-api-key/token")) return new Response(jwt(Math.floor(Date.now() / 1000) + 20 * 3600), { status: 200 });
    const body = routes[url.pathname];
    return new Response(body === undefined ? "[]" : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetchFn, log };
}

describe("Body Battery report: the latest point and its time", () => {
  it("takes the last point by time, in both array layouts", () => {
    const a = mapBodyBattery({ date: "2026-12-13", charged: 36, drained: 24, bodyBatteryValuesArray: FRESH_POINTS })!;
    expect(a.extras).toEqual({ body_battery_latest: 17, body_battery_latest_at: "2026-12-13T11:42:00.000Z" });
    const b = mapBodyBattery({ date: "2026-12-13", bodyBatteryValuesArray: [[local(9, 0), "MEASURED", 40, 2], [local(8, 0), "MEASURED", 30, 2]] })!;
    expect(b.extras).toEqual({ body_battery_latest: 40, body_battery_latest_at: new Date(local(9, 0)).toISOString() });
  });

  it("gives no time when points carry none", () => {
    const a = mapBodyBattery({ date: "2026-12-10", charged: 60, bodyBatteryValuesArray: [[1, 40], [2, 92]] })!;
    expect(a.extras).toEqual({});
  });
});

describe("day details (usersummary/daily)", () => {
  it("reads Body Battery at waking and the upload time", () => {
    const row = mapDayDetails({ bodyBatteryAtWakeTime: 38, bodyBatteryHighestValue: 41, lastSyncTimestampGMT: UPLOAD }, "2026-12-13");
    expect(row).toEqual({ date: "2026-12-13", source: "garmin", extras: { body_battery_at_wake: 38, garmin_upload_at: "2026-12-13T11:58:42.106Z" } });
    expect(mapDayDetails({ totalSteps: 10 }, "2026-12-13")).toBeNull();
    expect(mapDayDetails(null, "2026-12-13")).toBeNull();
  });
});

describe("Garmin adapter: current Body Battery", () => {
  const summary = (latest: number) => ({
    data: [{
      calendarDate: "2026-12-13",
      movement: { steps: { value: 13487 } },
      bodyBattery: { maxValue: 41, minValue: 5, latestValue: latest, chargedValue: 36, drainedValue: 13 },
      wellnessChronology: { endTimestampGmt: "2026-12-13T11:58:00.0" },
    }],
  });

  it("uses the report's timed point, Garmin's value at waking and the upload time", async () => {
    const { fetchFn, log } = fakeGarmin({
      "/usersummary-service/v2/dailysummaries": summary(28),
      "/wellness-service/wellness/bodyBattery/reports/daily": [{ date: "2026-12-13", charged: 36, drained: 13, bodyBatteryValuesArray: STALE_POINTS }],
      "/usersummary-service/usersummary/daily": { bodyBatteryAtWakeTime: 38, lastSyncTimestampGMT: UPLOAD },
    });
    const client = new GarminClient("key", { fetch: fetchFn, sleep: async () => {} });
    const batch = await fetchGarminRange(client, "2026-12-12", "2026-12-13", { skip: ["activities", "weight", "fitness"] });
    const today = batch.daily.find((d) => d.date === "2026-12-13")!;
    expect(today.extras).toMatchObject({
      body_battery_latest: 28,
      body_battery_latest_at: new Date(local(16, 4)).toISOString(),
      body_battery_at_wake: 38,
      garmin_upload_at: "2026-12-13T11:58:42.106Z",
      data_until: "2026-12-13T11:58:00.000Z",
    });
    expect(Object.keys(today.extras ?? {}).some((k) => k.startsWith("bb_"))).toBe(false);
    // One day-details request per day of a short range.
    expect(log.filter((l) => l.startsWith("/usersummary-service/usersummary/daily")).length).toBe(2);
  });

  it("keeps the summary's value without a time when the report has no points", async () => {
    const { fetchFn } = fakeGarmin({ "/usersummary-service/v2/dailysummaries": summary(28) });
    const client = new GarminClient("key", { fetch: fetchFn, sleep: async () => {} });
    const batch = await fetchGarminRange(client, "2026-12-13", "2026-12-13", { skip: ["activities", "weight", "fitness"] });
    expect(batch.daily[0].extras).toMatchObject({ body_battery_latest: 28, body_battery_latest_at: null });
  });

  it("skips day details for long ranges (history load)", async () => {
    const { fetchFn, log } = fakeGarmin({});
    const client = new GarminClient("key", { fetch: fetchFn, sleep: async () => {} });
    await fetchGarminRange(client, "2026-11-01", "2026-12-13", { skip: ["activities", "weight", "fitness"] });
    expect(log.some((l) => l.startsWith("/usersummary-service/usersummary/daily"))).toBe(false);
  });
});

describe("is Garmin still working on the upload?", () => {
  const base: GarminFreshness = {
    upload_at: "2026-12-13T11:58:42.106Z",
    bb_at: new Date(local(16, 4)).toISOString(),
    bb: 28,
    night: true,
    fp: "a",
  };
  const t = (iso: string) => Date.parse(iso);

  it("waits for Body Battery right after an upload (Ruslan, 19:59)", () => {
    expect(stillProcessing(base, t("2026-12-13T11:59:44Z"))).toBe("body_battery");
  });

  it("stops once Body Battery has caught up (19:42 point for a 19:58 upload)", () => {
    const fresh = { ...base, bb_at: new Date(local(19, 42)).toISOString(), bb: 17 };
    expect(stillProcessing(fresh, t("2026-12-13T12:05:00Z"))).toBeNull();
  });

  it("does not wait on an old upload: nothing new is coming until the phone uploads again", () => {
    expect(stillProcessing(base, t("2026-12-13T12:30:00Z"))).toBeNull();
    expect(stillProcessing({ ...base, upload_at: null }, t("2026-12-13T11:59:44Z"))).toBeNull();
  });

  it("waits for the night's sleep in the morning only", () => {
    const morning = { ...base, bb_at: null, night: false, upload_at: "2026-12-13T01:40:00Z" };
    expect(stillProcessing(morning, t("2026-12-13T01:41:00Z"), { localHour: 9 })).toBe("sleep");
    expect(stillProcessing(morning, t("2026-12-13T01:41:00Z"), { localHour: 15 })).toBeNull();
  });

  it("checks once more while numbers keep changing between checks", () => {
    const fresh = { ...base, bb_at: new Date(local(19, 42)).toISOString(), fp: "b" };
    expect(stillProcessing(fresh, t("2026-12-13T12:01:00Z"), { previousFp: "a" })).toBe("changing");
    expect(stillProcessing(fresh, t("2026-12-13T12:01:00Z"), { previousFp: "b" })).toBeNull();
  });

  it("builds the fingerprint and times from a batch", () => {
    const batch = emptyBatch();
    batch.daily.push({ date: "2026-12-13", source: "garmin", steps: 100, extras: { body_battery_latest: 28, body_battery_latest_at: "2026-12-13T08:04:00.000Z", garmin_upload_at: "2026-12-13T11:58:42.106Z" } });
    const f = garminFreshness(batch, "2026-12-13");
    expect(f).toMatchObject({ upload_at: "2026-12-13T11:58:42.106Z", bb_at: "2026-12-13T08:04:00.000Z", bb: 28, night: false });
    batch.daily[0].extras!.body_battery_latest = 17;
    expect(garminFreshness(batch, "2026-12-13").fp).not.toBe(f.fp);
  });
});

describe("re-check wording", () => {
  it("says the pause in plain Russian", () => {
    expect(inSeconds(40)).toBe("через 40 секунд");
    expect(inSeconds(21)).toBe("через 21 секунду");
    expect(inSeconds(60)).toBe("через минуту");
    expect(inSeconds(90)).toBe("через полторы минуты");
    expect(inSeconds(120)).toBe("через 2 минуты");
    expect(inSeconds(180)).toBe("через 3 минуты");
    expect(inSeconds(300)).toBe("через 5 минут");
  });
});
