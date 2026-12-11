import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../../utils/dates";
import { emptyBatch, type RawRecord } from "../types";
import { persistBatch } from "../../sync/persist";
import { importWater } from "../../water/server";
import { HC_INTERVAL_KINDS, HC_KEEP_DAYS, mergeHeartDay, parseHealthConnect, rebuildDays, type StoredRecord } from "./map";

const SOURCE = "health_connect" as const;

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Every stored record of these days (paged: a day of minute-by-minute steps is many rows). */
async function loadDays(db: SupabaseClient, userId: string, dates: string[]): Promise<StoredRecord[]> {
  const out: StoredRecord[] = [];
  for (const part of chunks(dates, 20)) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from("raw_records")
        .select("kind, record_key, record_date, payload")
        .eq("user_id", userId)
        .eq("source", SOURCE)
        .in("record_date", part)
        .like("kind", "hc_%")
        .order("kind")
        .order("record_key")
        .range(from, from + 999);
      if (error) throw new Error(`raw_records read: ${error.message}`);
      out.push(...((data ?? []) as StoredRecord[]));
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

export interface HcIngestResult {
  from: string | null;
  to: string | null;
  records: number;
  deleted: number;
  days: number;
  nights: number;
  workouts: number;
  weights: number;
  skipped: number;
  unknown: string[];
  /** What the sanity check dropped or corrected (src/lib/sources/sanity.ts). */
  warnings: string[];
  /** Water records saved. */
  water: number;
}

/**
 * Stores one HC Webhook payload and rebuilds every day it touched from all stored records,
 * so late, edited and deleted records always leave correct day totals.
 */
export async function ingestHealthConnect(db: SupabaseClient, userId: string, payload: unknown, timeZone: string, today: string): Promise<HcIngestResult> {
  const parsed = parseHealthConnect(payload, timeZone, today);
  const touched = new Set<string>(parsed.records.map((r) => r.date));
  const raw: RawRecord[] = parsed.records.map((r) => ({ kind: r.kind, record_key: r.key, record_date: r.date, payload: r.payload }));

  // Heart rate keeps one row per day: join the new range with the stored one.
  if (parsed.heart.length) {
    const { data } = await db
      .from("raw_records")
      .select("record_key, payload")
      .eq("user_id", userId)
      .eq("source", SOURCE)
      .eq("kind", "hc_heart_rate_day")
      .in(
        "record_key",
        parsed.heart.map((h) => h.date),
      );
    const prev = new Map((data ?? []).map((r) => [r.record_key as string, r.payload]));
    for (const h of parsed.heart) {
      raw.push({ kind: "hc_heart_rate_day", record_key: h.date, record_date: h.date, payload: mergeHeartDay(prev.get(h.date), h) });
      touched.add(h.date);
    }
  }
  if (raw.length) await persistBatch(db, userId, SOURCE, { ...emptyBatch(), raw });
  // Water goes straight to the drinks log (one row per phone record).
  const water = parsed.water.length
    ? await importWater(db, userId, parsed.water.map((w) => ({ date: w.date, volume_ml: w.ml, ext_key: w.key, logged_at: w.at })), SOURCE).catch((err) => {
        console.error("[hc] water failed", err);
        return 0;
      })
    : 0;

  // Records deleted on the phone: drop them, and the workout or weigh-in made from them.
  let deleted = 0;
  const sleepGone = new Set<string>();
  for (const ids of chunks(parsed.deletedIds, 100)) {
    const { data } = await db.from("raw_records").select("kind, record_key, record_date").eq("user_id", userId).eq("source", SOURCE).in("record_key", ids);
    // Water records deleted on the phone.
    await db.from("water_log").delete().eq("user_id", userId).eq("source", SOURCE).in("ext_key", ids);
    const rows = data ?? [];
    if (!rows.length) continue;
    deleted += rows.length;
    await db.from("raw_records").delete().eq("user_id", userId).eq("source", SOURCE).in("record_key", ids);
    for (const r of rows) {
      if (r.record_date) touched.add(r.record_date as string);
      if (r.kind === "hc_sleep" && r.record_date) sleepGone.add(r.record_date as string);
    }
    const exercise = rows.filter((r) => r.kind === "hc_exercise").map((r) => r.record_key as string);
    if (exercise.length) await db.from("activities").delete().eq("user_id", userId).eq("source", SOURCE).in("source_record_id", exercise);
    const weights = rows.filter((r) => r.kind === "hc_weight").map((r) => r.record_key as string);
    if (weights.length) await db.from("body_measurements").delete().eq("user_id", userId).eq("source", SOURCE).in("source_record_id", weights);
  }

  const dates = [...touched].sort();
  const batch = rebuildDays(dates.length ? await loadDays(db, userId, dates) : [], dates);
  const saved = await persistBatch(db, userId, SOURCE, batch);

  // A night whose only session was deleted.
  const stillSlept = new Set(batch.sleep.map((s) => s.date));
  const emptyNights = [...sleepGone].filter((d) => !stillSlept.has(d));
  if (emptyNights.length) await db.from("sleep_sessions").delete().eq("user_id", userId).eq("source", SOURCE).in("date", emptyNights);

  // Old minute-by-minute records are no longer needed once their days are final.
  await db
    .from("raw_records")
    .delete()
    .eq("user_id", userId)
    .eq("source", SOURCE)
    .in("kind", [...HC_INTERVAL_KINDS])
    .lt("record_date", addDays(today, -HC_KEEP_DAYS));

  return {
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    records: parsed.records.length,
    deleted,
    days: batch.daily.length,
    nights: batch.sleep.length,
    workouts: batch.activities.length,
    weights: batch.body.length,
    skipped: parsed.skipped,
    unknown: parsed.unknownTypes.slice(0, 20),
    warnings: [...new Set([...parsed.problems, ...saved.warnings])],
    water,
  };
}
