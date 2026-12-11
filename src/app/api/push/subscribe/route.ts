import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";

const SubSchema = z.object({
  endpoint: z.string().url().max(1000).startsWith("https://"),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
  device: z.string().max(100).optional(),
});

const noStore = { "Cache-Control": "no-store" };

async function signedIn() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return { supabase, userId: (data?.claims?.sub as string | undefined) ?? null };
}

/** Saves this browser's push subscription for the signed-in person (the page and the service worker call it). */
export async function POST(request: Request) {
  const { userId } = await signedIn();
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  if (!hasAdminKey()) return Response.json({ error: "not_configured" }, { status: 503, headers: noStore });
  const parsed = SubSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_subscription" }, { status: 400, headers: noStore });
  const { endpoint, keys, device } = parsed.data;
  const { error } = await createAdminClient()
    .from("push_subscriptions")
    .upsert({ user_id: userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, device: device ?? null, failures: 0 }, { onConflict: "endpoint" });
  if (error) return Response.json({ error: "save_failed" }, { status: 500, headers: noStore });
  return Response.json({ ok: true }, { headers: noStore });
}

/** Forgets this browser's subscription ("Выключить на этом устройстве"). */
export async function DELETE(request: Request) {
  const { supabase, userId } = await signedIn();
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  if (endpoint) await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", userId);
  return Response.json({ ok: true }, { headers: noStore });
}
