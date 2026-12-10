export function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function round(v: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function stdev(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values)!;
  return Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / (values.length - 1));
}

export function fmt(v: number | null | undefined, digits = 0, suffix = ""): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("ru-RU", { maximumFractionDigits: digits, minimumFractionDigits: 0 })}${suffix}`;
}

/** Exponential moving average, skipping gaps (null). */
export function ema(values: Array<number | null>, alpha = 0.25): Array<number | null> {
  let prev: number | null = null;
  return values.map((v) => {
    if (v == null) return prev;
    prev = prev == null ? v : prev + alpha * (v - prev);
    return round(prev, 2);
  });
}
