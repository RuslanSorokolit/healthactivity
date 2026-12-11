import { describe, expect, it } from "vitest";
import { accessOf, activeTrial, resolveLimit, resolveModel, type AiAccess } from "../ai/models";
import { DEFAULT_APP_SETTINGS, parseAppSettings } from "../app-settings";

const NOW = Date.parse("2026-12-12T00:00:00Z");
const defaults = { model: "claude-sonnet-5-5" as const, limitUsd: 1 };
const guest = (extra: Partial<AiAccess> = {}): AiAccess => ({
  isAdmin: false,
  model: null,
  limitUsd: null,
  trialModel: "claude-opus-5-5",
  trialLimitUsd: "2.00",
  trialUntil: "2026-12-19T00:00:00Z",
  ...extra,
});

describe("welcome week", () => {
  it("gives the week's model and limit until its date", () => {
    expect(resolveModel(null, "daily", guest(), defaults, NOW)).toBe("claude-opus-5-5");
    expect(resolveLimit(null, guest(), defaults, NOW)).toBe(2);
    expect(activeTrial(guest(), NOW)).toEqual({ model: "claude-opus-5-5", limitUsd: 2, until: "2026-12-19T00:00:00Z" });
  });

  it("ends by itself: the usual model and limit come back", () => {
    const after = Date.parse("2026-12-19T00:00:01Z");
    expect(activeTrial(guest(), after)).toBeNull();
    expect(resolveModel(null, "daily", guest(), defaults, after)).toBe("claude-sonnet-5-5");
    expect(resolveLimit(null, guest(), defaults, after)).toBe(1);
    // What the owner chose for the person comes back too.
    const own = guest({ model: "claude-haiku-5-5", limitUsd: 0.5 });
    expect(resolveModel(null, "food", own, defaults, after)).toBe("claude-haiku-5-5");
    expect(resolveLimit(null, own, defaults, after)).toBe(0.5);
  });

  it("never overrides «Без Claude» or a blocked account", () => {
    const off = guest({ model: "off" });
    expect(activeTrial(off, NOW)).toBeNull();
    expect(resolveModel(null, "daily", off, defaults, NOW)).toBeNull();
  });

  it("does nothing for the owner, who picks his own models", () => {
    const owner = guest({ isAdmin: true });
    expect(activeTrial(owner, NOW)).toBeNull();
    expect(resolveModel({ models: { daily: "claude-haiku-5-5" } }, "daily", owner, defaults, NOW)).toBe("claude-haiku-5-5");
  });

  it("keeps the person's usual limit when the week has none, and ignores odd values", () => {
    expect(resolveLimit(null, guest({ trialLimitUsd: null, limitUsd: 3 }), defaults, NOW)).toBe(3);
    expect(activeTrial(guest({ trialModel: "gpt-5" }), NOW)).toBeNull();
    expect(activeTrial(guest({ trialUntil: "not a date" }), NOW)).toBeNull();
    expect(activeTrial(guest({ trialUntil: null }), NOW)).toBeNull();
    expect(resolveLimit(null, guest({ trialLimitUsd: 500 }), defaults, NOW)).toBe(50);
  });

  it("reads the profile columns", () => {
    const a = accessOf({ is_admin: false, ai_model: null, ai_limit_usd: null, ai_trial_model: "claude-opus-5-5", ai_trial_limit_usd: "2.00", ai_trial_until: "2026-12-19T00:00:00Z" });
    expect(resolveModel(null, "daily", a, defaults, NOW)).toBe("claude-opus-5-5");
    expect(accessOf({}).isAdmin).toBe(false);
  });

  it("reads the welcome-week settings; places count only with a model", () => {
    expect(DEFAULT_APP_SETTINGS.trial.slots).toBe(0);
    expect(parseAppSettings({ trial_model: "claude-opus-5-5", trial_limit_usd: "2.00", trial_days: 7, trial_slots: 5 }).trial).toEqual({
      model: "claude-opus-5-5",
      limitUsd: 2,
      days: 7,
      slots: 5,
    });
    expect(parseAppSettings({ trial_model: null, trial_slots: 5 }).trial.slots).toBe(0);
    expect(parseAppSettings({ trial_model: "claude-opus-5-5", trial_limit_usd: null, trial_days: 0, trial_slots: -1 }).trial).toEqual({
      model: "claude-opus-5-5",
      limitUsd: null,
      days: 7,
      slots: 0,
    });
  });
});
