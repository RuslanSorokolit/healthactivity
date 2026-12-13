/**
 * Is Garmin still working on what the watch has just uploaded?
 *
 * Why (2026-12-13): the phone uploads the watch's data to Garmin, and steps, calories, pulse and
 * stress show up at once, but Garmin works out Body Battery (and the night's sleep) on its servers
 * a few minutes later. Ruslan synced Garmin Connect at 19:58 and pressed «Обновить» five times
 * within a minute: Garmin still answered with the 16:00 Body Battery (28) while Garmin Connect on
 * the phone already showed 17. A few minutes later the API had 17 as well.
 *
 * So after «Обновить» the app checks again by itself for a few minutes after a fresh upload, and
 * stops as soon as nothing is left to catch up.
 */
import type { SourceBatch } from "../types";

/** What one sync saw for today, kept in sync_runs.stats.fresh and handed to the next check. */
export interface GarminFreshness {
  /** When the phone last uploaded the watch's data to Garmin (ISO). */
  upload_at: string | null;
  /** Time of the latest Body Battery point Garmin has worked out (ISO). */
  bb_at: string | null;
  /** That Body Battery value. */
  bb: number | null;
  /** Whether last night's sleep is already there. */
  night: boolean;
  /** Today's numbers in one string: a change between two checks means Garmin is still updating. */
  fp: string;
}

/** Checks go on for this long after an upload: Garmin usually catches up within minutes. */
export const PROCESSING_WINDOW_MS = 15 * 60_000;
/** Body Battery this much older than the upload has not been worked out yet. */
export const BB_LAG_MS = 30 * 60_000;
/** Pauses before the automatic re-checks after «Обновить» (seconds). */
export const RECHECK_DELAYS_S = [40, 60, 90, 120, 180] as const;

export function garminFreshness(batch: SourceBatch, today: string): GarminFreshness {
  const day = batch.daily.find((d) => d.date === today && d.source === "garmin");
  const ex = (day?.extras ?? {}) as Record<string, unknown>;
  const night = batch.sleep.find((s) => s.date === today);
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const upload = str(ex.garmin_upload_at) ?? str(ex.data_until);
  const bb = typeof ex.body_battery_latest === "number" ? ex.body_battery_latest : null;
  const todayActivities = batch.activities.filter((a) => a.local_date === today).map((a) => a.source_record_id).sort();
  const fp = JSON.stringify([
    day?.steps, day?.total_kcal, day?.active_kcal, day?.resting_hr, day?.stress_avg, day?.hrv_ms, day?.hrv_status,
    day?.intensity_moderate_min, day?.intensity_vigorous_min, day?.body_battery_high, day?.body_battery_low,
    day?.body_battery_charged, day?.body_battery_drained, bb, ex.body_battery_at_wake, ex.data_until,
    night?.total_min, night?.score, night?.deep_min, night?.rem_min, todayActivities,
  ]);
  return { upload_at: upload, bb_at: str(ex.body_battery_latest_at), bb, night: Boolean(night?.total_min), fp };
}

export type ProcessingReason = "body_battery" | "sleep" | "changing";

/**
 * Why another check is worth it, or null when there is nothing to wait for.
 * `previousFp` is the fingerprint from the check before (null on the person's own press);
 * `localHour` is the person's hour now (sleep is only waited for in the morning).
 */
export function stillProcessing(
  f: GarminFreshness,
  now: number,
  opts: { previousFp?: string | null; localHour?: number } = {},
): ProcessingReason | null {
  const upload = f.upload_at ? Date.parse(f.upload_at) : NaN;
  if (!Number.isFinite(upload)) return null;
  const sinceUpload = now - upload;
  // Old upload: whatever Garmin has is final until the phone uploads again.
  if (sinceUpload < -5 * 60_000 || sinceUpload > PROCESSING_WINDOW_MS) return null;
  const bbAt = f.bb_at ? Date.parse(f.bb_at) : NaN;
  if (Number.isFinite(bbAt) && upload - bbAt > BB_LAG_MS) return "body_battery";
  if (!f.night && opts.localHour != null && opts.localHour >= 4 && opts.localHour < 13) return "sleep";
  if (opts.previousFp && opts.previousFp !== f.fp) return "changing";
  return null;
}

/** State of the «Обновить» button: the message, and when to check again by itself. */
export interface SyncState {
  error?: string;
  ok?: string;
  /** Seconds until the next automatic check; absent = no more checks. */
  recheck?: number;
  /** How many automatic checks have run (sent back with the next one). */
  attempt?: number;
  /** Fingerprint from this check (sent back with the next one). */
  fp?: string;
}

/** «через 40 секунд», «через минуту», «через полторы минуты», «через 3 минуты». */
export function inSeconds(s: number): string {
  if (s < 60) return `через ${s} ${s % 10 === 1 && s % 100 !== 11 ? "секунду" : s % 10 >= 2 && s % 10 <= 4 && (s % 100 < 12 || s % 100 > 14) ? "секунды" : "секунд"}`;
  if (s === 60) return "через минуту";
  if (s === 90) return "через полторы минуты";
  const m = Math.round(s / 60);
  return `через ${m} ${m % 10 === 1 && m % 100 !== 11 ? "минуту" : m % 10 >= 2 && m % 10 <= 4 && (m % 100 < 12 || m % 100 > 14) ? "минуты" : "минут"}`;
}
