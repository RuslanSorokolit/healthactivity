import "server-only";

/**
 * Minimal client for the official Garmin Connect Personal API.
 * Docs: https://developer.garmin.com/gc-developer-program/personal/personal-api
 *
 * The personal API key is exchanged for a 24-hour JWT access token (no refresh token);
 * data calls use that token as a Bearer token. Only GET (pull) is available.
 */

export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const TIMEOUT_MS = 30_000;
const USER_AGENT = "health-activities/1.0 (personal use)";

/** The key was rejected: expired, deleted or mistyped. The user must paste a new one. */
export class GarminAuthError extends Error {
  constructor(message = "Garmin отклонил ключ: он истёк, удалён или вставлен не полностью.") {
    super(message);
    this.name = "GarminAuthError";
  }
}

export class GarminApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    detail?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Garmin ${status} for ${path}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    this.name = "GarminApiError";
  }
}

type Fetch = typeof fetch;

export class GarminClient {
  #apiKey: string;
  #fetch: Fetch;
  #token: { value: string; expiresAt: number } | null = null;
  calls = 0;

  constructor(apiKey: string, options: { fetch?: Fetch } = {}) {
    this.#apiKey = apiKey.trim();
    this.#fetch = options.fetch ?? fetch;
    if (!this.#apiKey) throw new GarminAuthError("Ключ Garmin пустой.");
  }

  async #exchangeToken(): Promise<string> {
    let res: Response;
    try {
      res = await this.#fetch(`${GARMIN_BASE_URL}${TOKEN_PATH}`, {
        method: "POST",
        headers: { Accept: "*/*", Authorization: `ApiKey ${this.#apiKey}`, "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (err) {
      throw new GarminApiError(0, TOKEN_PATH, err instanceof Error ? err.message : String(err));
    }
    this.calls++;
    const text = (await res.text()).trim();
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new GarminAuthError();
    if (!res.ok) throw new GarminApiError(res.status, TOKEN_PATH, text);

    // The response is the raw JWT as plain text (some proxies wrap it in JSON).
    let token = text;
    if (token.startsWith("{")) {
      try {
        const json = JSON.parse(token) as Record<string, unknown>;
        token = String(json.access_token ?? json.accessToken ?? json.token ?? "");
      } catch {
        /* keep text */
      }
    }
    token = token.replace(/^"|"$/g, "");
    if (!token) throw new GarminApiError(res.status, TOKEN_PATH, "empty token");
    this.#token = { value: token, expiresAt: jwtExpiry(token) ?? Date.now() + 23 * 3600_000 };
    return token;
  }

  async #accessToken(force = false): Promise<string> {
    if (!force && this.#token && this.#token.expiresAt - Date.now() > 5 * 60_000) return this.#token.value;
    return this.#exchangeToken();
  }

  /** Validates the key by obtaining an access token. */
  async verify(): Promise<void> {
    await this.#accessToken(true);
  }

  async get<T = unknown>(path: string, params?: Record<string, string | number | undefined>): Promise<T | null> {
    const url = new URL(`${GARMIN_BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const send = async (force: boolean) => {
      const token = await this.#accessToken(force);
      this.calls++;
      try {
        return await this.#fetch(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          cache: "no-store",
        });
      } catch (err) {
        throw new GarminApiError(0, path, err instanceof Error ? err.message : String(err));
      }
    };

    let res = await send(false);
    if (res.status === 401) res = await send(true); // token revoked early: retry once with a fresh one
    if (res.status === 401 || res.status === 403) throw new GarminAuthError();
    if (res.status === 204 || res.status === 404) return null;
    if (!res.ok) {
      const retry = Number(res.headers.get("retry-after"));
      throw new GarminApiError(res.status, path, await res.text().catch(() => ""), Number.isFinite(retry) ? retry : undefined);
    }
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GarminApiError(res.status, path, "response is not JSON");
    }
  }
}

function jwtExpiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}
