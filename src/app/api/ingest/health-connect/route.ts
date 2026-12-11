import { after } from "next/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { INGEST_KEY_RE, hashIngestKey } from "@/lib/sources/apple/key";
import { ingestHealthConnect } from "@/lib/sources/health-connect/ingest";
import { afterNewData, earlierPushInFlight, getProfile } from "@/lib/sync/run";
import { ingestLinkPage } from "@/lib/sources/ingest-page";
import { localDate } from "@/lib/utils/dates";

// The first upload can carry a month of minute-by-minute records.
export const maxDuration = 120;

/** Vercel rejects bodies over ~4.5 MB before they reach us; HC Webhook splits big syncs. */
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
 * Receives Android watch data (Pixel Watch / Fitbit, Samsung, Xiaomi, Zepp, WHOOP…) that the
 * "HC Webhook" Android app reads from Health Connect and POSTs as JSON. Each user has a
 * personal link with a random key from the settings page.
 */
/** Opened in a browser by mistake: explain instead of offering a file download. */
export function GET(request: Request) {
  return ingestLinkPage("android", new URL(request.url).origin);
}

export async function POST(request: Request) {
  if (!hasAdminKey()) return Response.json({ error: "not_configured" }, { status: 503 });

  const key = keyFrom(request);
  if (!INGEST_KEY_RE.test(key)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const db = createAdminClient();
  const { data: conn } = await db
    .from("source_connections")
    .select("id, user_id, status")
    .eq("source", "health_connect")
    .eq("ingest_token_hash", hashIngestKey(key))
    .maybeSingle();
  if (!conn || conn.status === "disconnected") return Response.json({ error: "unauthorized" }, { status: 401 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return Response.json({ error: "too_large", hint: "Set heart rate resolution to 1 minute or more." }, { status: 413 });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "bad_json", hint: "Choose JSON as the payload format." }, { status: 400 });
  }

  const userId = conn.user_id as string;
  const profile = await getProfile(db, userId);
  if (!profile) return Response.json({ error: "unauthorized" }, { status: 401 });

  const now = new Date().toISOString();
  let result;
  try {
    result = await ingestHealthConnect(db, userId, payload, profile.timezone, localDate(profile.timezone));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.from("source_connections").update({ status: "error", last_sync_at: now, last_error: message.slice(0, 500) }).eq("id", conn.id);
    console.error(`[health-connect] ${userId} save failed: ${message}`);
    return Response.json({ error: "save_failed" }, { status: 500 });
  }

  await db
    .from("source_connections")
    .update({ status: "active", last_sync_at: now, last_success_at: result.from ? now : undefined, last_error: null })
    .eq("id", conn.id);

  const counts = { days: result.days, nights: result.nights, workouts: result.workouts, weights: result.weights };
  const info = { records: result.records, deleted: result.deleted, skipped: result.skipped, unknown: result.unknown, problems: result.warnings, app: (payload as { app_version?: unknown } | null)?.app_version ?? null };
  const run = await db
    .from("sync_runs")
    .insert({ user_id: userId, source: "health_connect", trigger: "push", status: "ok", finished_at: now, stats: { ...counts, range: [result.from, result.to], ...info } })
    .select("id")
    .single();

  // Readiness, the morning plan and points run after the response, so the phone isn't kept waiting.
  if (result.from && result.to) {
    const [lo, hi] = [result.from, result.to];
    after(async () => {
      const base = { ...counts, range: [lo, hi], ...info };
      try {
        // A second upload seconds after the first (a double tap, a retry) must not write the advice twice.
        const busy = await earlierPushInFlight(db, userId, "health_connect", run.data?.id);
        const stats = await afterNewData(db, profile, lo, hi, busy ? null : "push");
        if (run.data?.id) await db.from("sync_runs").update({ stats: { ...base, ...stats, ...(busy ? { advice: "left_to_earlier_upload" } : {}), processed: true } }).eq("id", run.data.id);
      } catch (err) {
        console.error(`[health-connect] ${userId} post-processing failed:`, err);
        if (run.data?.id) await db.from("sync_runs").update({ stats: { ...base, processed: true, post_error: String(err).slice(0, 300) } }).eq("id", run.data.id);
      }
    });
  }

  return Response.json({ ok: true, ...counts, records: result.records });
}
