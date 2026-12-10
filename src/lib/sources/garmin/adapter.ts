import "server-only";
import { GarminApiError, GarminAuthError, type GarminClient } from "./client";
import {
  activityRows,
  dailySummaryRows,
  hrvRows,
  mapActivity,
  mapBodyBattery,
  mapDailySummary,
  mapHrv,
  mapSleep,
  mapWeights,
  sleepRows,
} from "./map";
import { emptyBatch, mergeDaily, type DailyMetricRow, type SourceBatch } from "../types";
import { chunkRange, dateRange, daysBetween } from "../../utils/dates";

/**
 * Longest ranges Garmin accepts per request (found by testing; longer ranges return a bare 400).
 */
const MAX_DAYS = { summary: 28, sleep: 28, hrv: 28, bodyBattery: 28, weight: 90 } as const;

export interface GarminFetchOptions {
  /** Skip sections, e.g. weight when the user has no scale. */
  skip?: Array<"weight" | "activities" | "bodyBattery">;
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
        for (const row of dailySummaryRows(json)) {
          const mapped = mapDailySummary(row);
          if (!mapped) continue;
          daily.push(mapped);
          batch.raw.push({ kind: "daily_summary", record_key: mapped.date, record_date: mapped.date, payload: row });
        }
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
      for (const night of sleepRows(json)) {
        const mapped = mapSleep(night);
        if (!mapped) continue;
        batch.sleep.push(mapped);
        batch.raw.push({ kind: "sleep", record_key: mapped.date, record_date: mapped.date, payload: night });
      }
    }
  });

  // 3. HRV.
  await section("hrv", async () => {
    for (const [a, b] of chunkRange(start, end, MAX_DAYS.hrv)) {
      const json = await client.get(`/hrv-service/hrv/daily/${a}/${b}`);
      for (const summary of hrvRows(json)) {
        const mapped = mapHrv(summary);
        if (!mapped) continue;
        daily.push(mapped);
        batch.raw.push({ kind: "hrv", record_key: mapped.date, record_date: mapped.date, payload: summary });
      }
    }
  });

  // 4. Body Battery charge/drain.
  if (!options.skip?.includes("bodyBattery")) {
    await section("body_battery", async () => {
      for (const [a, b] of chunkRange(start, end, MAX_DAYS.bodyBattery)) {
        const json = await client.get("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: a, endDate: b });
        const rows = Array.isArray(json) ? json : [];
        for (const report of rows) {
          const mapped = mapBodyBattery(report);
          if (!mapped) continue;
          // Summary values (if any) are more reliable for high/low; keep only charge/drain here.
          daily.push({ ...mapped, body_battery_high: undefined, body_battery_low: undefined, extras: {
            bb_high_from_report: mapped.body_battery_high, bb_low_from_report: mapped.body_battery_low,
          } });
          batch.raw.push({ kind: "body_battery", record_key: mapped.date, record_date: mapped.date, payload: compactBodyBattery(report) });
        }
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
        for (const a of rows) {
          const mapped = mapActivity(a);
          if (!mapped) continue;
          batch.activities.push(mapped);
          batch.raw.push({ kind: "activity", record_key: mapped.source_record_id, record_date: mapped.local_date, payload: a });
        }
        if (rows.length < pageSize) break;
      }
    });
  }

  // 6. Weight (only if the user logs weight in Garmin Connect or has an Index scale).
  if (!options.skip?.includes("weight")) {
    await section("weight", async () => {
      for (const [a, b] of chunkRange(start, end, MAX_DAYS.weight)) {
        const json = await client.get(`/weight-service/weight/range/${a}/${b}`, { includeAll: "true" });
        for (const row of mapWeights(json)) {
          batch.body.push(row);
          batch.raw.push({ kind: "weight", record_key: row.source_record_id, record_date: row.date, payload: row });
        }
      }
    });
  }

  // Report-derived Body Battery high/low only fill gaps left by the summary.
  const merged = mergeDaily(daily);
  for (const row of merged) {
    const ex = row.extras ?? {};
    if (row.body_battery_high == null && typeof ex.bb_high_from_report === "number") row.body_battery_high = ex.bb_high_from_report;
    if (row.body_battery_low == null && typeof ex.bb_low_from_report === "number") row.body_battery_low = ex.bb_low_from_report;
    delete ex.bb_high_from_report;
    delete ex.bb_low_from_report;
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
