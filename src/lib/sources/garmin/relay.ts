import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { GARMIN_BASE_URL, GARMIN_TOKEN_PATH, GARMIN_USER_AGENT } from "./client";

/**
 * Getting the Garmin access token through a function in another Vercel region.
 *
 * Since early December 2026 Garmin's token endpoint often refuses cloud servers (HTTP 500/504),
 * and from Tokyo (hnd1, where the app runs, next to the database) it can refuse for days.
 * Data calls with a valid token keep working from Tokyo. So only the token exchange goes through
 * /api/garmin/token, which vercel.json pins to Washington (iad1); everything else stays in Tokyo.
 *
 * The relay reads the key from Vault itself (or takes the key being connected), so the key never
 * travels between the functions; it answers with Garmin's own status and body, and the client
 * handles them exactly like a direct answer. Calls are signed with an HMAC of the body made with
 * SUPABASE_SECRET_KEY, which both functions already have, so no new secret has to be set by hand.
 */

export const RELAY_PATH = "/api/garmin/token";
/** Garmin's real status, set by the relay. Missing = the relay itself did not work. */
export const GARMIN_STATUS_HEADER = "x-garmin-status";
const MAX_SKEW_MS = 2 * 60_000;
const TIMEOUT_MS = 25_000;

export type RelayBody = { userId: string } | { key: string };
export type TokenRelay = () => Promise<Response>;

function secret(): string | null {
  return process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? null;
}

export function relaySignature(key: string, ts: string, body: string): string {
  return createHmac("sha256", key).update(`${ts}.${body}`).digest("hex");
}

/** Checks the signature and its age; `now` for tests. */
export function relaySignatureValid(key: string, ts: string | null, sig: string | null, body: string, now = Date.now()): boolean {
  if (!ts || !sig || !/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(now - Number(ts)) > MAX_SKEW_MS) return false;
  const expected = Buffer.from(relaySignature(key, ts, body), "hex");
  const given = Buffer.from(sig, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * The relay for one exchange, or null where there is none: outside Vercel production (local runs,
 * previews: their deployment URLs are behind Vercel login), without the secret key, or when
 * GARMIN_TOKEN_RELAY=off.
 */
export function garminTokenRelay(body: RelayBody, fetchFn: typeof fetch = fetch): TokenRelay | null {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const key = secret();
  if (process.env.VERCEL_ENV !== "production" || !host || !key || process.env.GARMIN_TOKEN_RELAY === "off") return null;
  const url = `https://${host}${RELAY_PATH}`;
  return () => {
    const raw = JSON.stringify(body);
    const ts = String(Date.now());
    return fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-relay-ts": ts, "x-relay-sig": relaySignature(key, ts, raw) },
      body: raw,
      signal: AbortSignal.timeout(TIMEOUT_MS + 5_000),
      cache: "no-store",
    });
  };
}

/** One token request to Garmin from the region this code runs in. Network failure = status 0. */
export async function exchangeHere(apiKey: string, fetchFn: typeof fetch = fetch): Promise<{ status: number; body: string; retryAfter: string | null; ms: number }> {
  const started = Date.now();
  try {
    const res = await fetchFn(`${GARMIN_BASE_URL}${GARMIN_TOKEN_PATH}`, {
      method: "POST",
      headers: { Accept: "*/*", Authorization: `ApiKey ${apiKey}`, "User-Agent": GARMIN_USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const body = await res.text().catch(() => "");
    return { status: res.status, body, retryAfter: res.headers.get("retry-after"), ms: Date.now() - started };
  } catch (err) {
    return { status: 0, body: err instanceof Error ? err.message : String(err), retryAfter: null, ms: Date.now() - started };
  }
}

/**
 * Asks Garmin for a token with a made-up key and reports how it answered from this region.
 * 401/403 = Garmin is reachable and checks keys; 500/504 = this region's addresses are refused
 * before the key is even looked at. For comparing regions on preview deployments only.
 */
export async function probeGarminToken(fetchFn: typeof fetch = fetch) {
  const r = await exchangeHere("probe-not-a-real-key", fetchFn);
  return { region: process.env.VERCEL_REGION ?? "local", status: r.status, ms: r.ms, body: r.body.slice(0, 160) };
}
