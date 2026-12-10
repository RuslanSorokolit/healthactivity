import { after } from "next/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { runUserSync, type SyncTrigger } from "@/lib/sync/run";

// Garmin backfill plus a Claude call can take a couple of minutes.
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRIGGERS: SyncTrigger[] = ["cron", "cron_retry", "cron_refresh"];

/**
 * Called by pg_cron (Supabase) for one user at a time. The bearer token is a secret
 * generated inside the database and checked there, so it never has to be copied by hand.
 */
export async function POST(request: Request) {
  if (!hasAdminKey()) return Response.json({ error: "not_configured" }, { status: 503 });

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token.length < 32) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { data: ok, error } = await createAdminClient().rpc("verify_cron_secret", { p_secret: token });
  if (error || ok !== true) return Response.json({ error: "unauthorized" }, { status: 401 });

  let body: { userId?: unknown; trigger?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }
  const userId = typeof body.userId === "string" && UUID.test(body.userId) ? body.userId : null;
  const trigger = TRIGGERS.includes(body.trigger as SyncTrigger) ? (body.trigger as SyncTrigger) : "cron";
  if (!userId) return Response.json({ error: "bad_user" }, { status: 400 });

  after(async () => {
    const outcome = await runUserSync(userId, trigger);
    console.log(`[sync] ${userId} ${trigger}: ${outcome.status}${outcome.message ? ` (${outcome.message})` : ""}`);
  });

  return Response.json({ accepted: true }, { status: 202 });
}
