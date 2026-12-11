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
  /** "Кто больше шагов". */
  most: string;
}

export const METRICS: Record<Metric, MetricDef> = {
  steps: {
    label: "Шаги",
    emoji: "👟",
    format: (n) => `${fmt(Math.round(n))} ${plural(Math.round(n), ["шаг", "шага", "шагов"])}`,
    perDay: 10_000,
    step: 5_000,
    most: "Кто больше шагов",
  },
  active_min: {
    label: "Активные минуты",
    emoji: "🔥",
    format: (n) => `${fmt(Math.round(n))} акт. ${plural(Math.round(n), ["минута", "минуты", "минут"])}`,
    perDay: 30,
    step: 30,
    most: "Кто больше активных минут",
  },
  workouts: {
    label: "Тренировки",
    emoji: "🏋️",
    format: (n) => `${n} ${plural(n, ["тренировка", "тренировки", "тренировок"])}`,
    perDay: 0.5,
    step: 1,
    most: "Кто больше тренировок",
  },
  points: {
    label: "Очки усилий",
    emoji: "⭐",
    format: (n) => `${fmt(Math.round(n))} ${plural(Math.round(n), ["очко", "очка", "очков"])}`,
    perDay: 100,
    step: 50,
    most: "Кто больше очков",
  },
  norm_days: {
    label: "Дни с нормой очков",
    emoji: "✅",
    format: (n) => `${n} ${plural(n, ["день", "дня", "дней"])} с нормой`,
    perDay: 1,
    step: 1,
    most: "У кого больше дней с нормой",
  },
  sleep7: {
    label: "Ночи от 7 часов сна",
    emoji: "🌙",
    format: (n) => `${n} ${plural(n, ["ночь", "ночи", "ночей"])} от 7 ч`,
    perDay: 1,
    step: 1,
    most: "У кого больше ночей от 7 часов",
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
