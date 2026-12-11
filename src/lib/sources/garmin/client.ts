import "server-only";

/**
 * Minimal client for the official Garmin Connect Personal API.
 * Docs: https://developer.garmin.com/gc-developer-program/personal/personal-api
 *
 * The personal API key is exchanged for a 24-hour JWT access token (no refresh token);
 * data calls use that token as a Bearer token. Only GET (pull) is available.
 *
 * Why the token is cached between syncs (2026-12): Garmin's token endpoint is the fragile part.
 * Since early December 2026 it often answers 500/504 to requests from cloud servers (AWS, our
 * Vercel region included), while data calls with a valid token keep working. So the token is
 * saved (Vault, see run.ts) and reused for its whole day; it is exchanged again only when it is
 * missing, about to expire or rejected. Within one sync a failed exchange is not repeated for every
 * section, and Garmin is never hammered: a few spaced retries, then the sync stops and the
 * hourly dispatcher tries again later.
 */

export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
/** Garmin's gateway itself gives up after ~8 s (HTTP 504); a longer wait only burns time. */
const TIMEOUT_MS = 25_000;
const USER_AGENT = "health-activities/1.0 (personal use)";
/** Pauses before the 2nd and 3rd token attempt. Spaced out: Garmin limits token requests. */
const TOKEN_RETRY_DELAYS = [2_000, 6_000];
/** Pauses before repeating a data request that failed on Garmin's side. */
const DATA_RETRY_DELAYS = [1_500, 4_000];
/** After this many data requests in a row failed (even after retries), Garmin is treated as down. */
const DOWN_AFTER_FAILURES = 3;
/** Garmin's own share of one sync; the rest of the 300 s function is for scores and advice. */
const DEFAULT_BUDGET_MS = 150_000;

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
    /** "token" = getting the access token failed, so nothing could be loaded. */
    readonly phase: "token" | "data" = "data",
  ) {
    super(`Garmin ${status || "no answer"} for ${path}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    this.name = "GarminApiError";
  }
}

/** A failure on Garmin's side (or the network) that may pass by itself: worth a later retry. */
export function isGarminServerProblem(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/** Retried at once (with a pause); 429 is not: Garmin asked us to slow down. */
function retryable(status: number): boolean {
  return status === 0 || status === 408 || status >= 500;
}

export interface GarminToken {
  value: string;
  /** Epoch ms. */
  expiresAt: number;
}

/** One failed request, kept in sync_runs.stats for diagnosis. */
export interface GarminFailure {
  path: string;
  phase: "token" | "data";
  status: number;
  ms: number;
  attempt: number;
}

type Fetch = typeof fetch;

export interface GarminClientOptions {
  fetch?: Fetch;
  /** A token saved by an earlier sync; reused while it has more than 10 minutes left. */
  token?: GarminToken | null;
  /** Called with every new token (to save it), and with null when Garmin rejects the key. */
  onToken?: (token: GarminToken | null) => unknown;
  /** Total time this client may spend talking to Garmin. */
  budgetMs?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class GarminClient {
  #apiKey: string;
  #fetch: Fetch;
  #token: GarminToken | null = null;
  #onToken?: (token: GarminToken | null) => unknown;
  #sleep: (ms: number) => Promise<void>;
  #now: () => number;
  #deadline: number;
  /** Set when the token could not be obtained: later calls in this sync fail at once. */
  #tokenFailure: GarminApiError | null = null;
  /** Set when Garmin looks down: the remaining sections are skipped instead of waited on. */
  #down: GarminApiError | null = null;
  #failuresInRow = 0;
  /** A 401 on a data call gets one fresh token per sync, not one per request. */
  #renewedAfter401 = false;
  calls = 0;
  /** "cached" = reused a saved token, "new" = exchanged the key, null = no token yet. */
  tokenSource: "cached" | "new" | null = null;
  failures: GarminFailure[] = [];

  constructor(apiKey: string, options: GarminClientOptions = {}) {
    this.#apiKey = apiKey.trim();
    this.#fetch = options.fetch ?? fetch;
    this.#onToken = options.onToken;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#now = options.now ?? Date.now;
    this.#deadline = this.#now() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
    if (!this.#apiKey) throw new GarminAuthError("Ключ Garmin пустой.");
    if (options.token && options.token.value && options.token.expiresAt - this.#now() > 10 * 60_000) this.#token = options.token;
  }

  /** The current access token (after verify() or a request), e.g. to save it. */
  get token(): GarminToken | null {
    return this.#token;
  }

  /** Whether there is time left for a pause of `ms` and one more request. */
  #hasTime(ms: number): boolean {
    return this.#now() + ms + 10_000 < this.#deadline;
  }

  #note(path: string, phase: "token" | "data", status: number, started: number, attempt: number) {
    if (this.failures.length < 30) this.failures.push({ path, phase, status, ms: Math.round(this.#now() - started), attempt });
  }

  async #exchangeOnce(attempt: number): Promise<string> {
    const started = this.#now();
    let res: Response;
    try {
      res = await this.#fetch(`${GARMIN_BASE_URL}${TOKEN_PATH}`, {
        method: "POST",
        headers: { Accept: "*/*", Authorization: `ApiKey ${this.#apiKey}`, "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (err) {
      this.calls++;
      this.#note(TOKEN_PATH, "token", 0, started, attempt);
      throw new GarminApiError(0, TOKEN_PATH, err instanceof Error ? err.message : String(err), undefined, "token");
    }
    this.calls++;
    const text = (await res.text().catch(() => "")).trim();
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new GarminAuthError();
    if (!res.ok) {
      this.#note(TOKEN_PATH, "token", res.status, started, attempt);
      const retry = Number(res.headers.get("retry-after"));
      throw new GarminApiError(res.status, TOKEN_PATH, text, Number.isFinite(retry) && retry > 0 ? retry : undefined, "token");
    }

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
    if (!token) throw new GarminApiError(res.status, TOKEN_PATH, "empty token", undefined, "token");
    return token;
  }

  async #exchangeToken(): Promise<string> {
    if (this.#tokenFailure) throw this.#tokenFailure;
    let last: GarminApiError | null = null;
    for (let attempt = 1; attempt <= TOKEN_RETRY_DELAYS.length + 1; attempt++) {
      try {
        const value = await this.#exchangeOnce(attempt);
        this.#token = { value, expiresAt: jwtExpiry(value) ?? this.#now() + 23 * 3600_000 };
        this.tokenSource = "new";
        await Promise.resolve(this.#onToken?.(this.#token)).catch(() => undefined);
        return value;
      } catch (err) {
        if (err instanceof GarminAuthError) {
          this.#token = null;
          await Promise.resolve(this.#onToken?.(null)).catch(() => undefined);
          throw err;
        }
        if (!(err instanceof GarminApiError)) throw err;
        last = err;
        const delay = TOKEN_RETRY_DELAYS[attempt - 1];
        if (delay == null || !retryable(err.status) || !this.#hasTime(delay)) break;
        await this.#sleep(delay);
      }
    }
    this.#tokenFailure = last;
    throw last!;
  }

  async #accessToken(force = false): Promise<string> {
    if (!force && this.#token && this.#token.expiresAt - this.#now() > 5 * 60_000) {
      this.tokenSource ??= "cached";
      return this.#token.value;
    }
    return this.#exchangeToken();
  }

  /** Validates the key by obtaining an access token (kept in `token`). */
  async verify(): Promise<void> {
    await this.#accessToken(true);
  }

  /**
   * Makes sure there is a usable token before any data request. Throws GarminApiError (phase
   * "token") when Garmin would not give one, GarminAuthError when the key is rejected.
   */
  async ensureToken(): Promise<void> {
    await this.#accessToken(false);
  }

  async get<T = unknown>(path: string, params?: Record<string, string | number | undefined>): Promise<T | null> {
    if (this.#down) throw new GarminApiError(this.#down.status, path, "skipped: Garmin is not answering");
    const url = new URL(`${GARMIN_BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const send = async (force: boolean) => {
      const token = await this.#accessToken(force);
      this.calls++;
      return this.#fetch(url, {
        headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    };

    let failure: GarminApiError | null = null;
    for (let attempt = 1; attempt <= DATA_RETRY_DELAYS.length + 1; attempt++) {
      const started = this.#now();
      let res: Response;
      try {
        res = await send(false);
        if (res.status === 401 && !this.#renewedAfter401) {
          // The saved token was revoked or the key replaced: get a fresh one, once per sync.
          this.#renewedAfter401 = true;
          this.#token = null;
          res = await send(true);
        }
      } catch (err) {
        if (err instanceof GarminAuthError || (err instanceof GarminApiError && err.phase === "token")) throw err;
        this.#note(path, "data", 0, started, attempt);
        failure = new GarminApiError(0, path, err instanceof Error ? err.message : String(err));
        const delay = DATA_RETRY_DELAYS[attempt - 1];
        if (delay == null || !this.#hasTime(delay)) break;
        await this.#sleep(delay);
        continue;
      }

      if (res.status === 401 || res.status === 403) throw new GarminAuthError();
      if (res.status === 204 || res.status === 404) return this.#ok(null);
      if (!res.ok) {
        this.#note(path, "data", res.status, started, attempt);
        const retry = Number(res.headers.get("retry-after"));
        failure = new GarminApiError(res.status, path, await res.text().catch(() => ""), Number.isFinite(retry) && retry > 0 ? retry : undefined);
        // A bad request (e.g. a range Garmin does not accept) is answered at once and the same next time.
        if (!retryable(res.status)) {
          if (res.status === 429) this.#down = failure;
          throw failure;
        }
        const delay = DATA_RETRY_DELAYS[attempt - 1];
        if (delay == null || !this.#hasTime(delay)) break;
        await this.#sleep(delay);
        continue;
      }
      const text = await res.text();
      if (!text.trim()) return this.#ok(null);
      try {
        return this.#ok(JSON.parse(text) as T);
      } catch {
        throw new GarminApiError(res.status, path, "response is not JSON");
      }
    }
    this.#failuresInRow++;
    if (this.#failuresInRow >= DOWN_AFTER_FAILURES || !this.#hasTime(0)) this.#down = failure;
    throw failure!;
  }

  #ok<T>(value: T): T {
    this.#failuresInRow = 0;
    return value;
  }
}

export function jwtExpiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}
