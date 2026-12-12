import { describe, expect, it } from "vitest";
import { valueText } from "./texts";

describe("goal value texts", () => {
  it("agrees the number with common custom units", () => {
    expect(valueText("custom", 4, "раз")).toBe("4 раза");
    expect(valueText("custom", 10, "раз")).toBe("10 раз");
    expect(valueText("custom", 21, "минут")).toBe("21 минута");
    expect(valueText("custom", 1.5, "километров")).toBe("1,5 километра");
    expect(valueText("custom", 3, "кругов на велотреке")).toBe("3 кругов на велотреке");
  });
  it("writes built-in measures with the right plural", () => {
    expect(valueText("steps", 10000).replace(/\s/g, " ")).toBe("10 000 шагов");
    expect(valueText("body_age", 32)).toBe("32 года");
  });
});
