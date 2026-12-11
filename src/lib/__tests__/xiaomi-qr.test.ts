import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { isXiaomiLongPoll, pollQrLogin } = await import("@/lib/sources/xiaomi/client");

describe("Xiaomi QR long poll guard", () => {
  it("accepts Xiaomi's long-polling hosts and paths", () => {
    expect(isXiaomiLongPoll("https://lp.account.xiaomi.com/lp/s?d=c3&a=abc&t=1")).toBe(true);
    expect(isXiaomiLongPoll("https://account.xiaomi.com/longPolling/lp?ticket=1")).toBe(true);
    expect(isXiaomiLongPoll("https://c3.account.xiaomi.com/longPolling/lp")).toBe(true);
  });

  it("refuses anything that is not https on a Xiaomi domain", () => {
    expect(isXiaomiLongPoll("http://lp.account.xiaomi.com/lp/s")).toBe(false);
    expect(isXiaomiLongPoll("https://xiaomi.com.evil.example/lp")).toBe(false);
    expect(isXiaomiLongPoll("https://evilxiaomi.com/lp")).toBe(false);
    expect(isXiaomiLongPoll("https://user@account.xiaomi.com/lp")).toBe(false);
    expect(isXiaomiLongPoll("https://account.xiaomi.com:8443/lp")).toBe(false);
    expect(isXiaomiLongPoll("not a url")).toBe(false);
  });
});

describe("Xiaomi QR long poll answers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps waiting on a quick non-final answer instead of calling the code expired", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response('&&&START&&&{"code":70016,"desc":"not scanned"}', { status: 200 })));
    const p = pollQrLogin("https://lp.account.xiaomi.com/lp/s?d=c3");
    await vi.advanceTimersByTimeAsync(3100);
    await expect(p).resolves.toEqual({ status: "pending" });
    vi.useRealTimers();
  });

  it("treats an HTTP error from the long poll as not yet scanned", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 408 })));
    const p = pollQrLogin("https://lp.account.xiaomi.com/lp/s?d=c3");
    await vi.advanceTimersByTimeAsync(3100);
    await expect(p).resolves.toEqual({ status: "pending" });
    vi.useRealTimers();
  });

  it("refuses a non-Xiaomi long-poll link loudly", async () => {
    await expect(pollQrLogin("https://example.com/lp")).rejects.toThrow(/неожиданную ссылку/);
  });

  it("logs in once Xiaomi answers with tokens", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("https://lp.")) {
        return new Response(
          '&&&START&&&{"code":0,"passToken":"pt","ssecurity":"c3M=","userId":123,"cUserId":"cu","location":"https://sts.api.io.mi.com/sts?x=1"}',
          { status: 200 },
        );
      }
      return new Response("ok", { status: 200, headers: { "set-cookie": "serviceToken=st; Path=/" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await pollQrLogin("https://lp.account.xiaomi.com/lp/s?d=c3");
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.session.token).toEqual({ userId: "123", passToken: "pt", cUserId: "cu" });
      expect(res.session.cookies).toContain("serviceToken=st");
    }
  });
});
