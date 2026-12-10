import { mean, stdev, round } from "../utils/num";

export interface Baseline {
  mean: number;
  sd: number;
  n: number;
}

/** Personal norm from recent values. sd has a floor so tiny variance doesn't explode z-scores. */
export function baselineOf(values: Array<number | null | undefined>, minSd: number, minN = 5): Baseline | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (v.length < minN) return null;
  const m = mean(v)!;
  const s = Math.max(stdev(v) ?? 0, minSd);
  return { mean: round(m, 2), sd: round(s, 2), n: v.length };
}

/**
 * For charts: for each point, the mean ± sd of the previous `window` points (excluding itself).
 */
export function rollingBand(
  values: Array<number | null>,
  window = 28,
  minSd = 0,
  minN = 5,
): Array<{ mean: number; low: number; high: number } | null> {
  return values.map((_, i) => {
    const b = baselineOf(values.slice(Math.max(0, i - window), i), minSd, minN);
    return b ? { mean: b.mean, low: round(b.mean - b.sd, 1), high: round(b.mean + b.sd, 1) } : null;
  });
}
