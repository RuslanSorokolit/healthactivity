import { describe, expect, it } from "vitest";
import {
  APP_CODES_PER_DAY,
  PER_EMAIL_PER_HOUR,
  PER_IP_PER_HOUR,
  checkFormToken,
  checkSend,
  cleanCode,
  codeHash,
  ipHash,
  newCode,
  normalizeEmail,
  sameHash,
  signFormToken,
  ticketHash,
} from "../signup/rules";
import { appDailyLimit, personChoice, resolveLimit, resolveModel } from "../ai/models";
import { DEFAULT_APP_SETTINGS, aiDefaultsOf, parseAppSettings } from "../app-settings";
import { summarizeUsage, usd } from "../owner/usage";

const SECRET = "test-secret";

describe("email codes", () => {
  it("makes 6-digit codes and reads what people type", () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(cleanCode("123 456")).toBe("123456");
    expect(cleanCode(" 012-345 ")).toBe("012345");
    expect(cleanCode("12345")).toBeNull();
    expect(cleanCode("12a456")).toBeNull();
    expect(cleanCode(null)).toBeNull();
  });

  it("hashes a code per purpose and email", () => {
    const a = codeHash(SECRET, "signup", "Anna@Mail.com ", "123456");
    expect(a).toBe(codeHash(SECRET, "signup", "anna@mail.com", "123456"));
    expect(a).not.toBe(codeHash(SECRET, "reset", "anna@mail.com", "123456"));
    expect(a).not.toBe(codeHash(SECRET, "signup", "anna@mail.com", "123457"));
    expect(a).not.toBe(codeHash("other", "signup", "anna@mail.com", "123456"));
    expect(sameHash(a, a)).toBe(true);
    expect(sameHash(a, a.slice(1))).toBe(false);
  });

  it("hashes the ticket the way the database does (sha256 hex)", () => {
    // select encode(sha256(convert_to('abc', 'UTF8')), 'hex')
    expect(ticketHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("keeps only a keyed hash of the address", () => {
    expect(ipHash(SECRET, null)).toBeNull();
    const h = ipHash(SECRET, "1.2.3.4")!;
    expect(h).toHaveLength(32);
    expect(h).not.toContain("1.2.3.4");
  });

  it("normalizes emails", () => {
    expect(normalizeEmail("  A@B.Com ")).toBe("a@b.com");
    expect(normalizeEmail(5)).toBe("");
  });
});

describe("sending limits", () => {
  const now = 1_800_000_000_000;
  it("allows the first code", () => {
    expect(checkSend({ emailTimes: [], ipCount: 0, appCount: 0, now })).toEqual({ ok: true });
  });
  it("asks to wait a minute between codes to one email", () => {
    const r = checkSend({ emailTimes: [now - 20_000], ipCount: 1, appCount: 1, now });
    expect(r).toEqual({ ok: false, reason: "wait", waitS: 40 });
    expect(checkSend({ emailTimes: [now - 61_000], ipCount: 1, appCount: 1, now }).ok).toBe(true);
  });
  it("caps codes per email, per device and for the whole app", () => {
    const times = Array.from({ length: PER_EMAIL_PER_HOUR }, (_, i) => now - 120_000 - i * 60_000);
    expect(checkSend({ emailTimes: times, ipCount: 0, appCount: 0, now })).toEqual({ ok: false, reason: "email_hour" });
    expect(checkSend({ emailTimes: [], ipCount: PER_IP_PER_HOUR, appCount: 0, now })).toEqual({ ok: false, reason: "ip_hour" });
    expect(checkSend({ emailTimes: [], ipCount: 0, appCount: APP_CODES_PER_DAY, now })).toEqual({ ok: false, reason: "app_day" });
  });
});

describe("form time stamp (bot check)", () => {
  const now = 1_800_000_000_000;
  it("rejects instant, forged and old forms", () => {
    const t = signFormToken(SECRET, now);
    expect(checkFormToken(SECRET, t, now + 500)).toBe("fast");
    expect(checkFormToken(SECRET, t, now + 10_000)).toBe("ok");
    expect(checkFormToken(SECRET, t, now + 13 * 3600_000)).toBe("stale");
    expect(checkFormToken("other", t, now + 10_000)).toBe("bad");
    expect(checkFormToken(SECRET, `${now - 60_000}.${t.split(".")[1]}`, now)).toBe("bad");
    expect(checkFormToken(SECRET, undefined, now)).toBe("bad");
    expect(checkFormToken(SECRET, "garbage", now)).toBe("bad");
  });
});

describe("Claude model and limit per person", () => {
  const defaults = { model: "claude-sonnet-5-5" as const, limitUsd: 1 };
  it("lets the owner pick per task and keeps his own limit", () => {
    const owner = { isAdmin: true, model: "claude-haiku-5-5", limitUsd: 0.5 };
    expect(resolveModel({ models: { food: "claude-haiku-5-5" } }, "food", owner, defaults)).toBe("claude-haiku-5-5");
    expect(resolveModel({}, "daily", owner, defaults)).toBe("claude-opus-5-5");
    expect(resolveLimit({ daily_budget_usd: 20 }, owner, defaults)).toBe(20);
  });
  it("gives everyone else the owner's choice, ignoring their own settings", () => {
    const liza = { isAdmin: false, model: "claude-opus-5-5", limitUsd: "3.5" };
    expect(resolveModel({ models: { daily: "claude-haiku-5-5" } }, "daily", liza, defaults)).toBe("claude-opus-5-5");
    expect(resolveLimit({ daily_budget_usd: 0.2 }, liza, defaults)).toBe(3.5);
  });
  it("uses the default for new people when nothing is set", () => {
    const newcomer = { isAdmin: false, model: null, limitUsd: null };
    expect(resolveModel({ models: { daily: "claude-opus-5-5" } }, "daily", newcomer, defaults)).toBe("claude-sonnet-5-5");
    expect(resolveLimit({ daily_budget_usd: 3 }, newcomer, defaults)).toBe(1);
    expect(personChoice({ isAdmin: false, model: "nonsense" }, defaults)).toBe("claude-sonnet-5-5");
  });
  it("turns Claude off", () => {
    expect(resolveModel(null, "food", { isAdmin: false, model: "off" }, defaults)).toBeNull();
    expect(resolveModel(null, "food", { isAdmin: false, model: null }, { model: "off", limitUsd: 1 })).toBeNull();
  });
  it("uses the owner's app-wide limit before the Vercel setting", () => {
    expect(appDailyLimit(undefined)).toBe(20);
    expect(appDailyLimit("35")).toBe(35);
    expect(appDailyLimit("35", 12)).toBe(12);
    expect(appDailyLimit(undefined, 9000)).toBe(500);
  });
});

describe("app settings row", () => {
  it("falls back to defaults", () => {
    expect(parseAppSettings(null)).toEqual(DEFAULT_APP_SETTINGS);
    expect(DEFAULT_APP_SETTINGS.defaultModel).toBe("claude-sonnet-5-5");
  });
  it("reads numbers that arrive as strings", () => {
    const s = parseAppSettings({
      signup_open: false,
      signup_daily_cap: 5,
      default_model: "claude-haiku-5-5",
      default_limit_usd: "0.50",
      app_daily_limit_usd: null,
    });
    expect(s).toMatchObject({ signupOpen: false, signupDailyCap: 5, defaultModel: "claude-haiku-5-5", defaultLimitUsd: 0.5, appDailyLimitUsd: null });
    expect(aiDefaultsOf(s)).toEqual({ model: "claude-haiku-5-5", limitUsd: 0.5 });
    expect(parseAppSettings({ default_model: "gpt" }).defaultModel).toBe("claude-sonnet-5-5");
  });
});

describe("owner's spending summary", () => {
  it("sums per person and for the app by day, week and month", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    const rows = [
      { user_id: "a", cost_usd: 0.1, created_at: "2026-12-11T08:00:00Z", model: "claude-opus-5-5" },
      { user_id: "a", cost_usd: "0.2", created_at: "2026-12-07T08:00:00Z", model: "claude-opus-5-5" },
      { user_id: "b", cost_usd: 0.05, created_at: "2026-11-20T08:00:00Z", model: "claude-sonnet-5-5" },
      { user_id: "b", cost_usd: 9, created_at: "2026-10-01T08:00:00Z", model: "claude-sonnet-5-5" },
    ];
    const s = summarizeUsage(rows, now);
    expect(s.people.get("a")).toMatchObject({ calls: 2, lastAt: "2026-12-11T08:00:00Z" });
    expect(s.people.get("a")!.day).toBeCloseTo(0.1);
    expect(s.people.get("a")!.week).toBeCloseTo(0.3);
    expect(s.people.get("b")!.month).toBeCloseTo(0.05);
    expect(s.app.month).toBeCloseTo(0.35);
    expect(s.app.calls).toBe(3);
    expect(s.byModel.get("claude-sonnet-5-5")).toBeCloseTo(0.05);
  });
  it("formats dollars", () => {
    expect(usd(0)).toBe("$0");
    expect(usd(0.004)).toBe("< $0.01");
    expect(usd(1)).toBe("$1");
    expect(usd(1.234)).toBe("$1.23");
    expect(usd(250.4)).toBe("$250");
  });
});
