import { describe, expect, it } from "vitest";
import { isPlainText, personName } from "../profile/name";

describe("personName", () => {
  it("keeps ordinary names, trimmed", () => {
    expect(personName.parse("  Игар ")).toBe("Игар");
    expect(personName.parse("Анна-Мария O'Neil & Co")).toBe("Анна-Мария O'Neil & Co");
  });

  it("refuses angle brackets with a clear message", () => {
    const r = personName.safeParse("<script>alert(1123);</script>");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("В имени нельзя использовать знаки < и >.");
    expect(personName.safeParse("a > b").success).toBe(false);
  });

  it("asks for a name when it is empty and caps the length", () => {
    expect(personName.safeParse("   ").error?.issues[0]?.message).toBe("Как к вам обращаться?");
    expect(personName.safeParse("я".repeat(61)).success).toBe(false);
    expect(personName.safeParse("я".repeat(60)).success).toBe(true);
  });

  it("checks group and team names the same way", () => {
    expect(isPlainText("Гуфики")).toBe(true);
    expect(isPlainText("<script>alert(1111)</sript>")).toBe(false);
  });
});
