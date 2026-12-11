/**
 * Menstrual flow from Apple Health (the "Health Sync" shortcut or Health Auto Export).
 * Values arrive as HealthKit codes (1 unspecified, 2 light, 3 medium, 4 heavy, 5 none) or as
 * the phone's own words in English, Russian or Ukrainian. Pure. Strictly private data.
 */
import type { Flow } from "../../cycle/rules";

/** A flow, "none" (logged as no bleeding), or null when the value can't be read. */
export function flowFromApple(v: unknown): Flow | "none" | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    return v === 1 ? "medium" : v === 2 ? "light" : v === 3 ? "medium" : v === 4 ? "heavy" : v === 5 ? "none" : null;
  }
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  if (!t) return null;
  if (/^\d+$/.test(t)) return flowFromApple(Number(t));
  if (/spot|мажущ|мажуч|кровянист/.test(t)) return "spotting";
  if (/unspecif|не указ|не вказ|не задан|unknown/.test(t)) return "medium";
  if (/^(none|no|нет|немає|ні)$|отсутств|відсут/.test(t)) return "none";
  if (/light|слаб|легк|незнач|скудн/.test(t)) return "light";
  if (/medium|moderate|умерен|средн|помірн|середн/.test(t)) return "medium";
  if (/heavy|обильн|сильн|рясн|значн/.test(t)) return "heavy";
  return null;
}

export interface AppleCycleDay {
  date: string;
  /** null = logged as no bleeding. */
  flow: Flow | null;
}

const RANK: Record<Flow, number> = { spotting: 1, light: 2, medium: 3, heavy: 4 };

/** One row per day (the heaviest value of the day wins). */
export function cycleDaysFrom(samples: Array<{ date: string; value: unknown }>): AppleCycleDay[] {
  const byDate = new Map<string, Flow | null>();
  for (const s of samples) {
    const f = flowFromApple(s.value);
    if (f == null) continue;
    const flow = f === "none" ? null : f;
    if (!byDate.has(s.date)) byDate.set(s.date, flow);
    else {
      const prev = byDate.get(s.date) ?? null;
      if (flow && (!prev || RANK[flow] > RANK[prev])) byDate.set(s.date, flow);
    }
  }
  return [...byDate.entries()].map(([date, flow]) => ({ date, flow })).sort((a, b) => a.date.localeCompare(b.date));
}
