import { connection } from "next/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { GARMIN_STATUS_HEADER, exchangeHere, probeGarminToken, relaySignatureValid } from "@/lib/sources/garmin/relay";

/**
 * Garmin token relay. vercel.json runs this one function in Washington (iad1); the rest of the app
 * stays in Tokyo next to the database. Garmin's token endpoint refuses Tokyo's cloud addresses for
 * days at a time, while data calls from Tokyo with a valid token work. See lib/sources/garmin/relay.ts.
 */
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An answer from the relay itself (not from Garmin): no status header, so the caller goes direct. */
function relayError(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const secret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !hasAdminKey()) return relayError(503, "not_configured");

  const raw = await request.text();
  if (!relaySignatureValid(secret, request.headers.get("x-relay-ts"), request.headers.get("x-relay-sig"), raw)) {
    return relayError(401, "unauthorized");
  }

  let body: { userId?: unknown; key?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return relayError(400, "bad_json");
  }

  let apiKey: string | null = null;
  if (typeof body.key === "string" && body.key.trim().length >= 16) {
    // A key being connected right now: not in Vault yet.
    apiKey = body.key.trim();
  } else if (typeof body.userId === "string" && UUID.test(body.userId)) {
    const { data, error } = await createAdminClient().rpc("get_source_secret", { p_user: body.userId, p_source: "garmin" });
    if (error || !data) return relayError(404, "no_key");
    apiKey = String(data);
  }
  if (!apiKey) return relayError(400, "bad_request");

  const r = await exchangeHere(apiKey);
  console.log(`[garmin-relay] ${process.env.VERCEL_REGION ?? "?"} token: ${r.status || "no answer"} in ${r.ms} ms`);
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
    [GARMIN_STATUS_HEADER]: String(r.status),
    "x-relay-region": process.env.VERCEL_REGION ?? "",
  };
  if (r.retryAfter) headers["Retry-After"] = r.retryAfter;
  // Garmin's own status, so the caller handles it like a direct answer (0 = no answer at all).
  const status = r.status >= 200 && r.status <= 599 ? r.status : 502;
  return new Response(r.status === 0 ? "" : r.body, { status, headers });
}

/** Preview deployments only (they are behind Vercel login): how Garmin answers from this region. */
export async function GET() {
  await connection(); // always at request time, never prerendered
  if (process.env.VERCEL_ENV === "production") return relayError(404, "not_found");
  return Response.json(await probeGarminToken(), { headers: { "Cache-Control": "no-store" } });
}
