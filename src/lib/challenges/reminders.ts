/**
 * Reminders about challenges, sent by the afternoon and evening refreshes. Pure: which
 * reminder (if any) a person gets for one challenge. Each fires on one day only, so a
 * challenge never nags: the evening after an invitation, and the last afternoon.
 */
import { METRICS, type Metric, type Mode, type ProofStatus } from "./rules";

export type ChallengeReminder =
  | { kind: "invite"; from: string }
  | { kind: "last_day_lead" }
  | { kind: "last_day_behind"; place: number; players: number }
  | { kind: "last_day_target"; left: string }
  | { kind: "proof"; endsToday: boolean };

export interface ReminderInput {
  /** "afternoon" (13–15 h) or "evening" (20–22 h) in the person's time zone. */
  slot: "afternoon" | "evening";
  /** Today in the challenge's time zone, and the local date the challenge was created. */
  today: string;
  createdOn: string;
  status: "pending" | "active" | "finished" | "cancelled";
  kind: "metric" | "custom";
  metric: Metric | null;
  mode: Mode;
  target: number | null;
  teams: boolean;
  endDate: string;
  authorName: string;
  me: { status: string; proof_status: ProofStatus; value: number | null; isAuthor: boolean };
  /** Totals of everyone who accepted (metric challenges); several measures: combined scores. */
  values: number[];
  /** Several measures with goals: where this person stands in each. */
  goals?: Array<{ metric: Metric; target: number | null; value: number }>;
}

export function reminderFor(x: ReminderInput): ChallengeReminder | null {
  if (x.status === "finished" || x.status === "cancelled") return null;
  // An invitation nobody answered: once, the evening after it came.
  if (x.me.status === "invited") {
    if (x.slot !== "evening" || x.me.isAuthor || x.endDate < x.today) return null;
    const yesterday = new Date(Date.parse(`${x.today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    return x.createdOn === yesterday ? { kind: "invite", from: x.authorName } : null;
  }
  if (x.me.status !== "accepted" || x.status !== "active" || x.slot !== "afternoon") return null;
  if (x.kind === "custom") {
    if (x.me.proof_status === "approved" || x.me.proof_status === "pending") return null;
    const tomorrow = new Date(Date.parse(`${x.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    if (x.endDate === x.today) return { kind: "proof", endsToday: true };
    if (x.endDate === tomorrow) return { kind: "proof", endsToday: false };
    return null;
  }
  if (x.endDate !== x.today || x.teams || !x.metric || x.me.value == null) return null;
  if (x.mode === "target") {
    if (x.goals && x.goals.length >= 2) {
      // Several goals: name what is still missing in each one not reached yet.
      const left = x.goals.filter((g) => g.target != null && g.value < g.target).map((g) => METRICS[g.metric].format(Math.ceil((g.target! - g.value) * 10) / 10));
      if (!left.length) return null;
      return { kind: "last_day_target", left: left.length === 1 ? left[0] : `${left.slice(0, -1).join(", ")} и ${left[left.length - 1]}` };
    }
    if (x.target == null || x.me.value >= x.target) return null;
    return { kind: "last_day_target", left: METRICS[x.metric].format(Math.ceil((x.target - x.me.value) * 10) / 10) };
  }
  if (x.values.length < 2) return null;
  const better = x.values.filter((v) => v > x.me.value!).length;
  if (better === 0) return { kind: "last_day_lead" };
  return { kind: "last_day_behind", place: better + 1, players: x.values.length };
}
