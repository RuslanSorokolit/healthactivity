/**
 * Challenges between people: pure rules (no database), shared by the server and the UI.
 *
 * Standard challenges compare the same per-day numbers the game already keeps for every
 * tracker (daily_points: points, goal and facts), so Garmin, Apple Watch and Android
 * watches compete fairly. Custom challenges are won by a proof the others accept.
 */
import { addDays, daysBetween, localDate, localHour, plural } from "../utils/dates";
import { fmt } from "../utils/num";

export type Metric = "steps" | "active_min" | "workouts" | "points" | "norm_days" | "sleep7";
export type Mode = "most" | "target";
export type ProofKind = "photo" | "video" | "any";
export type ChallengeStatus = "pending" | "active" | "finished" | "cancelled";
export type ParticipantStatus = "invited" | "accepted" | "declined" | "left";
export type ProofStatus = "none" | "pending" | "approved" | "rejected";

export interface MetricDef {
  label: string;
  emoji: string;
  /** "8 432 шага". */
  format: (n: number) => string;
  /** A fair default target per day of the challenge. */
  perDay: number;
  /** Round targets to this step. */
  step: number;
  /** "Кто сделает больше шагов". */
  most: string;
  /** For lists of several measures: "шаги", "тренировки". */
  short: string;
}

export const METRICS: Record<Metric, MetricDef> = {
  steps: {
    label: "Шаги",
    emoji: "👟",
    format: (n) => `${fmt(Math.round(n))} ${plural(Math.round(n), ["шаг", "шага", "шагов"])}`,
    perDay: 10_000,
    step: 5_000,
    most: "Кто сделает больше шагов",
    short: "шаги",
  },
  active_min: {
    label: "Активные минуты",
    emoji: "🔥",
    format: (n) => `${fmt(Math.round(n))} ${plural(Math.round(n), ["активная минута", "активные минуты", "активных минут"])}`,
    perDay: 30,
    step: 30,
    most: "Кто наберёт больше активных минут",
    short: "активные минуты",
  },
  workouts: {
    label: "Тренировки",
    emoji: "🏋️",
    format: (n) => `${n} ${plural(n, ["тренировка", "тренировки", "тренировок"])}`,
    perDay: 0.5,
    step: 1,
    most: "Кто проведёт больше тренировок",
    short: "тренировки",
  },
  points: {
    label: "Очки усилий",
    emoji: "⭐",
    format: (n) => `${fmt(Math.round(n))} ${plural(Math.round(n), ["очко", "очка", "очков"])}`,
    perDay: 100,
    step: 50,
    most: "Кто наберёт больше очков",
    short: "очки усилий",
  },
  norm_days: {
    label: "Дни с нормой очков",
    emoji: "✅",
    format: (n) => `${n} ${plural(n, ["день", "дня", "дней"])} с нормой`,
    perDay: 1,
    step: 1,
    most: "У кого больше дней с нормой",
    short: "дни с нормой",
  },
  sleep7: {
    label: "Ночи от 7 часов сна",
    emoji: "🌙",
    format: (n) => `${n} ${plural(n, ["ночь", "ночи", "ночей"])} со сном от 7 ч`,
    perDay: 1,
    step: 1,
    most: "У кого больше ночей со сном от 7 часов",
    short: "сон от 7 часов",
  },
};

export const METRIC_KEYS = Object.keys(METRICS) as Metric[];

export function isMetric(v: unknown): v is Metric {
  return typeof v === "string" && v in METRICS;
}

/** One day's contribution of a person to a standard challenge. */
export interface PointsDay {
  date: string;
  points: number;
  goal: number;
  facts: { steps?: number | null; active_min?: number | null; workouts?: number | null; sleep_min?: number | null } | null;
}

export function dayValue(metric: Metric, d: PointsDay): number {
  const f = d.facts ?? {};
  switch (metric) {
    case "steps":
      return Math.max(0, Number(f.steps ?? 0));
    case "active_min":
      return Math.max(0, Number(f.active_min ?? 0));
    case "workouts":
      return Math.max(0, Number(f.workouts ?? 0));
    case "points":
      return Math.max(0, Number(d.points ?? 0));
    case "norm_days":
      return d.points >= d.goal && d.goal > 0 ? 1 : 0;
    case "sleep7":
      return Number(f.sleep_min ?? 0) >= 420 ? 1 : 0;
  }
}

export function totalOf(metric: Metric, days: PointsDay[], start: string, end: string): number {
  return days.filter((d) => d.date >= start && d.date <= end).reduce((sum, d) => sum + dayValue(metric, d), 0);
}

export function challengeDays(start: string, end: string): number {
  return daysBetween(start, end) + 1;
}

export function defaultTarget(metric: Metric, days: number): number {
  const def = METRICS[metric];
  if (metric === "norm_days" || metric === "sleep7") return Math.max(1, Math.round(days * 0.7));
  const raw = def.perDay * days;
  return Math.max(def.step, Math.round(raw / def.step) * def.step);
}

export function periodWord(days: number): string {
  if (days === 1) return "за день";
  if (days === 7) return "за неделю";
  if (days === 14) return "за 2 недели";
  if (days >= 28 && days <= 31) return "за месяц";
  return `за ${days} ${plural(days, ["день", "дня", "дней"])}`;
}

export function autoTitle(metric: Metric, mode: Mode, target: number | null, days: number): string {
  const def = METRICS[metric];
  if (mode === "target" && target != null) return `${def.format(target)} ${periodWord(days)}`;
  return `${def.most} ${periodWord(days)}`;
}

// ---------------------------------------------------------------------------
// Several measures in one challenge («многоборье»)
// ---------------------------------------------------------------------------

/** One measure of a challenge; `target` only in "reach the goals" challenges. */
export interface MetricGoal {
  metric: Metric;
  target: number | null;
}

export const MAX_METRICS = METRIC_KEYS.length;

/** "шаги, тренировки и сон от 7 часов". */
export function listMetrics(metrics: Metric[]): string {
  const words = metrics.map((m) => METRICS[m].short);
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} и ${words[words.length - 1]}`;
}

/** Title of a challenge with several measures, at most 80 characters. */
export function comboTitle(metrics: Metric[], mode: Mode, days: number): string {
  const head = mode === "target" ? `Все цели ${periodWord(days)}` : `Многоборье ${periodWord(days)}`;
  const full = `${head}: ${listMetrics(metrics)}`;
  return full.length <= 80 ? full : `${head}: ${metrics.length} ${plural(metrics.length, ["показатель", "показателя", "показателей"])}`;
}

/** Totals of one person by measure. */
export type Totals = Partial<Record<Metric, number>>;

export interface ComboPart {
  metric: Metric;
  value: number;
  /** "Most": 0..100 points for this measure (the leader gets 100). "Target": % of the goal, 0..100. */
  score: number;
  /** "Most": best in this measure (shared on a tie). */
  lead: boolean;
  /** "Target": the goal is reached. */
  reached: boolean;
}

export interface ComboResult {
  /** "Most": the sum of points. "Target": average % of the goals (100 only when every goal is reached). */
  score: number;
  parts: ComboPart[];
}

/**
 * Scores of a challenge with several measures, so steps and nights of sleep can be added up:
 *  - "most": in each measure the leader gets 100 points and everyone else a share of the
 *    leader's total (half the leader's steps = 50); the points add up and the most wins;
 *  - "target": each measure counts as % of its goal (at most 100); winners reach every goal.
 * Whole numbers only, so the sums people see are exactly the ones that decide.
 */
export function comboScores(mode: Mode, goals: MetricGoal[], totals: Map<string, Totals>): Map<string, ComboResult> {
  const best = new Map<Metric, number>();
  for (const g of goals) best.set(g.metric, Math.max(0, ...[...totals.values()].map((t) => t[g.metric] ?? 0)));
  const out = new Map<string, ComboResult>();
  for (const [id, t] of totals) {
    const parts = goals.map((g): ComboPart => {
      const value = t[g.metric] ?? 0;
      if (mode === "target") {
        const target = g.target ?? 0;
        const reached = target > 0 && value >= target;
        return { metric: g.metric, value, score: target > 0 ? Math.min(100, Math.floor((100 * value) / target)) : 0, lead: false, reached };
      }
      const top = best.get(g.metric) ?? 0;
      return { metric: g.metric, value, score: top > 0 ? Math.round((100 * value) / top) : 0, lead: top > 0 && value === top, reached: false };
    });
    const sum = parts.reduce((a, p) => a + p.score, 0);
    out.set(id, { score: mode === "target" ? (parts.length ? Math.floor(sum / parts.length) : 0) : sum, parts });
  }
  return out;
}

/** "120 баллов", the unit of a challenge with several measures. */
export function formatScore(n: number): string {
  const r = Math.round(n);
  return `${fmt(r)} ${plural(r, ["балл", "балла", "баллов"])}`;
}

// ---------------------------------------------------------------------------
// Proofs
// ---------------------------------------------------------------------------

/** How many approvals a proof needs from the other participants: 1 of 1, at least half of several. */
export function approvalsNeeded(others: number): number {
  return others <= 1 ? 1 : Math.ceil(others / 2);
}

export function voteOutcome(others: number, approvals: number, rejections: number): "approved" | "rejected" | "pending" {
  if (others <= 0) return "approved";
  const need = approvalsNeeded(others);
  if (approvals >= need) return "approved";
  if (rejections > others - need) return "rejected";
  return "pending";
}

// ---------------------------------------------------------------------------
// Timing and results
// ---------------------------------------------------------------------------

/**
 * A challenge is summed up when its last day's data has surely arrived: from noon of the
 * next day (morning syncs are done by then), local to the challenge.
 */
export function settleDue(endDate: string, timeZone: string, nowMs: number): boolean {
  const at = new Date(nowMs);
  const today = localDate(timeZone, at);
  const next = addDays(endDate, 1);
  return today > next || (today === next && localHour(timeZone, at) >= 12);
}

export function hasEnded(endDate: string, timeZone: string, nowMs: number): boolean {
  return localDate(timeZone, new Date(nowMs)) > endDate;
}

export interface Standing {
  user_id: string;
  value: number;
  place: number;
  won: boolean;
}

/** Places (ties share a place) and winners for a standard challenge. */
export function metricStandings(mode: Mode, target: number | null, values: Map<string, number>): Standing[] {
  const rows = [...values.entries()].map(([user_id, value]) => ({ user_id, value })).sort((a, b) => b.value - a.value);
  const best = rows[0]?.value ?? 0;
  let place = 0;
  let prev: number | null = null;
  return rows.map((r, i) => {
    if (prev === null || r.value < prev) place = i + 1;
    prev = r.value;
    const won = mode === "target" ? target != null && r.value >= target : best > 0 && r.value === best;
    return { ...r, place, won };
  });
}

/** Everyone who must still act before a challenge can end early. */
export function everyoneDone(
  kind: "metric" | "custom",
  mode: Mode,
  target: number | null,
  players: Array<{ value?: number; proof_status: ProofStatus }>,
): boolean {
  if (!players.length) return false;
  if (kind === "custom") return players.every((p) => p.proof_status === "approved" || p.proof_status === "rejected") && players.some((p) => p.proof_status === "approved");
  return mode === "target" && target != null && players.every((p) => (p.value ?? 0) >= target);
}

/** Progress shares for bars: the leader (or the target) is 100%. */
export function shares(values: number[], target: number | null): number[] {
  const top = Math.max(target ?? 0, ...values, 1);
  return values.map((v) => Math.max(0, Math.min(1, v / top)));
}

// ---------------------------------------------------------------------------
// Team challenges
// ---------------------------------------------------------------------------

export interface TeamDef {
  name: string;
  emoji: string;
}

export interface TeamScore extends TeamDef {
  team: 1 | 2;
  /** People in the team who accepted. */
  members: number;
  total: number;
  /** Per member who accepted: the team's score, fair for teams of different sizes. */
  avg: number;
  won: boolean;
}

/**
 * Team scores of a standard challenge. The higher average per member wins; equal averages
 * (rounded to a tenth) are a draw, and a team with nobody in it cannot win.
 */
export function teamScores(teams: TeamDef[], values: Map<string, number>, teamOf: Map<string, number | null>): { scores: TeamScore[]; winner: 1 | 2 | null } {
  const scores = ([1, 2] as const).map((team) => {
    const vals = [...values.entries()].filter(([id]) => teamOf.get(id) === team).map(([, v]) => v);
    const total = vals.reduce((a, b) => a + b, 0);
    return { ...teams[team - 1], team, members: vals.length, total, avg: vals.length ? total / vals.length : 0, won: false };
  });
  const [a, b] = scores;
  let winner: 1 | 2 | null = null;
  if (a.members && b.members) {
    const ra = Math.round(a.avg * 10);
    const rb = Math.round(b.avg * 10);
    if (ra !== rb) winner = ra > rb ? 1 : 2;
  }
  for (const s of scores) s.won = s.team === winner;
  return { scores, winner };
}

export const TEAM_DEFAULTS: TeamDef[] = [
  { name: "Наша команда", emoji: "🔵" },
  { name: "Соперники", emoji: "🔴" },
];

/** Reads the `metrics` column: two or more known measures, or null. */
export function parseGoals(raw: unknown): MetricGoal[] | null {
  if (!Array.isArray(raw)) return null;
  const goals: MetricGoal[] = [];
  for (const g of raw) {
    const metric = (g as { metric?: unknown })?.metric;
    if (!isMetric(metric) || goals.some((x) => x.metric === metric)) continue;
    const t = Number((g as { target?: unknown }).target);
    goals.push({ metric, target: Number.isFinite(t) && t > 0 ? t : null });
  }
  return goals.length >= 2 ? goals : null;
}

/** The measures of a standard challenge: several, or just its one metric. */
export function goalsOf(c: { metric: Metric | null; target: number | null; metrics?: MetricGoal[] | null }): MetricGoal[] {
  if (c.metrics && c.metrics.length >= 2) return c.metrics;
  return c.metric ? [{ metric: c.metric, target: c.target }] : [];
}

export function isCombo(c: { metrics?: MetricGoal[] | null }): boolean {
  return Boolean(c.metrics && c.metrics.length >= 2);
}

/** Totals of one person in every measure of a challenge. */
export function totalsOf(metrics: Metric[], days: PointsDay[], start: string, end: string): Totals {
  const t: Totals = {};
  for (const m of metrics) t[m] = totalOf(m, days, start, end);
  return t;
}

/**
 * The single number that ranks a player: the total of the one measure, or the combined
 * score of several (see comboScores). Also returns the breakdown for several measures.
 */
export function challengeValues(
  c: { mode: Mode; metric: Metric | null; target: number | null; metrics?: MetricGoal[] | null },
  totals: Map<string, Totals>,
): { values: Map<string, number>; parts: Map<string, ComboPart[]> | null } {
  const goals = goalsOf(c);
  if (!isCombo(c)) {
    const m = goals[0]?.metric;
    return { values: new Map([...totals].map(([id, t]) => [id, m ? (t[m] ?? 0) : 0])), parts: null };
  }
  const combo = comboScores(c.mode, goals, totals);
  return {
    values: new Map([...combo].map(([id, r]) => [id, r.score])),
    parts: new Map([...combo].map(([id, r]) => [id, r.parts])),
  };
}
