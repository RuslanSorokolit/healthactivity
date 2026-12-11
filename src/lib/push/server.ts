import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WebPushError, generateVAPIDKeys, sendNotification } from "web-push";
import { notifyOf, type NotifyKind, type PushMessage } from "./prefs";

/** The site that sends (VAPID "subject"); Apple requires an https URL or a mailto. */
const SUBJECT = "https://health-activities.vercel.app";

let cachedKeys: { publicKey: string; privateKey: string } | null = null;

/**
 * The app's VAPID key pair. Created on first use and kept in the database (private key in
 * Vault), so nobody has to paste keys into settings. Needs the admin client.
 */
export async function vapidKeys(admin: SupabaseClient): Promise<{ publicKey: string; privateKey: string } | null> {
  if (cachedKeys) return cachedKeys;
  const read = async () => {
    const { data } = await admin.rpc("get_push_keys");
    const row = (Array.isArray(data) ? data[0] : data) as { public_key?: string; private_key?: string } | null;
    return row?.public_key && row.private_key ? { publicKey: row.public_key, privateKey: row.private_key } : null;
  };
  let keys = await read();
  if (!keys) {
    const fresh = generateVAPIDKeys();
    const { error } = await admin.rpc("init_push_keys", { p_public: fresh.publicKey, p_private: fresh.privateKey });
    if (error) {
      console.error("[push] init keys failed", error.message);
      return null;
    }
    keys = await read();
  }
  cachedKeys = keys;
  return keys;
}

interface SubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failures: number;
}

/**
 * Sends one notification to every device of these people who want this kind of news.
 * Dead subscriptions (404/410, or 5 failures in a row) are removed. Never throws.
 */
export async function sendPush(admin: SupabaseClient, userIds: string | string[], msg: PushMessage): Promise<{ sent: number; failed: number }> {
  const ids = [...new Set(Array.isArray(userIds) ? userIds : [userIds])];
  const result = { sent: 0, failed: 0 };
  if (!ids.length) return result;
  try {
    const keys = await vapidKeys(admin);
    if (!keys) return result;

    let wanted = ids;
    if (msg.kind !== "test") {
      const { data: profiles } = await admin.from("profiles").select("id, notify").in("id", ids);
      wanted = (profiles ?? []).filter((p) => notifyOf(p.notify)[msg.kind as NotifyKind]).map((p) => p.id as string);
      if (!wanted.length) return result;
    }
    const { data: subs } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth, failures").in("user_id", wanted);
    if (!subs?.length) return result;

    const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, tag: msg.tag ?? null });
    const ttl = msg.kind === "morning" ? 6 * 3600 : msg.kind === "evening" ? 2 * 3600 : 24 * 3600;
    const now = new Date().toISOString();
    await Promise.all(
      (subs as SubRow[]).map(async (s) => {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
            vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
            TTL: ttl,
            urgency: msg.kind === "evening" ? "normal" : "high",
            timeout: 8000,
          });
          result.sent += 1;
          await admin.from("push_subscriptions").update({ last_ok_at: now, failures: 0 }).eq("id", s.id);
        } catch (err) {
          result.failed += 1;
          const status = err instanceof WebPushError ? err.statusCode : 0;
          if (status === 404 || status === 410 || s.failures >= 4) {
            await admin.from("push_subscriptions").delete().eq("id", s.id);
          } else {
            await admin.from("push_subscriptions").update({ failures: s.failures + 1 }).eq("id", s.id);
          }
          console.error(`[push] ${msg.kind} → ${status || "error"}`, err instanceof Error ? err.message : err);
        }
      }),
    );
  } catch (err) {
    console.error("[push] send failed", err instanceof Error ? err.message : err);
  }
  return result;
}
