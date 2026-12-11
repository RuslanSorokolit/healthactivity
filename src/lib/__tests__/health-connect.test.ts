import { describe, expect, it } from "vitest";
import { exerciseType, mergeHeartDay, parseHealthConnect, rebuildDays, type StoredRecord } from "../sources/health-connect/map";

const TZ = "Asia/Kuala_Lumpur";
const TODAY = "2026-12-10";
const meta = (id: string, origin = "com.fitbit.FitbitMobile") => ({ id, data_origin: origin, last_modified_time: "2026-12-10T01:00:00Z" });

const payload = {
  timestamp: "2026-12-10T09:00:00+08:00",
  app_version: "1.9.35",
  timezone: TZ,
  steps: [
    { count: 3000, start_time: "2026-12-09T08:00:00+08:00", end_time: "2026-12-09T09:00:00+08:00", metadata: meta("s1") },
    { count: 5000, start_time: "2026-12-09T18:00:00+08:00", end_time: "2026-12-09T19:00:00+08:00", metadata: meta("s2") },
    // The phone counted the same walk: the bigger app total wins, nothing is added twice.
    { count: 6000, start_time: "2026-12-09T08:00:00+08:00", end_time: "2026-12-09T19:00:00+08:00", metadata: meta("p1", "com.google.android.apps.fitness") },
    // Late evening in UTC is already the next day in Kuala Lumpur.
    { count: 700, start_time: "2026-12-09T17:30:00Z", end_time: "2026-12-09T17:45:00Z", metadata: meta("s3") },
  ],
  total_calories: [{ calories: 2450.4, start_time: "2026-12-09T00:00:00+08:00", end_time: "2026-12-10T00:00:00+08:00", metadata: meta("c1") }],
  heart_rate: [
    { bpm: 54, time: "2026-12-09T04:00:00+08:00" },
    { time: "2026-12-09T12:00:00+08:00", avg: 90, min: 80, max: 151, bpm: 90 },
  ],
  resting_heart_rate: [{ bpm: 57, time: "2026-12-09T07:00:00+08:00", metadata: meta("r1") }],
  heart_rate_variability: [
    { rmssd_millis: 40, time: "2026-12-09T23:30:00+08:00", metadata: meta("h1") },
    { rmssd_millis: 46, time: "2026-12-10T03:00:00+08:00", metadata: meta("h2") },
  ],
  sleep: [
    {
      session_end_time: "2026-12-10T06:30:00+08:00",
      duration_seconds: 7.5 * 3600,
      stages: [
        { stage: "4", start_time: "2026-12-09T23:00:00+08:00", end_time: "2026-12-10T01:00:00+08:00", duration_seconds: 7200 },
        { stage: "5", start_time: "2026-12-10T01:00:00+08:00", end_time: "2026-12-10T02:30:00+08:00", duration_seconds: 5400 },
        { stage: "1", start_time: "2026-12-10T02:30:00+08:00", end_time: "2026-12-10T02:45:00+08:00", duration_seconds: 900 },
        { stage: "6", start_time: "2026-12-10T02:45:00+08:00", end_time: "2026-12-10T04:15:00+08:00", duration_seconds: 5400 },
        { stage: "4", start_time: "2026-12-10T04:15:00+08:00", end_time: "2026-12-10T06:30:00+08:00", duration_seconds: 8100 },
      ],
      metadata: meta("sl1"),
    },
  ],
  exercise: [
    {
      type: "56",
      title: "Утренний бег",
      start_time: "2026-12-09T07:00:00+08:00",
      end_time: "2026-12-09T07:40:00+08:00",
      duration_seconds: 2400,
      distance_meters: 6100,
      avg_heart_rate_bpm: 148,
      max_heart_rate_bpm: 171,
      metadata: meta("e1"),
    },
  ],
  weight: [{ kilograms: 72.35, time: "2026-12-09T07:10:00+08:00", metadata: meta("w1", "com.xiaomi.wearable") }],
  body_fat: [{ percentage: 18.4, time: "2026-12-09T07:10:00+08:00", metadata: meta("f1", "com.xiaomi.wearable") }],
  deleted: [{ type: "steps", id: "old-1" }],
  oxygen_saturation: [{ percentage: 97, time: "2026-12-09T03:00:00+08:00" }],
};

function stored(): StoredRecord[] {
  const p = parseHealthConnect(payload, TZ, TODAY);
  const rows: StoredRecord[] = p.records.map((r) => ({ kind: r.kind, record_key: r.key, record_date: r.date, payload: r.payload }));
  for (const h of p.heart) rows.push({ kind: "hc_heart_rate_day", record_key: h.date, record_date: h.date, payload: { min: h.min, max: h.max } });
  return rows;
}

describe("Health Connect", () => {
  it("maps exercise types", () => {
    expect(exerciseType("56")).toEqual(["running", "run"]);
    expect(exerciseType(70)).toEqual(["strength_training", "strength"]);
    expect(exerciseType("EXERCISE_TYPE_YOGA")).toEqual(["yoga", "mobility"]);
    expect(exerciseType("999")).toEqual(["type_999", "other"]);
  });

  it("parses records with their local day", () => {
    const p = parseHealthConnect(payload, TZ, TODAY);
    const steps = p.records.filter((r) => r.kind === "hc_steps");
    expect(steps.map((s) => s.date)).toEqual(["2026-12-09", "2026-12-09", "2026-12-09", "2026-12-10"]);
    expect(steps[0].key).toBe("s1");
    // Evening HRV belongs to the coming night.
    expect(p.records.filter((r) => r.kind === "hc_hrv").map((r) => r.date)).toEqual(["2026-12-10", "2026-12-10"]);
    expect(p.heart).toEqual([{ date: "2026-12-09", min: 54, max: 151 }]);
    expect(p.deletedIds).toEqual(["old-1"]);
    expect(p.unknownTypes).toEqual(["oxygen_saturation"]);
  });

  it("ignores records that are too old", () => {
    const p = parseHealthConnect({ steps: [{ count: 10, start_time: "2026-01-01T08:00:00+08:00", metadata: meta("x") }] }, TZ, TODAY);
    expect(p.records).toHaveLength(0);
    expect(p.skipped).toBe(1);
  });

  it("drops steps faster than a person can walk", () => {
    const p = parseHealthConnect(
      {
        steps: [
          // 91 234 steps in half an hour: typed in, not walked.
          { count: 91234, start_time: "2026-12-10T15:00:00+08:00", end_time: "2026-12-10T15:30:00+08:00" },
          // A brisk hour of walking stays.
          { count: 7000, start_time: "2026-12-10T08:00:00+08:00", end_time: "2026-12-10T09:00:00+08:00", metadata: meta("ok") },
          // No end time: judged as one hour.
          { count: 40000, start_time: "2026-12-10T10:00:00+08:00" },
        ],
        distance: [{ meters: 90000, start_time: "2026-12-10T15:00:00+08:00", end_time: "2026-12-10T15:30:00+08:00" }],
      },
      TZ,
      TODAY,
    );
    expect(p.records.map((r) => r.payload.v)).toEqual([7000]);
    expect(p.skipped).toBe(3);
    expect(p.problems.sort()).toEqual(["distance_too_fast", "steps_too_fast"]);
  });

  it("rebuilds days without double counting", () => {
    const batch = rebuildDays(stored(), ["2026-12-09", "2026-12-10"]);
    const d9 = batch.daily.find((d) => d.date === "2026-12-09")!;
    expect(d9).toMatchObject({ steps: 8000, total_kcal: 2450, resting_hr: 57, min_hr: 54, max_hr: 151, intensity_moderate_min: 40, source: "health_connect" });
    const d10 = batch.daily.find((d) => d.date === "2026-12-10")!;
    expect(d10).toMatchObject({ steps: 700, hrv_ms: 43, hrv_method: "rmssd" });

    expect(batch.sleep).toHaveLength(1);
    expect(batch.sleep[0]).toMatchObject({
      date: "2026-12-10",
      bedtime_local: "23:00:00",
      wake_local: "06:30:00",
      total_min: 435,
      deep_min: 90,
      rem_min: 90,
      light_min: 255,
      awake_min: 15,
      awake_count: 1,
    });

    expect(batch.activities).toHaveLength(1);
    expect(batch.activities[0]).toMatchObject({ type: "run", source_type: "running", name: "Утренний бег", local_date: "2026-12-09", duration_s: 2400, distance_m: 6100, avg_hr: 148, source_record_id: "e1" });
    expect(batch.body).toEqual([
      expect.objectContaining({ date: "2026-12-09", weight_kg: 72.35, body_fat_pct: 18.4, source_record_id: "w1" }),
    ]);
  });

  it("keeps the widest heart-rate range of a day", () => {
    expect(mergeHeartDay({ min: 50, max: 140 }, { date: "2026-12-09", min: 54, max: 151 })).toEqual({ min: 50, max: 151 });
    expect(mergeHeartDay(null, { date: "2026-12-09", min: 54, max: 151 })).toEqual({ min: 54, max: 151 });
  });
});
