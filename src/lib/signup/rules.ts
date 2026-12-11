import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";

import {
  APP_CODES_PER_DAY,
  MAX_FORM_AGE_H,
  MIN_FORM_SECONDS,
  PER_EMAIL_PER_HOUR,
  PER_IP_PER_HOUR,
  RESEND_AFTER_S,
} from "./limits";

export * from "./limits";

export type CodePurpose = "signup" | "reset";

export function normalizeEmail(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

/** A fresh 6-digit code (leading zeros kept). */
export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** The code as typed: spaces and dashes dropped; null unless exactly 6 digits. */
export function cleanCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const digits = v.replace(/[\s\-–—]/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

function hmac(secret: string, text: string): string {
  return createHmac("sha256", `email-codes:${secret}`).update(text).digest("hex");
}

export function codeHash(secret: string, purpose: CodePurpose, email: string, code: string): string {
  return hmac(secret, `${purpose}:${normalizeEmail(email)}:${code}`);
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The visitor's address, stored only as a keyed hash (for limits, not for tracking). */
export function ipHash(secret: string, ip: string | null | undefined): string | null {
  return ip ? hmac(secret, `ip:${ip}`).slice(0, 32) : null;
}

/** sha256 hex of the one-time sign-up ticket; the database checks it the same way (handle_new_user). */
export function ticketHash(ticket: string): string {
  return createHash("sha256").update(ticket, "utf8").digest("hex");
}

export type SendCheck =
  | { ok: true }
  | { ok: false; reason: "wait"; waitS: number }
  | { ok: false; reason: "email_hour" | "ip_hour" | "app_day" };

/**
 * Whether another code may be sent now. `emailTimes` are the send times (ms) for this email
 * in the last hour; the counts cover the visitor's address (1 hour) and the whole app (24 hours).
 */
export function checkSend(input: { emailTimes: number[]; ipCount: number; appCount: number; now: number }): SendCheck {
  const { emailTimes, ipCount, appCount, now } = input;
  if (appCount >= APP_CODES_PER_DAY) return { ok: false, reason: "app_day" };
  const last = emailTimes.length ? Math.max(...emailTimes) : null;
  if (last != null && now - last < RESEND_AFTER_S * 1000) {
    return { ok: false, reason: "wait", waitS: Math.ceil((RESEND_AFTER_S * 1000 - (now - last)) / 1000) };
  }
  if (emailTimes.filter((t) => now - t < 3600_000).length >= PER_EMAIL_PER_HOUR) return { ok: false, reason: "email_hour" };
  if (ipCount >= PER_IP_PER_HOUR) return { ok: false, reason: "ip_hour" };
  return { ok: true };
}

export function sendCheckMessage(c: SendCheck): string | null {
  if (c.ok) return null;
  switch (c.reason) {
    case "wait":
      return `Код уже отправлен. Новый можно запросить через ${c.waitS} с.`;
    case "email_hour":
      return "Для этого email отправлено много кодов. Попробуйте через час.";
    case "ip_hour":
      return "Слишком много попыток с этого устройства. Попробуйте через час.";
    case "app_day":
      return "Сегодня отправлено слишком много писем. Попробуйте завтра.";
  }
}

/** A signed time stamp put into the form when the page is shown. */
export function signFormToken(secret: string, nowMs: number): string {
  const t = String(Math.floor(nowMs));
  return `${t}.${hmac(secret, `form:${t}`).slice(0, 24)}`;
}

export type FormTokenCheck = "ok" | "fast" | "stale" | "bad";

export function checkFormToken(secret: string, token: unknown, nowMs: number): FormTokenCheck {
  if (typeof token !== "string") return "bad";
  const [t, sig] = token.split(".");
  if (!t || !sig || !/^\d{10,16}$/.test(t)) return "bad";
  if (!sameHash(sig, hmac(secret, `form:${t}`).slice(0, 24))) return "bad";
  const age = nowMs - Number(t);
  if (age < MIN_FORM_SECONDS * 1000) return "fast";
  if (age > MAX_FORM_AGE_H * 3600_000) return "stale";
  return "ok";
}

export function formTokenMessage(c: FormTokenCheck): string | null {
  if (c === "ok") return null;
  if (c === "fast") return "Слишком быстро. Подождите пару секунд и нажмите ещё раз.";
  return "Страница устарела. Обновите её и попробуйте снова.";
}
