import "server-only";
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient } from "../supabase/admin";
import { mailConfigured, sendMail } from "../mail";
import {
  CODE_TTL_MIN,
  MAX_CODE_ATTEMPTS,
  checkFormToken,
  checkSend,
  codeHash,
  ipHash,
  newCode,
  normalizeEmail,
  sameHash,
  sendCheckMessage,
  signFormToken,
  ticketHash,
  type CodePurpose,
  type FormTokenCheck,
} from "./rules";

function secret(): string {
  const s = process.env.AUTH_CODE_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error("SUPABASE_SECRET_KEY is not set.");
  return s;
}

export function formToken(nowMs: number): string {
  return signFormToken(secret(), nowMs);
}

export function checkForm(token: unknown, nowMs: number): FormTokenCheck {
  return checkFormToken(secret(), token, nowMs);
}

export async function visitorIp(): Promise<string | null> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip") || null;
}

export async function userIdByEmail(email: string): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc("user_id_by_email", { p_email: normalizeEmail(email) });
  if (error) throw new Error(`user lookup failed: ${error.message}`);
  return typeof data === "string" ? data : null;
}

/** New accounts made through open sign-up in the last 24 hours. */
export async function openSignupsToday(): Promise<number> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count } = await createAdminClient()
    .from("email_codes")
    .select("id", { count: "exact", head: true })
    .eq("purpose", "signup")
    .gte("used_at", since);
  return count ?? 0;
}

function letter(purpose: CodePurpose, code: string) {
  const what = purpose === "signup" ? "регистрации в Health" : "нового пароля в Health";
  const ignore =
    purpose === "signup"
      ? "Если вы не регистрировались, просто удалите это письмо."
      : "Если вы не просили сменить пароль, просто удалите это письмо: пароль останется прежним.";
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    subject: `${code} — код для Health`,
    text: `Ваш код для ${what}: ${code}\n\nКод действует ${CODE_TTL_MIN} минут. Введите его на странице, где вы его запросили.\n\n${ignore}`,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#14161a">
<p style="font-size:16px;margin:0 0 12px">Ваш код для ${what}:</p>
<p style="font-size:34px;font-weight:700;letter-spacing:6px;margin:0 0 16px">${spaced}</p>
<p style="font-size:14px;color:#55585f;margin:0 0 8px">Код действует ${CODE_TTL_MIN} минут. Введите его на странице, где вы его запросили.</p>
<p style="font-size:13px;color:#8a8d94;margin:16px 0 0">${ignore}</p>
</div>`,
  };
}

/** Sends a fresh code unless a limit says no. Returns an error text for the person, or null. */
export async function sendCode(purpose: CodePurpose, emailRaw: string, ip: string | null): Promise<string | null> {
  if (!mailConfigured()) return "Отправка писем пока не настроена.";
  const email = normalizeEmail(emailRaw);
  const db = createAdminClient();
  const now = Date.now();
  const hourAgo = new Date(now - 3600_000).toISOString();
  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  const ipH = ipHash(secret(), ip);

  const [mine, byIp, all] = await Promise.all([
    db.from("email_codes").select("created_at").eq("email", email).eq("purpose", purpose).gte("created_at", hourAgo).limit(50),
    ipH
      ? db.from("email_codes").select("id", { count: "exact", head: true }).eq("ip_hash", ipH).gte("created_at", hourAgo)
      : Promise.resolve({ count: 0, error: null }),
    db.from("email_codes").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
  ]);
  if (mine.error || all.error) {
    console.error("email_codes read failed", mine.error ?? all.error);
    return "Сервер не смог отправить код. Попробуйте ещё раз через минуту.";
  }
  const check = checkSend({
    emailTimes: (mine.data ?? []).map((r) => Date.parse(r.created_at as string)),
    ipCount: byIp.count ?? 0,
    appCount: all.count ?? 0,
    now,
  });
  const blocked = sendCheckMessage(check);
  if (blocked) return blocked;

  const code = newCode();
  const { data: row, error } = await db
    .from("email_codes")
    .insert({
      email,
      purpose,
      code_hash: codeHash(secret(), purpose, email, code),
      ip_hash: ipH,
      expires_at: new Date(now + CODE_TTL_MIN * 60_000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !row) {
    console.error("email_codes insert failed", error);
    return "Сервер не смог отправить код. Попробуйте ещё раз через минуту.";
  }

  try {
    await sendMail({ to: email, ...letter(purpose, code) });
  } catch (err) {
    console.error("sending the code failed", err);
    await db.from("email_codes").delete().eq("id", row.id);
    return "Не получилось отправить письмо. Проверьте адрес или попробуйте позже.";
  }

  // Old codes are not needed after a few days.
  if (Math.random() < 0.1) {
    await db.from("email_codes").delete().lt("created_at", new Date(now - 3 * 24 * 3600_000).toISOString());
  }
  return null;
}

export type VerifyResult =
  | { ok: true; ticket?: string }
  | { ok: false; error: string };

/**
 * Checks the latest code for this email. For sign-up a right code gives a one-time ticket
 * that the database accepts when the account is created; for a reset the code is used up.
 */
export async function verifyCode(purpose: CodePurpose, emailRaw: string, code: string): Promise<VerifyResult> {
  const email = normalizeEmail(emailRaw);
  const db = createAdminClient();
  const { data: row, error } = await db
    .from("email_codes")
    .select("id, code_hash, attempts, expires_at, verified_at, used_at")
    .eq("email", email)
    .eq("purpose", purpose)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("email_codes read failed", error);
    return { ok: false, error: "Сервер не смог проверить код. Попробуйте ещё раз через минуту." };
  }
  if (!row || row.used_at || row.verified_at || Date.parse(row.expires_at as string) < Date.now()) {
    return { ok: false, error: "Код устарел. Нажмите «Отправить код ещё раз»." };
  }
  if ((row.attempts as number) >= MAX_CODE_ATTEMPTS) {
    return { ok: false, error: "Слишком много неверных попыток. Запросите новый код." };
  }
  if (!sameHash(row.code_hash as string, codeHash(secret(), purpose, email, code))) {
    const attempts = (row.attempts as number) + 1;
    await db.from("email_codes").update({ attempts }).eq("id", row.id);
    const left = MAX_CODE_ATTEMPTS - attempts;
    return { ok: false, error: left > 0 ? `Неверный код. Осталось попыток: ${left}.` : "Неверный код. Запросите новый." };
  }

  const now = new Date().toISOString();
  if (purpose === "signup") {
    const ticket = randomBytes(24).toString("base64url");
    const { error: upd } = await db.from("email_codes").update({ verified_at: now, ticket_hash: ticketHash(ticket) }).eq("id", row.id).is("verified_at", null);
    if (upd) return { ok: false, error: "Сервер не смог проверить код. Попробуйте ещё раз." };
    return { ok: true, ticket };
  }
  const { error: upd } = await db.from("email_codes").update({ verified_at: now, used_at: now }).eq("id", row.id).is("used_at", null);
  if (upd) return { ok: false, error: "Сервер не смог проверить код. Попробуйте ещё раз." };
  return { ok: true };
}
