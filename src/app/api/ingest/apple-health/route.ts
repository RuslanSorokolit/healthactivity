import { after } from "next/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { INGEST_KEY_RE, hashIngestKey } from "@/lib/sources/apple/key";
import { isHealthAutoExport, mapHealthAutoExport } from "@/lib/sources/apple/map";
import { parseShortcut } from "@/lib/sources/apple/shortcut";
import type { AppleCycleDay } from "@/lib/sources/apple/cycle";
import { importCycleDays } from "@/lib/cycle/server";
import { importWater } from "@/lib/water/server";
import { localDate } from "@/lib/utils/dates";
import type { SourceBatch } from "@/lib/sources/types";
import { persistBatch } from "@/lib/sync/persist";
import { afterNewData, earlierPushInFlight, getProfile } from "@/lib/sync/run";
import { ingestLinkPage } from "@/lib/sources/ingest-page";

// A first upload can carry 90 days; scores and points for them take a few seconds.
export const maxDuration = 120;

/** Vercel rejects bodies over ~4.5 MB before they reach us; this guards smaller limits. */
const MAX_BYTES = 4_400_000;

function keyFrom(request: Request): string {
  const url = new URL(request.url);
  const q = url.searchParams.get("key");
  if (q) return q.trim();
  const auth = request.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return (request.headers.get("x-api-key") ?? "").trim();
}

/**
 * Receives Apple Health data, either from the Health Auto Export iOS app ("REST API"
 * automation, JSON, Version 2) or from the free "Health Sync" shortcut built in Apple's
 * Shortcuts app. Each user has a personal link with a random key from the settings page.
 */
/** Opened in a browser by mistake: explain instead of offering a file download. */
export function GET(request: Request) {
  return ingestLinkPage("apple", new URL(request.url).origin);
}

export async function POST(request: Request) {
  if (!hasAdminKey()) return Response.json({ error: "not_configured" }, { status: 503 });

  const key = keyFrom(request);
  if (!INGEST_KEY_RE.test(key)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const db = createAdminClient();
  const { data: conn } = await db
    .from("source_connections")
    .select("id, user_id, status")
    .eq("source", "apple_health")
    .eq("ingest_token_hash", hashIngestKey(key))
    .maybeSingle();
  if (!conn || conn.status === "disconnected") return Response.json({ error: "unauthorized" }, { status: 401 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return Response.json({ error: "too_large", hint: "Turn on Batch Requests and turn off route data." }, { status: 413 });

  const body = await request.text();
  let payload: unknown = null;
  try {
    payload = JSON.parse(body);
  } catch {
    /* plain text from the free "Health Sync" shortcut */
  }

  const userId = conn.user_id as string;
  const profile = await getProfile(db, userId);
  if (!profile) return Response.json({ error: "unauthorized" }, { status: 401 });

  // Two senders share the link: Health Auto Export (JSON with data.metrics / data.workouts)
  // and the free shortcut from Apple's Shortcuts app (sectioned text).
  const format = isHealthAutoExport(payload) ? "hae" : "shortcut";
  let batch: SourceBatch, from: string | null, to: string | null;
  let cycle: AppleCycleDay[] = [];
  let water: Array<{ date: string; ml: number }> = [];
  const extra: Record<string, unknown> = { format };
  if (format === "hae") {
    const mapped = mapHealthAutoExport(payload);
    ({ batch, from, to, cycle, water } = mapped);
    extra.automation = request.headers.get("automation-name");
    extra.unknown = mapped.unknownMetrics.slice(0, 20);
  } else {
    const parsed = parseShortcut(body, profile.timezone, localDate(profile.timezone));
    ({ batch, from, to, cycle, water } = parsed);
    extra.sections = parsed.counts;
    if (parsed.problems.length) extra.problems = parsed.problems;
    if (parsed.unknownStages.length) extra.unknown_stages = parsed.unknownStages.slice(0, 10);
    // The last text as sent, to see what a hand-built shortcut really produces.
    batch.raw.push({ kind: "shortcut_payload", record_key: "last", record_date: localDate(profile.timezone), payload: { text: body.slice(0, 30_000), length: body.length } });
  }
  const counts = { days: batch.daily.length, nights: batch.sleep.length, workouts: batch.activities.length, weights: batch.body.length };
  const now = new Date().toISOString();

  try {
    const saved = await persistBatch(db, userId, "apple_health", batch);
    if (saved.warnings.length) extra.problems = [...new Set([...((extra.problems as string[] | undefined) ?? []), ...saved.warnings])];
    // Menstrual flow (private; a failure here never fails the sync).
    if (cycle.length) extra.cycle_days = await importCycleDays(db, userId, cycle, "apple").catch((e) => `error: ${e instanceof Error ? e.message : String(e)}`);
    // Water from «Здоровье» (a daily total per day; what the person logs in the app stays separate).
    if (water.length) {
      extra.water_days = await importWater(
        db,
        userId,
        water.map((w) => ({ date: w.date, volume_ml: w.ml, ext_key: `day:${w.date}` })),
        "apple",
      ).catch((e) => `error: ${e instanceof Error ? e.message : String(e)}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.from("source_connections").update({ status: "error", last_sync_at: now, last_error: message.slice(0, 500) }).eq("id", conn.id);
    console.error(`[apple] ${userId} save failed: ${message}`);
    return Response.json({ error: "save_failed" }, { status: 500 });
  }

  await db
    .from("source_connections")
    .update({
      status: "active",
      last_sync_at: now,
      last_success_at: from ? now : undefined,
      last_error: from || format === "hae" ? null : "Команда «Health Sync» прислала данные, но в них не нашлось ни дат, ни значений. Проверьте действие «Текст» по шагам ниже.",
    })
    .eq("id", conn.id);

  const run = await db
    .from("sync_runs")
    .insert({
      user_id: userId,
      source: "apple_health",
      trigger: "push",
      status: "ok",
      finished_at: now,
      stats: { ...counts, range: [from, to], ...extra },
    })
    .select("id")
    .single();

  // Readiness, the morning plan and points run after the response, so the app on the phone isn't kept waiting.
  if (from && to) {
    const [lo, hi] = [from, to];
    after(async () => {
      const base = { ...counts, range: [from, to], ...extra };
      try {
        // A second upload seconds after the first (a double tap, a retry) must not write the advice twice.
        const busy = await earlierPushInFlight(db, userId, "apple_health", run.data?.id);
        const stats = await afterNewData(db, profile, lo, hi, busy ? null : "push");
        if (run.data?.id) {
          await db.from("sync_runs").update({ stats: { ...base, ...stats, ...(busy ? { advice: "left_to_earlier_upload" } : {}), processed: true } }).eq("id", run.data.id);
        }
      } catch (err) {
        console.error(`[apple] ${userId} post-processing failed:`, err);
        if (run.data?.id) await db.from("sync_runs").update({ stats: { ...base, processed: true, post_error: String(err).slice(0, 300) } }).eq("id", run.data.id);
      }
    });
  }

  if (format === "shortcut" && !from) {
    return Response.json({ ok: false, ...counts, hint: "Nothing readable arrived: check the Text action (see the app's settings)." });
  }
  return Response.json({ ok: true, ...counts });
}
