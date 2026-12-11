import "server-only";
/**
 * Xiaomi account + Xiaomi Home cloud client (unofficial: Xiaomi has no public API).
 *
 * Login is by QR code: the person scans it in the Xiaomi Home app, we never see the password.
 * What we keep (in Vault) is the account's userId + passToken; every sync trades them for a
 * fresh serviceToken + ssecurity. Scale history comes from the endpoint the Xiaomi Home scale
 * page uses. Flow and endpoints follow SmartScaleConnect (MIT, AlexxIT) and the QR login of
 * the Xiaomi account web page; see memory/xiaomi-scale notes.
 */
import { decryptBody, encryptForm, parseLoginJson } from "./crypto";

const ACCOUNT = "https://account.xiaomi.com";
const SID = "xiaomiio";
const UA = "Android-7.1.1-1.0.0-ONEPLUS A3010-136-ABCDEF APP/xiaomi.smarthome APPV/62830";

/** Xiaomi Home servers. Malaysia, Singapore and most of Asia use "sg". */
export const REGIONS = ["sg", "de", "us", "i2", "ru", "cn"] as const;
export type XiaomiRegion = (typeof REGIONS)[number];

export class XiaomiAuthError extends Error {}

export interface XiaomiToken {
  userId: string;
  passToken: string;
  cUserId?: string | null;
}

export interface XiaomiSession {
  token: XiaomiToken;
  ssecurity: string;
  cookies: string;
}

const deviceId = () => Array.from({ length: 16 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");

async function getText(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; text: string; res: Response }> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    cache: "no-store",
  });
  return { status: res.status, text: await res.text(), res };
}

/** Follows redirects by hand so cookies set on every hop are kept ("name=value; …"). */
async function collectCookies(url: string): Promise<string> {
  const jar = new Map<string, string>();
  let next: string | null = url;
  for (let hop = 0; next && hop < 6; hop++) {
    const res: Response = await fetch(next, { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(20_000), cache: "no-store" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair.indexOf("=");
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    next = loc ? new URL(loc, next).toString() : null;
    await res.body?.cancel().catch(() => undefined);
  }
  if (!jar.get("serviceToken")) throw new XiaomiAuthError("Xiaomi не выдал доступ (нет serviceToken).");
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

// ---------------------------------------------------------------------------
// QR login
// ---------------------------------------------------------------------------

export interface QrStart {
  /** What the QR code encodes; scanning it in Xiaomi Home confirms the login. */
  loginUrl: string;
  /** Long-polling URL that answers once the code was scanned and confirmed. */
  lp: string;
  /** Xiaomi's own picture of the code, when it sends one. */
  qrImage: string | null;
  /** Seconds the code stays valid. */
  timeoutS: number;
}

export async function startQrLogin(): Promise<QrStart> {
  // The account page tells which parameters the QR login needs (sid, callback, qs, _sign…).
  const params = new URLSearchParams();
  try {
    const { text } = await getText(`${ACCOUNT}/pass/serviceLogin?_json=true&sid=${SID}&_locale=en_US`, {
      headers: { Cookie: `deviceId=${deviceId()}; sdkVersion=accountsdk-18.8.15` },
    });
    const json = parseLoginJson(text);
    const location = typeof json?.location === "string" ? json.location : null;
    if (location) new URL(location).searchParams.forEach((v, k) => params.set(k, v));
  } catch {
    // fall back to the known parameters below
  }
  if (!params.get("sid")) params.set("sid", SID);
  if (!params.get("callback")) params.set("callback", "https://sts.api.io.mi.com/sts");
  if (!params.get("qs")) params.set("qs", `?sid=${SID}&_json=true`);
  if (!params.has("serviceParam")) params.set("serviceParam", "");
  params.set("_locale", "en_US");
  params.set("theme", "");
  params.set("bizDeviceType", "");
  params.set("_hasLogo", "false");
  params.set("_qrsize", "240");
  params.set("_dc", String(Date.now()));

  const { status, text } = await getText(`${ACCOUNT}/longPolling/loginUrl?${params.toString()}`);
  const json = parseLoginJson(text);
  const loginUrl = typeof json?.loginUrl === "string" ? json.loginUrl : null;
  const lp = typeof json?.lp === "string" ? json.lp : null;
  if (!loginUrl || !lp) throw new Error(`Xiaomi не выдал QR-код (HTTP ${status}${json?.desc ? `, ${String(json.desc)}` : ""}).`);
  return {
    loginUrl,
    lp,
    qrImage: typeof json?.qr === "string" ? json.qr : null,
    timeoutS: Math.max(60, Math.min(600, Number(json?.timeout) || 300)),
  };
}

/**
 * Only Xiaomi's own addresses are ever fetched for the browser (the long-polling link comes back
 * from the page). Xiaomi serves it from hosts like lp.account.xiaomi.com with paths like /lp/s,
 * so the path is not checked, only https and a Xiaomi domain.
 */
export function isXiaomiLongPoll(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const xiaomi = ["xiaomi.com", "mi.com"].some((d) => host === d || host.endsWith(`.${d}`));
    return u.protocol === "https:" && xiaomi && !u.username && !u.password && (u.port === "" || u.port === "443");
  } catch {
    return false;
  }
}

export type QrPoll =
  | { status: "pending" }
  | { status: "expired" }
  | { status: "ok"; session: XiaomiSession };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits up to `waitMs` for the scan. Call again while it answers "pending".
 * Xiaomi holds the request open until the code is scanned; any other answer (an empty reply,
 * a non-200 status, a JSON without tokens) means "not yet", as in the reference tools. The page
 * stops by itself when the code's time runs out.
 */
export async function pollQrLogin(lp: string, waitMs = 25_000): Promise<QrPoll> {
  if (!isXiaomiLongPoll(lp)) throw new Error("Xiaomi прислал неожиданную ссылку для входа. Нажмите «Показать новый код».");
  const started = Date.now();
  let status: number;
  let text: string;
  try {
    ({ status, text } = await getText(lp, { timeoutMs: waitMs }));
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return { status: "pending" };
    throw err;
  }
  const json = parseLoginJson(text);
  const passToken = typeof json?.passToken === "string" ? json.passToken : null;
  const ssecurity = typeof json?.ssecurity === "string" ? json.ssecurity : null;
  const userId = json?.userId != null ? String(json.userId) : null;
  const location = typeof json?.location === "string" ? json.location : null;
  if (passToken && ssecurity && userId && location) {
    const token: XiaomiToken = { userId, passToken, cUserId: json?.cUserId != null ? String(json.cUserId) : null };
    return { status: "ok", session: { token, ssecurity, cookies: await collectCookies(location) } };
  }
  // Not scanned yet. Log what came back (no tokens in it) so a changed Xiaomi answer is visible.
  console.warn("[xiaomi] QR long poll: not yet", { status, code: json?.code ?? null, desc: json?.desc ?? null, ms: Date.now() - started, body: text.slice(0, 160) });
  // A quick answer would make the page ask again at once: wait a little first.
  const spent = Date.now() - started;
  if (spent < 3000) await sleep(3000 - spent);
  return { status: "pending" };
}

// ---------------------------------------------------------------------------
// Re-login with the saved token
// ---------------------------------------------------------------------------

export async function loginWithToken(token: XiaomiToken): Promise<XiaomiSession> {
  const cookie = [`userId=${token.userId}`, `passToken=${token.passToken}`, token.cUserId ? `cUserId=${token.cUserId}` : null, `deviceId=${deviceId()}`]
    .filter(Boolean)
    .join("; ");
  const { text } = await getText(`${ACCOUNT}/pass/serviceLogin?_json=true&sid=${SID}`, { headers: { Cookie: cookie } });
  const json = parseLoginJson(text);
  const ssecurity = typeof json?.ssecurity === "string" ? json.ssecurity : null;
  const location = typeof json?.location === "string" ? json.location : null;
  if (!json || Number(json.code) !== 0 || !ssecurity || !location) {
    throw new XiaomiAuthError("Xiaomi просит войти заново.");
  }
  const fresh: XiaomiToken = {
    userId: json.userId != null ? String(json.userId) : token.userId,
    passToken: typeof json.passToken === "string" && json.passToken ? json.passToken : token.passToken,
    cUserId: typeof json.cUserId === "string" ? json.cUserId : (token.cUserId ?? null),
  };
  return { token: fresh, ssecurity, cookies: await collectCookies(location) };
}

// ---------------------------------------------------------------------------
// Xiaomi Home API
// ---------------------------------------------------------------------------

function apiBase(region: XiaomiRegion): string {
  return region === "cn" ? "https://api.io.mi.com/app" : `https://${region}.api.io.mi.com/app`;
}

/** The Xiaomi Home app also sends the token as yetAnotherServiceToken, plus locale cookies. */
function apiCookies(cookies: string): string {
  const parts = cookies.split("; ").filter(Boolean);
  const has = (name: string) => parts.some((p) => p.startsWith(`${name}=`));
  const token = parts.find((p) => p.startsWith("serviceToken="))?.slice("serviceToken=".length);
  if (token && !has("yetAnotherServiceToken")) parts.push(`yetAnotherServiceToken=${token}`);
  if (!has("locale")) parts.push("locale=en_US");
  if (!has("channel")) parts.push("channel=MI_APP_STORE");
  return parts.join("; ");
}

export async function apiCall(session: XiaomiSession, region: XiaomiRegion, path: string, data: unknown, headers: Record<string, string> = {}): Promise<unknown> {
  const { form, signed } = encryptForm(path, typeof data === "string" ? data : JSON.stringify(data), session.ssecurity);
  const res = await fetch(apiBase(region) + path, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "x-xiaomi-protocal-flag-cli": "PROTOCAL-HTTP2",
      "MIOT-ENCRYPT-ALGORITHM": "ENCRYPT-RC4",
      Cookie: apiCookies(session.cookies),
      ...headers,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const body = await res.text();
  if (res.status === 401 || res.status === 403) throw new XiaomiAuthError(`Xiaomi отказал в доступе (HTTP ${res.status}).`);
  if (!res.ok) throw new Error(`Xiaomi ${path}: HTTP ${res.status}`);
  let json: { code?: number; message?: string; result?: unknown } | null = null;
  try {
    json = JSON.parse(decryptBody(body, signed));
  } catch {
    try {
      json = JSON.parse(body); // some errors come unencrypted
    } catch {
      json = null;
    }
  }
  if (!json) throw new Error(`Xiaomi ${path}: непонятный ответ`);
  if (json.code !== 0) throw new Error(`Xiaomi ${path}: ${json.message ?? `code ${json.code}`}`);
  return json.result;
}

export interface XiaomiDevice {
  did: string;
  model: string;
  name: string;
}

export async function listDevices(session: XiaomiSession, region: XiaomiRegion): Promise<XiaomiDevice[]> {
  const result = (await apiCall(session, region, "/home/device_list", { getVirtualModel: true, getHuamiDevices: 1, get_split_device: false, support_smart_home: true })) as {
    list?: Array<{ did?: unknown; model?: unknown; name?: unknown }>;
  } | null;
  return (result?.list ?? [])
    .filter((d) => typeof d.model === "string")
    .map((d) => ({ did: String(d.did ?? ""), model: String(d.model), name: typeof d.name === "string" ? d.name : String(d.model) }));
}

export const isScaleModel = (model: string) => /scale/i.test(model);

/**
 * Scales on the account: the first server region that has any. Returns null when no region
 * lists a scale (the scale may sit in another account or app).
 */
export async function findScales(session: XiaomiSession, prefer?: string | null): Promise<{ region: XiaomiRegion; scales: XiaomiDevice[] } | null> {
  const order = [...(prefer && (REGIONS as readonly string[]).includes(prefer) ? [prefer as XiaomiRegion] : []), ...REGIONS.filter((r) => r !== prefer)];
  for (const region of order) {
    try {
      const scales = (await listDevices(session, region)).filter((d) => isScaleModel(d.model));
      if (scales.length) return { region, scales };
    } catch (err) {
      if (err instanceof XiaomiAuthError) throw err;
      // another region may answer
    }
  }
  return null;
}

/** One page (up to 20 weighings, newest first) older than `beforeMs`. */
export async function scalePage(session: XiaomiSession, region: XiaomiRegion, model: string, beforeMs: number): Promise<unknown[]> {
  const headers = { "MIOT-REQUEST-MODEL": model };
  const result =
    region === "cn"
      ? await apiCall(session, region, "/eco/scale/getData", { param: { endTime: 1, beginTime: beforeMs }, model, uid: Number(session.token.userId), did: 0 }, headers)
      : await apiCall(session, region, "/eco/common/scale/getUserDataByPage", { endTime: 1, beginTime: beforeMs, model, uid: session.token.userId, did: 0, accountId: 0 }, headers);
  return Array.isArray(result) ? result : [];
}

export const PAGE_SIZE = 20;
