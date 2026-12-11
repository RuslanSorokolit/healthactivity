"use server";

import { after } from "next/server";
import { refresh, revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { pollQrLogin, startQrLogin } from "@/lib/sources/xiaomi/client";
import { configOf, rebuildXiaomiRows, saveToken, syncXiaomi, type XiaomiConfig } from "@/lib/sources/xiaomi/sync";
import { refreshGame } from "@/lib/game/refresh";
import { localDate } from "@/lib/utils/dates";

export type XiaomiQr = { loginUrl: string; lp: string; qrSvg: string | null; qrImage: string | null; /** Seconds the code stays valid (the page counts them on its own clock). */ ttlS: number } | { error: string };

/** Starts the QR login: the person scans the code in Xiaomi Home (no password here). */
export async function startXiaomiLogin(): Promise<XiaomiQr> {
  await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  try {
    const qr = await startQrLogin();
    const qrSvg = await QRCode.toString(qr.loginUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).catch(() => null);
    return { loginUrl: qr.loginUrl, lp: qr.lp, qrSvg, qrImage: qr.qrImage, ttlS: qr.timeoutS };
  } catch (err) {
    console.error("[xiaomi] QR start failed", err);
    return { error: `Xiaomi не дал QR-код: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export type XiaomiPoll = { status: "pending" | "expired" } | { status: "ok" } | { status: "error"; error: string };

/** Asked by the page every few seconds until the code was scanned (each call waits ≤25 s). */
export async function pollXiaomiLogin(lp: string): Promise<XiaomiPoll> {
  const { userId, profile } = await requireUser();
  if (!hasAdminKey()) return { status: "error", error: "Сервер ещё не настроен." };
  try {
    const res = await pollQrLogin(lp);
    if (res.status !== "ok") return res;
    const admin = createAdminClient();
    const { data: prev } = await admin.from("source_connections").select("config").eq("user_id", userId).eq("source", "xiaomi").maybeSingle();
    const old = configOf(prev?.config) as XiaomiConfig & { account?: string };
    await saveToken(admin, userId, res.session.token);
    // Another Xiaomi account than before: start over (scales, profiles, history).
    const config = old.account === res.session.token.userId ? old : { account: res.session.token.userId };
    await admin.from("source_connections").update({ config, last_error: null }).eq("user_id", userId).eq("source", "xiaomi");
    const session = res.session;
    after(async () => {
      const r = await syncXiaomi(admin, userId, profile.timezone, { session, budgetMs: 240_000, trigger: "connect", personName: profile.display_name });
      if (r?.added) await refreshGame(userId, localDate(profile.timezone)).catch(() => undefined);
    });
    revalidatePath("/", "layout");
    return { status: "ok" };
  } catch (err) {
    console.error("[xiaomi] QR poll failed", err);
    return { status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

/** «Загрузить сейчас»: one pull right away. */
export async function syncXiaomiNow(): Promise<{ ok?: string; error?: string }> {
  const { userId, profile } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const r = await syncXiaomi(createAdminClient(), userId, profile.timezone, { trigger: "manual", personName: profile.display_name });
  if (!r) return { error: "Весы не подключены." };
  if (r.status !== "ok") return { error: r.message ?? "Не получилось." };
  if (r.added) await refreshGame(userId, localDate(profile.timezone)).catch(() => undefined);
  refresh();
  if (r.member == null && r.members?.length) return { ok: "Данные с весов получены. Выберите ниже, какой профиль ваш: до этого я ничего не загружаю." };
  return { ok: r.added ? `Готово: новых взвешиваний — ${r.added}.` : "Новых взвешиваний нет. Если вы только что взвесились, откройте Xiaomi Home, чтобы весы передали данные, и попробуйте ещё раз." };
}

/** On a shared scale: whose weighings are mine. */
/** Whose weighings on the scale are mine; null = none of these profiles is me. */
export async function chooseXiaomiMember(name: string | null): Promise<{ ok?: string; error?: string }> {
  const { userId, profile } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const { data: conn } = await admin.from("source_connections").select("id, config").eq("user_id", userId).eq("source", "xiaomi").maybeSingle();
  if (!conn) return { error: "Весы не подключены." };
  const cfg = configOf(conn.config);
  if (name != null && !cfg.members?.some((m) => m.name === name)) return { error: "Такого профиля на весах нет." };
  await admin.from("source_connections").update({ config: { ...cfg, member: name, member_chosen: true } }).eq("id", conn.id);
  const n = await rebuildXiaomiRows(admin, userId, profile.timezone, name);
  await refreshGame(userId, localDate(profile.timezone)).catch(() => undefined);
  refresh();
  if (name == null) {
    return {
      ok: "Хорошо: в этом аккаунте Xiaomi ваших взвешиваний нет, поэтому из него ничего не загружается. Скорее всего, весы записывают вас в ваш собственный аккаунт Xiaomi: нажмите «Отключить» и подключите весы снова, отсканировав код в своём Xiaomi Home.",
    };
  }
  return { ok: `Готово: взяты взвешивания профиля «${name || "без имени"}» (${n}).` };
}

export async function disconnectXiaomi(): Promise<{ ok?: string; error?: string }> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const { error } = await createAdminClient().rpc("delete_source_secret", { p_user: userId, p_source: "xiaomi" });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Весы Xiaomi отключены, вход удалён. Загруженные взвешивания остались." };
}
