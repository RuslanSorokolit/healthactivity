import "server-only";
import { GarminApiError, GarminAuthError, type GarminClient } from "./client";
import {
  activityRows,
  dailySummaryRows,
  hrvRows,
  mapActivity,
  mapBodyBattery,
  mapDailySummary,
  mapDayDetails,
  mapFitnessAge,
  mapHrv,
  mapVo2Max,
  mapSleep,
  mapWeights,
  sleepRows,
} from "./map";
import { emptyBatch, mergeDaily, type DailyMetricRow, type SourceBatch } from "../types";
import { chunkRange, dateRange, daysBetween } from "../../utils/dates";

/**
 * Longest ranges Garmin accepts per request (found by testing; longer ranges return a bare 400).
 */
const MAX_DAYS = { summary: 28, sleep: 28, hrv: 28, bodyBattery: 28, weight: 90, vo2: 28 } as const;

export interface GarminFetchOptions {
  /** Skip sections, e.g. weight when the user has no scale. */
  skip?: Array<"weight" | "activities" | "bodyBattery" | "fitness">;
}

/**
 * Pulls every supported section for [start, end] and converts it to the unified model.
 * A failing section is reported in `warnings` and does not stop the others,
 * except an auth error, which means the key is no longer valid.
 */
export async function fetchGarminRange(
  client: GarminClient,
  start: string,
  end: string,
  options: GarminFetchOptions = {},
): Promise<SourceBatch> {
  const batch = emptyBatch();
  const daily: DailyMetricRow[] = [];

  // Without an access token nothing can be loaded. Ask for it once, up front (the client retries
  // with pauses); if Garmin will not give one, report it as a single problem instead of letting
  // every section fail on its own. A rejected key (GarminAuthError) still stops the sync.
  try {
    await client.ensureToken();
  } catch (err) {
    if (!(err instanceof GarminApiError)) throw err;
    batch.warnings.push(`token: HTTP ${err.status}`);
    batch.calls = client.calls;
    return batch;
  }

  const noteUnmapped = (kind: string, a: string, b: string, json: unknown, found: number) => {
    if (found > 0) return;
    const sample = unmappedSample(json);
    if (sample) batch.raw.push({ kind: `unmapped_${kind}`, record_key: `${a}_${b}`, record_date: null, payload: sample });
  };

  const section = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      if (err instanceof GarminAuthError) throw err;
      const msg = err instanceof GarminApiError ? `${name}: HTTP ${err.status}` : `${name}: ${String(err)}`;
      batch.warnings.push(msg);
    }
  };

  // 1. Daily summary: steps, calories, resting HR, stress, Body Battery range.
  await section("summary", async () => {
    let usedRange = true;
    for (const [a, b] of chunkRange(start, end, MAX_DAYS.summary)) {
      try {
        const json = await client.get("/usersummary-service/v2/dailysummaries", { startDate: a, endDate: b });
        let found = 0;
        for (const row of dailySummaryRows(json)) {
          const mapped = mapDailySummary(row);
          if (!mapped) continue;
          found++;
          daily.push(mapped);
          batch.raw.push({ kind: "daily_summary", record_key: mapped.date, record_date: mapped.date, payload: row });
        }
        noteUnmapped("daily_summary", a, b, json, found);
      } catch (err) {
        if (err instanceof GarminApiError && (err.status === 400 || err.status === 404)) {
          usedRange = false;
          break;
        }
        throw err;
      }
    }
    // Fallback: the single-day endpoint, for short windows only.
    if (!usedRange && daysBetween(start, end) <= 7) {
      for (const day of dateRange(start, end)) {
        const json = await client.get("/usersummary-service/usersummary/daily", { calendarDate: day });
        const mapped = mapDailySummary(json && typeof json === "object" ? { calendarDate: day, ...json } : null);
        if (!mapped) continue;
        daily.push(mapped);
        batch.raw.push({ kind: "daily_summary", record_key: day, record_date: day, payload: json });
      }
    }
  });

  // 2. Sleep.
  await section("sleep", async () => {
    for (const [a, b] of chunkRange(start, end, MAX_DAYS.sleep)) {
      const json = await client.get("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: a, endDate: b });
      let found = 0;
      for (const night of sleepRows(json)) {
        const mapped = mapSleep(night);
        if (!mapped) continue;
        found++;
        batch.sleep.push(mapped);
        batch.raw.push({ kind: "sleep", record_key: mapped.date, record_date: mapped.date, payload: night });
      }
      noteUnmapped("sleep", a, b, json, found);
    }
  });

  // 3. HRV.
  await section("hrv", async () => {
    for (const [a, b] of chunkRange(start, end, MAX_DAYS.hrv)) {
      const json = await client.get(`/hrv-service/hrv/daily/${a}/${b}`);
      let found = 0;
      for (const summary of hrvRows(json)) {
        const mapped = mapHrv(summary);
        if (!mapped) continue;
        found++;
        daily.push(mapped);
        batch.raw.push({ kind: "hrv", record_key: mapped.date, record_date: mapped.date, payload: summary });
      }
      noteUnmapped("hrv", a, b, json, found);
    }
  });

  // 4. Body Battery charge/drain.
  if (!options.skip?.includes("bodyBattery")) {
    await section("body_battery", async () => {
      for (const [a, b] of chunkRange(start, end, MAX_DAYS.bodyBattery)) {
        const json = await client.get("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: a, endDate: b });
        const rows = Array.isArray(json) ? json : [];
        let found = 0;
        for (const report of rows) {
          const mapped = mapBodyBattery(report);
          if (!mapped) continue;
          found++;
          // Summary values (if any) are more reliable for high/low; keep only charge/drain here.
          daily.push({ ...mapped, body_battery_high: undefined, body_battery_low: undefined, extras: {
            bb_high_from_report: mapped.body_battery_high, bb_low_from_report: mapped.body_battery_low,
            bb_latest_from_report: mapped.extras?.body_battery_latest, bb_latest_at: mapped.extras?.body_battery_latest_at,
          } });
          batch.raw.push({ kind: "body_battery", record_key: mapped.date, record_date: mapped.date, payload: compactBodyBattery(report) });
        }
        noteUnmapped("body_battery", a, b, Array.isArray(json) ? json.map(compactBodyBattery) : json, found);
      }
    });
  }

  // 5. Activities (paged).
  if (!options.skip?.includes("activities")) {
    await section("activities", async () => {
      const pageSize = 100;
      for (let offset = 0; offset < 2000; offset += pageSize) {
        const json = await client.get("/activitylist-service/activities/search/activities", {
          start: offset,
          limit: pageSize,
          startDate: start,
          endDate: end,
        });
        const rows = activityRows(json);
        let found = 0;
        for (const a of rows) {
          const mapped = mapActivity(a);
          if (!mapped) continue;
          found++;
          batch.activities.push(mapped);
          batch.raw.push({ kind: "activity", record_key: mapped.source_record_id, record_date: mapped.local_date, payload: a });
        }
        noteUnmapped("activity", start, `${end}@${offset}`, json, found);
        if (rows.length < pageSize) break;
      }
    });
  }

  // 6. Weight (only if the user logs weight in Garmin Connect or has an Index scale).
  if (!options.skip?.includes("weight")) {
    await section("weight", async () => {
      for (const [a, b] of chunkRange(start, end, MAX_DAYS.weight)) {
        const json = await client.get(`/weight-service/weight/range/${a}/${b}`, { includeAll: "true" });
        const weights = mapWeights(json);
        noteUnmapped("weight", a, b, json, weights.length);
        for (const row of weights) {
          batch.body.push(row);
          batch.raw.push({ kind: "weight", record_key: row.source_record_id, record_date: row.date, payload: row });
        }
      }
    });
  }

  // 7. VO2max (only after runs or walks outdoors) and Garmin's own «fitness age» for the last day.
  // Extras: a failure (even «not allowed») is only noted, it never marks the sync as failed.
  const optional = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      const msg = err instanceof GarminApiError ? `${name}: HTTP ${err.status}` : err instanceof GarminAuthError ? `${name}: not allowed` : `${name}: ${String(err)}`;
      (batch.notes ??= []).push(msg);
    }
  };
  if (!options.skip?.includes("fitness")) {
    await optional("vo2max", async () => {
      for (const [a, b] of chunkRange(start, end, MAX_DAYS.vo2)) {
        const json = await client.get(`/metrics-service/metrics/maxmet/daily/${a}/${b}`);
        const rows = mapVo2Max(json);
        noteUnmapped("vo2max", a, b, json, rows.length);
        for (const row of rows) {
          daily.push(row);
          batch.raw.push({ kind: "vo2max", record_key: row.date, record_date: row.date, payload: row.extras });
        }
      }
    });
    await optional("fitness_age", async () => {
      const json = await client.get(`/fitnessage-service/fitnessage/v2/${end}`);
      const row = mapFitnessAge(json, end);
      if (row) daily.push(row);
      if (json != null) batch.raw.push({ kind: "fitness_age", record_key: end, record_date: end, payload: json });
    });
  }

  // 8. Recent days in the older one-day format: Body Battery at waking and the time of the phone's
  // last upload (the v2 summary has neither). Short ranges only: one request per day.
  if (daysBetween(start, end) <= 6) {
    await optional("day_details", async () => {
      for (const day of dateRange(start, end)) {
        const row = mapDayDetails(await client.get("/usersummary-service/usersummary/daily", { calendarDate: day }), day);
        if (row) daily.push(row);
      }
    });
  }

  // Report-derived Body Battery high/low only fill gaps left by the summary.
  const merged = mergeDaily(daily);
  for (const row of merged) {
    const ex = (row.extras ??= {});
    if (row.body_battery_high == null && typeof ex.bb_high_from_report === "number") row.body_battery_high = ex.bb_high_from_report;
    if (row.body_battery_low == null && typeof ex.bb_low_from_report === "number") row.body_battery_low = ex.bb_low_from_report;
    // The current Body Battery: the report's last point, which comes with its time. The summary's
    // «latest» has no time, so it stays only where the report has no points.
    if (typeof ex.bb_latest_from_report === "number") {
      ex.body_battery_latest = ex.bb_latest_from_report;
      ex.body_battery_latest_at = ex.bb_latest_at;
    } else if (ex.body_battery_latest != null) {
      ex.body_battery_latest_at = null;
    }
    delete ex.bb_high_from_report;
    delete ex.bb_low_from_report;
    delete ex.bb_latest_from_report;
    delete ex.bb_latest_at;
  }
  batch.daily = merged;
  batch.calls = client.calls;
  return batch;
}

/** Body Battery reports carry a value every few minutes; keep the raw copy small. */
function compactBodyBattery(report: unknown): unknown {
  if (!report || typeof report !== "object") return report;
  const { bodyBatteryValuesArray, ...rest } = report as Record<string, unknown>;
  return { ...rest, valuesCount: Array.isArray(bodyBatteryValuesArray) ? bodyBatteryValuesArray.length : 0 };
}

/**
 * When a response has content but nothing in it was recognized, keep a small sample
 * (one per request range) so the mapping can be fixed from real data.
 */
function unmappedSample(json: unknown): unknown | null {
  if (json == null) return null;
  if (Array.isArray(json)) {
    const filled = json.filter((x) => x && typeof x === "object" && Object.keys(x).length > 2);
    if (!filled.length) return null;
    return { shape: "array", length: json.length, filled: filled.length, first: filled[0], last: filled[filled.length - 1] };
  }
  if (typeof json === "object") {
    const keys = Object.keys(json as Record<string, unknown>);
    if (!keys.length) return null;
    const text = JSON.stringify(json);
    return text.length <= 60_000 ? { shape: "object", keys, body: json } : { shape: "object", keys, size: text.length };
  }
  return { shape: typeof json, value: String(json).slice(0, 500) };
}
