import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GarminApiError, GarminAuthError, GarminClient, type GarminToken } from "../sources/garmin/client";
import { fetchGarminRange } from "../sources/garmin/adapter";
import { garminProblemIsTemporary, garminProblemText } from "../sources/garmin/problems";
import { garminTokenRelay, relaySignature, relaySignatureValid } from "../sources/garmin/relay";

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

/** A fake relay (lib/sources/garmin/relay.ts): Garmin's answer from another region, or a broken relay. */
function fakeRelay(replies: (({ garmin: number; body?: string } | { broken: number }) | Error)[]) {
  const calls = { count: 0 };
  const relay = async () => {
    calls.count++;
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    if (reply instanceof Error) throw reply;
    if ("broken" in reply) return new Response("<html>login</html>", { status: reply.broken });
    return new Response(reply.body ?? "", {
      status: reply.garmin >= 200 ? reply.garmin : 502,
      headers: { "x-garmin-status": String(reply.garmin) },
    });
  };
  return { relay, calls };
}

describe("Garmin client: token through the relay in another region", () => {
  it("takes the token from the relay and does not ask Garmin from here", async () => {
    const fresh = jwt(future());
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 500 }] });
    const { relay, calls } = fakeRelay([{ garmin: 200, body: fresh }]);
    const onToken = vi.fn();
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, onToken, sleep: noSleep });
    await client.get("/hrv-service/hrv/daily/a/b");
    expect(calls.count).toBe(1);
    expect(log).toEqual(["/hrv-service/hrv/daily/a/b"]);
    expect(onToken).toHaveBeenCalledWith(expect.objectContaining({ value: fresh }));
    expect(client.tokenSource).toBe("new");
    expect(client.tokenVia).toBe("relay");
  });

  it("when Garmin refuses the relay too, the next try goes direct", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 200, body: jwt(future()) }] });
    const { relay, calls } = fakeRelay([{ garmin: 500 }]);
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, sleep: noSleep });
    await client.ensureToken();
    expect(calls.count).toBe(1);
    expect(log).toEqual(["token"]);
    expect(client.tokenVia).toBe("direct");
    expect(client.failures).toEqual([expect.objectContaining({ phase: "token", status: 500, attempt: 1, via: "relay" })]);
  });

  it("alternates relay and direct, three tries in all, when both are refused", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 504 }] });
    const { relay, calls } = fakeRelay([{ garmin: 500 }]);
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, sleep: noSleep });
    await expect(client.ensureToken()).rejects.toMatchObject({ phase: "token" });
    expect(calls.count).toBe(2);
    expect(log.filter((l) => l === "token")).toHaveLength(1);
    expect(client.failures.map((f) => f.via)).toEqual(["relay", "direct", "relay"]);
  });

  it("a relay that does not work (login page, not deployed) is skipped and the same try goes direct", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 504 }, { status: 200, body: jwt(future()) }] });
    const { relay, calls } = fakeRelay([{ broken: 404 }]);
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, sleep: noSleep });
    await client.ensureToken();
    expect(calls.count).toBe(1); // not asked again on the third try
    expect(log).toEqual(["token", "token"]);
    expect(client.failures[0]).toMatchObject({ path: "relay", status: 404, via: "relay" });
    expect(client.tokenVia).toBe("direct");
  });

  it("a relay that cannot be reached is skipped too", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 200, body: jwt(future()) }] });
    const { relay } = fakeRelay([new Error("fetch failed")]);
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, sleep: noSleep });
    await client.ensureToken();
    expect(log).toEqual(["token"]);
    expect(client.failures[0]).toMatchObject({ path: "relay", status: 0 });
  });

  it("Garmin rejecting the key through the relay is an auth error, without asking again", async () => {
    const { fetchFn, log } = fakeGarmin({ token: [{ status: 200, body: jwt(future()) }] });
    const { relay } = fakeRelay([{ garmin: 401 }]);
    const onToken = vi.fn();
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, onToken, sleep: noSleep });
    await expect(client.ensureToken()).rejects.toBeInstanceOf(GarminAuthError);
    expect(log).toEqual([]);
    expect(onToken).toHaveBeenCalledWith(null);
  });

  it("no answer from Garmin at the relay counts as a server problem and is retried", async () => {
    const { fetchFn } = fakeGarmin({ token: [{ status: 200, body: jwt(future()) }] });
    const { relay } = fakeRelay([{ garmin: 0 }]);
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, sleep: noSleep });
    await client.ensureToken();
    expect(client.failures[0]).toMatchObject({ status: 0, via: "relay" });
    expect(client.tokenVia).toBe("direct");
  });

  it("a saved token is still reused without the relay", async () => {
    const { fetchFn } = fakeGarmin({});
    const { relay, calls } = fakeRelay([{ garmin: 200, body: jwt(future()) }]);
    const saved: GarminToken = { value: jwt(future()), expiresAt: future() * 1000 };
    const client = new GarminClient("key-123", { fetch: fetchFn, relay, token: saved, sleep: noSleep });
    await client.get("/hrv-service/hrv/daily/a/b");
    expect(calls.count).toBe(0);
    expect(client.tokenSource).toBe("cached");
    expect(client.tokenVia).toBeNull();
  });
});

describe("Garmin token relay: signed calls", () => {
  it("accepts its own signature and refuses a changed body, a wrong key or an old call", () => {
    const now = 1_797_552_000_000;
    const ts = String(now);
    const body = JSON.stringify({ userId: "0829c0f8-aaf0-4b48-8a58-b5e7ecf3a41a" });
    const sig = relaySignature("secret-1", ts, body);
    expect(relaySignatureValid("secret-1", ts, sig, body, now + 1_000)).toBe(true);
    expect(relaySignatureValid("secret-1", ts, sig, body.replace("0829", "1829"), now)).toBe(false);
    expect(relaySignatureValid("secret-2", ts, sig, body, now)).toBe(false);
    expect(relaySignatureValid("secret-1", ts, sig, body, now + 3 * 60_000)).toBe(false);
    expect(relaySignatureValid("secret-1", null, sig, body, now)).toBe(false);
    expect(relaySignatureValid("secret-1", ts, "zz", body, now)).toBe(false);
  });

  it("is only used in Vercel production", () => {
    const env = { ...process.env };
    try {
      process.env.SUPABASE_SECRET_KEY = "secret-1";
      process.env.VERCEL_PROJECT_PRODUCTION_URL = "health-activities.vercel.app";
      process.env.VERCEL_ENV = "preview";
      expect(garminTokenRelay({ userId: "u" })).toBeNull();
      process.env.VERCEL_ENV = "production";
      expect(garminTokenRelay({ userId: "u" })).toBeTypeOf("function");
      process.env.GARMIN_TOKEN_RELAY = "off";
      expect(garminTokenRelay({ userId: "u" })).toBeNull();
    } finally {
      process.env = env;
    }
  });

  it("signs the body it sends to the production address", async () => {
    const env = { ...process.env };
    try {
      process.env.SUPABASE_SECRET_KEY = "secret-1";
      process.env.VERCEL_PROJECT_PRODUCTION_URL = "health-activities.vercel.app";
      process.env.VERCEL_ENV = "production";
      delete process.env.GARMIN_TOKEN_RELAY;
      let seen: { url: string; init: RequestInit } | null = null;
      const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
        seen = { url: String(url), init: init! };
        return new Response("", { status: 200 });
      }) as typeof fetch;
      await garminTokenRelay({ userId: "u-1" }, fetchFn)!();
      const s = seen as unknown as { url: string; init: RequestInit };
      expect(s.url).toBe("https://health-activities.vercel.app/api/garmin/token");
      const h = s.init.headers as Record<string, string>;
      expect(relaySignatureValid("secret-1", h["x-relay-ts"], h["x-relay-sig"], String(s.init.body))).toBe(true);
      expect(JSON.parse(String(s.init.body))).toEqual({ userId: "u-1" });
    } finally {
      process.env = env;
    }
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
