import { describe, expect, it } from "vitest";
import { clip, notifyOf } from "../push/prefs";
import { eveningMessage, inviteMessage, morningMessage, resultMessage } from "../push/texts";

describe("notification settings", () => {
  it("fills in defaults and ignores junk", () => {
    expect(notifyOf(null)).toEqual({ challenges: true, morning: true, evening: false });
    expect(notifyOf({ evening: true, morning: "yes" })).toEqual({ challenges: true, morning: true, evening: true });
    expect(notifyOf({ challenges: false })).toMatchObject({ challenges: false });
  });

  it("clips long text on a word", () => {
    expect(clip("коротко")).toBe("коротко");
    const long = "слово ".repeat(40);
    const out = clip(long, 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/\s…$/);
  });
});

describe("notification texts", () => {
  it("morning: day type and headline", () => {
    const m = morningMessage({ day_type: "easy", headline: "Сон короткий — сегодня спокойная прогулка" });
    expect(m.title).toBe("Лёгкий день: план готов ☀️");
    expect(m.body).toContain("прогулка");
    expect(m.url).toBe("/");
    expect(morningMessage(null).title).toBe("План на сегодня готов ☀️");
  });

  it("evening: bedtime from the plan, nothing without it", () => {
    const e = eveningMessage({ sleep: { bedtime: "22:30", advice: "Без экрана за час до сна." } });
    expect(e?.body).toBe("Сегодня лучше лечь в 22:30. Без экрана за час до сна.");
    expect(eveningMessage({ sleep: { bedtime: "до 23:00" } })?.body).toBe("Сегодня лучше лечь до 23:00.");
    expect(eveningMessage({})).toBeNull();
    expect(eveningMessage(null)).toBeNull();
  });

  it("invite opens the challenge", () => {
    const m = inviteMessage({ id: "abc", title: "10 000 шагов" }, "Лиза");
    expect(m.title).toBe("Лиза бросает вам вызов ⚔️");
    expect(m.url).toBe("/people/challenge?id=abc");
    expect(m.kind).toBe("challenges");
  });

  it("results per player", () => {
    const most = { id: "x", title: "Больше шагов", kind: "metric" as const, mode: "most" as const };
    expect(resultMessage(most, { won: true }, []).body).toBe("🏆 Вы победили!");
    expect(resultMessage(most, { won: true }, ["Лиза"]).body).toContain("Ничья");
    expect(resultMessage(most, { won: false }, ["Лиза"]).body).toBe("🏆 Победитель: Лиза. Реванш?");
    expect(resultMessage(most, { won: false }, ["А", "Б", "В"]).body).toContain("А, Б и ещё 1");
    const custom = { ...most, kind: "custom" as const };
    expect(resultMessage(custom, { won: false }, []).body).toBe("Никто не справился. Может, ещё раз?");
    const target = { ...most, mode: "target" as const };
    expect(resultMessage(target, { won: true }, ["Лиза"]).body).toBe("🎯 Вы дошли до цели!");
  });
});
