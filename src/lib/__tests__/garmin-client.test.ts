import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GarminApiError, GarminAuthError, GarminClient, type GarminToken } from "../sources/garmin/client";
import { fetchGarminRange } from "../sources/garmin/adapter";
import { garminProblemIsTemporary, garminProblemText } from "../sources/garmin/problems";

const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

/** A JWT-looking token with an exp claim, as Garmin returns it. */
function jwt(expSeconds: number): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64({ exp: expSeconds })}.sig`;
}

type Reply = { status: number; body?: string } | Error;

/** A fake Garmin: answers per path from queues; the last answer repeats. */
function fakeGarmin(routes: Record<string, Reply[]>, fallback: Reply = { status: 200, body: "[]" }) {
  const log: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const key = url.pathname === TOKEN_PATH ? "token" : url.pathname;
    log.push(key);
    const queue = routes[key] ?? Object.entries(routes).find(([k]) => key.startsWith(k))?.[1];
    const reply = queue ? (queue.length > 1 ? queue.shift()! : queue[0]) : fallback;
    if (reply instanceof Error) throw reply;
    return new Response(reply.body ?? "", { status: reply.status });
  }) as typeof fetch;
  return { fetchFn, log };
}

const noSleep = async () => {};
const future = () => Math.floor(Date.now() / 1000) + 20 * 3600;

describe("Garmin client: token", () => {
  it("reuses a saved token and does not ask Garmin for a new one", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 500 }] });
    const saved: GarminToken = { value: jwt(future()), expiresAt: future() * 1000 };
    const client = new GarminClient("key-123", { fetch: fetchFn, token: saved, sleep: noSleep });
    await client.get("/hrv-service/hrv/daily/2026-12-10/2026-12-11");
    expect(log).toEqual(["/hrv-service/hrv/daily/2026-12-10/2026-12-11"]);
    expect(client.tokenSource).toBe("cached");
  });

  it("exchanges the key when the saved token is about to expire, and hands the new one over", async () => {
    const fresh = jwt(future());
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 200, body: fresh }] });
    const onToken = vi.fn();
    const client = new GarminClient("key-123", {
      fetch: fetchFn,
      token: { value: "old", expiresAt: Date.now() + 2 * 60_000 },
      onToken,
      sleep: noSleep,
    });
    await client.get("/sleep-service/sleep/dailySleepSummariesByDate");
    expect(log[0]).toBe("token");
    expect(onToken).toHaveBeenCalledWith(expect.objectContaining({ value: fresh }));
    expect(client.tokenSource).toBe("new");
  });

  it("retries the token a limited number of times with pauses, then stops for the whole sync", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 504 }] });
    const sleep = vi.fn(noSleep);
    const client = new GarminClient("key-123", { fetch: fetchFn, sleep });
    await expect(client.ensureToken()).rejects.toMatchObject({ status: 504, phase: "token" });
    expect(log.filter((l) => l === "token")).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    // A later request in the same sync does not ask again.
    await expect(client.get("/hrv-service/hrv/daily/a/b")).rejects.toBeInstanceOf(GarminApiError);
    expect(log.filter((l) => l === "token")).toHaveLength(3);
    expect(client.failures.every((f) => f.phase === "token")).toBe(true);
  });

  it("gets the token on the second try after a Garmin timeout", async () => {
    const { fetchFn } = fakeGarmin({ token: [{ status: 504 }, { status: 200, body: jwt(future()) }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, sleep: noSleep });
    await client.ensureToken();
    expect(client.tokenSource).toBe("new");
    expect(client.failures).toHaveLength(1);
  });

  it("a rejected key is an auth error and clears the saved token", async () => {
    const { fetchFn } = fakeGarmin({ token: [{ status: 401 }] });
    const onToken = vi.fn();
    const client = new GarminClient("key-123", { fetch: fetchFn, onToken, sleep: noSleep });
    await expect(client.ensureToken()).rejects.toBeInstanceOf(GarminAuthError);
    expect(onToken).toHaveBeenCalledWith(null);
  });

  it("does not retry the token after 429 (Garmin asked to slow down)", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 429 }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, sleep: noSleep });
    await expect(client.ensureToken()).rejects.toMatchObject({ status: 429 });
    expect(log).toEqual(["token"]);
  });
});

describe("Garmin client: data requests", () => {
  const saved = () => ({ value: jwt(future()), expiresAt: future() * 1000 });

  it("repeats a request that got 504 and returns the data", async () => {
    const { fetchFn, log } = fakeGarmin({ "/sleep": [{ status: 504 }, { status: 200, body: '[{"x":1}]' }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, token: saved(), sleep: noSleep });
    await expect(client.get("/sleep")).resolves.toEqual([{ x: 1 }]);
    expect(log).toEqual(["/sleep", "/sleep"]);
  });

  it("does not repeat a 400 (bad range is answered the same every time)", async () => {
    const { fetchFn, log } = fakeGarmin({ "/summary": [{ status: 400 }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, token: saved(), sleep: noSleep });
    await expect(client.get("/summary")).rejects.toMatchObject({ status: 400 });
    expect(log).toHaveLength(1);
  });

  it("gets one fresh token on 401 per sync, not one per request", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 200, body: jwt(future()) }], "/a": [{ status: 401 }, { status: 200, body: "{}" }], "/b": [{ status: 401 }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, token: saved(), sleep: noSleep });
    await expect(client.get("/a")).resolves.toEqual({});
    await expect(client.get("/b")).rejects.toBeInstanceOf(GarminAuthError);
    expect(log.filter((l) => l === "token")).toHaveLength(1);
  });

  it("after three failed sections in a row treats Garmin as down and skips the rest at once", async () => {
    const { fetchFn, log } = fakeGarmin({}, { status: 503 });
    const client = new GarminClient("key-123", { fetch: fetchFn, token: saved(), sleep: noSleep });
    for (const p of ["/1", "/2", "/3"]) await expect(client.get(p)).rejects.toMatchObject({ status: 503 });
    const before = log.length;
    await expect(client.get("/4")).rejects.toMatchObject({ status: 503 });
    expect(log.length).toBe(before);
    expect(before).toBe(9); // 3 sections x 3 attempts
  });

  it("stops retrying when the time budget is spent", async () => {
    let now = 0;
    const { fetchFn, log } = fakeGarmin({}, { status: 504 });
    const client = new GarminClient("key-123", {
      fetch: fetchFn,
      token: { value: jwt(future()), expiresAt: Number.MAX_SAFE_INTEGER },
      budgetMs: 12_000,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    });
    now = 1_000;
    await expect(client.get("/x")).rejects.toMatchObject({ status: 504 });
    expect(log).toHaveLength(1); // no time left for a pause and another try
  });
});

describe("Garmin adapter", () => {
  it("reports one problem when there is no token, and makes no data requests", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 504 }] });
    const client = new GarminClient("key-123", { fetch: fetchFn, sleep: noSleep });
    const batch = await fetchGarminRange(client, "2026-12-10", "2026-12-11");
    expect(batch.warnings).toEqual(["token: HTTP 504"]);
    expect(log.every((l) => l === "token")).toBe(true);
    expect(batch.calls).toBe(3);
  });
});

describe("Garmin problem text", () => {
  it("explains an outage instead of showing HTTP codes", () => {
    const all = "summary: HTTP 504; sleep: HTTP 504; hrv: HTTP 504; body_battery: HTTP 500; activities: HTTP 504; weight: HTTP 504";
    expect(garminProblemText(all)).toMatch(/^Сервер Garmin не ответил/);
    expect(garminProblemText("token: HTTP 500")).toMatch(/сбой на стороне Garmin/);
    expect(garminProblemText(all)).not.toMatch(/HTTP/);
  });

  it("names the sections that did not come", () => {
    const text = garminProblemText("summary: HTTP 504; sleep: HTTP 504")!;
    expect(text).toContain("итоги дня (шаги, калории) и сон");
    expect(text).toContain("Остальное загрузилось");
    expect(text).toContain("сам");
  });

  it("leaves human messages alone", () => {
    const msg = "Garmin не принял ключ: возможно, срок действия истёк. Создайте новый ключ и вставьте его в настройках.";
    expect(garminProblemText(msg)).toBe(msg);
    expect(garminProblemText(null)).toBeNull();
  });

  it("a bad request is not called Garmin's outage", () => {
    expect(garminProblemText("weight: HTTP 400")).toBe("Не загрузилось: вес (код 400). Остальное на месте.");
    expect(garminProblemIsTemporary(["weight: HTTP 400"])).toBe(false);
  });

  it("server-side failures ask for an automatic retry", () => {
    expect(garminProblemIsTemporary(["token: HTTP 504"])).toBe(true);
    expect(garminProblemIsTemporary(["sleep: HTTP 0"])).toBe(true);
    expect(garminProblemIsTemporary(["hrv: HTTP 429"])).toBe(true);
    expect(garminProblemIsTemporary([])).toBe(false);
  });
});
