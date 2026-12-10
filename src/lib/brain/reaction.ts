/**
 * Reaction test: a short psychomotor vigilance test (PVT). A dot lights up at random
 * intervals and the person taps as fast as they can. Reaction time is one of the most
 * sensitive everyday measures of sleep loss and fatigue.
 *
 * Phones add 50–100 ms of touch and display latency that differs between devices, so a
 * result is only ever compared with the person's own earlier results on the same kind of
 * screen, never with other people or absolute norms. Pure: no I/O.
 */
import { mean, round } from "../utils/num";

/** Length of one test. Brief PVT versions of 1.5–3 minutes track sleep loss well. */
export const TEST_SECONDS = 90;
/** Random wait before each dot (PVT-B uses 1–4 s). */
export const WAIT_MIN_MS = 1000;
export const WAIT_MAX_MS = 4000;
/** Faster than this is a guess, not a reaction. */
export const MIN_RT_MS = 100;
/** A "lapse": the dot was seen late (classic PVT threshold). */
export const LAPSE_MS = 500;
/** Slower than this counts as a missed dot (looked away). */
export const MAX_RT_MS = 3000;
/** Fewer valid responses than this and the test is not saved. */
export const MIN_TRIALS = 10;
/** The first tests carry a learning effect; a baseline needs this many earlier tests. */
export const BASELINE_MIN_TESTS = 3;
const BASELINE_MAX_TESTS = 14;

export type Device = "touch" | "mouse";

export interface ReactionSummary {
  trials: number;
  median_ms: number;
  /** Mean of 1000 / RT: responses per second, higher is better. */
  mean_speed: number;
  /** Mean of the slowest 10% of responses. */
  slow10_ms: number;
  lapses: number;
  false_starts: number;
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Summary of one test; null when there are too few valid responses. */
export function summarizeReaction(rtsIn: number[], falseStarts: number): ReactionSummary | null {
  const rts = rtsIn.filter((v) => Number.isFinite(v) && v >= MIN_RT_MS && v <= MAX_RT_MS).map((v) => Math.round(v));
  if (rts.length < MIN_TRIALS) return null;
  const sorted = [...rts].sort((a, b) => a - b);
  const slowCount = Math.max(1, Math.round(sorted.length * 0.1));
  return {
    trials: rts.length,
    median_ms: Math.round(median(sorted)),
    mean_speed: round(mean(rts.map((v) => 1000 / v))!, 3),
    slow10_ms: Math.round(mean(sorted.slice(-slowCount))!),
    lapses: rts.filter((v) => v > LAPSE_MS).length,
    false_starts: Math.max(0, Math.round(falseStarts)),
  };
}

export interface TestLite {
  id?: string;
  date: string;
  taken_at: string;
  device: Device | string;
  median_ms: number;
}

export interface ReactionBaseline {
  median_ms: number;
  n: number;
}

/**
 * The person's usual reaction time on this kind of screen: the median of their last
 * tests before `beforeDate` (today's tests are what we compare, so they are left out).
 */
export function reactionBaseline(tests: TestLite[], device: string, beforeDate: string): ReactionBaseline | null {
  const prior = tests
    .filter((t) => t.device === device && t.date < beforeDate)
    .sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1))
    .slice(0, BASELINE_MAX_TESTS)
    .map((t) => t.median_ms)
    .sort((a, b) => a - b);
  if (prior.length < BASELINE_MIN_TESTS) return null;
  return { median_ms: Math.round(median(prior)), n: prior.length };
}

export type ReactionLevel = "better" | "usual" | "slower" | "much_slower";

export interface ReactionComparison {
  delta_pct: number;
  level: ReactionLevel;
  text: string;
}

/**
 * Day-to-day reaction time varies by about 5% on its own, so only bigger changes are
 * called out. Positive delta = slower than usual.
 */
export function compareReaction(ms: number, base: ReactionBaseline): ReactionComparison {
  const delta = ((ms - base.median_ms) / base.median_ms) * 100;
  const pct = Math.round(Math.abs(delta));
  if (delta <= -5) return { delta_pct: round(delta, 1), level: "better", text: `на ${pct}% быстрее вашей нормы` };
  if (delta < 5) return { delta_pct: round(delta, 1), level: "usual", text: "как обычно для вас" };
  if (delta < 10) return { delta_pct: round(delta, 1), level: "slower", text: `на ${pct}% медленнее вашей нормы` };
  return { delta_pct: round(delta, 1), level: "much_slower", text: `на ${pct}% медленнее вашей нормы — признак усталости` };
}

/** Random wait before the next dot, ms. */
export function nextWait(random: () => number = Math.random): number {
  return Math.round(WAIT_MIN_MS + random() * (WAIT_MAX_MS - WAIT_MIN_MS));
}
