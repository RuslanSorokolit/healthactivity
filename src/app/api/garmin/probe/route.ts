import { connection } from "next/server";
import { probeGarminToken } from "@/lib/sources/garmin/relay";

/**
 * Preview deployments only (they are behind Vercel login): how Garmin's token endpoint answers from
 * the app's own region (Tokyo). Compare with GET /api/garmin/token, which runs in Washington.
 */
export async function GET() {
  await connection(); // always at request time, never prerendered
  if (process.env.VERCEL_ENV === "production") return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(await probeGarminToken(), { headers: { "Cache-Control": "no-store" } });
}
