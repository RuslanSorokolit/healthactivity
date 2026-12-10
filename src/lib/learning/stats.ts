/**
 * How a person responds to the advice: which kinds of tasks they do or skip, and how they
 * rate the advice. Pure; this is what Claude reads every morning to adapt.
 */

export const TASK_CATEGORIES = ["training", "nutrition", "sleep", "recovery", "focus"] as const;
export type TaskCategory = (typeof TASK_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<TaskCategory, string> = {
  training: "Тренировки",
  nutrition: "Питание",
  sleep: "Сон",
  recovery: "Восстановление",
  focus: "Фокус",
};

export interface RecRow {
  date: string;
  content: unknown;
  task_state: unknown;
}

interface TaskLike {
  id: string;
  title: string;
  category?: string;
}

export interface CategoryStat {
  given: number;
  done: number;
  rate: number | null;
}

export interface TaskStats {
  days: number;
  given: number;
  done: number;
  rate: number | null;
  by_category: Partial<Record<TaskCategory, CategoryStat>>;
  /** Recent tasks that were not done, newest first (titles vary daily, so these are examples). */
  skipped_examples: string[];
  done_examples: string[];
}

/** Completion of the daily tasks over past days (today is still open, so it is left out). */
export function taskStats(recs: RecRow[], today: string): TaskStats {
  const stats: TaskStats = { days: 0, given: 0, done: 0, rate: null, by_category: {}, skipped_examples: [], done_examples: [] };
  const past = recs.filter((r) => r.date < today).sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const r of past) {
    const tasks = ((r.content as { tasks?: TaskLike[] } | null)?.tasks ?? []).filter((t) => t && typeof t.id === "string");
    if (!tasks.length) continue;
    const state = (r.task_state ?? {}) as Record<string, boolean>;
    stats.days += 1;
    for (const t of tasks) {
      const cat = (TASK_CATEGORIES as readonly string[]).includes(t.category ?? "") ? (t.category as TaskCategory) : null;
      const done = Boolean(state[t.id]);
      stats.given += 1;
      if (done) stats.done += 1;
      if (cat) {
        const c = (stats.by_category[cat] ??= { given: 0, done: 0, rate: null });
        c.given += 1;
        if (done) c.done += 1;
      }
      const list = done ? stats.done_examples : stats.skipped_examples;
      if (list.length < 6 && !list.includes(t.title)) list.push(t.title);
    }
  }
  stats.rate = stats.given ? Math.round((stats.done / stats.given) * 100) / 100 : null;
  for (const c of Object.values(stats.by_category)) c.rate = c.given ? Math.round((c.done / c.given) * 100) / 100 : null;
  return stats;
}

export const FEEDBACK_SECTIONS = ["overall", "training", "nutrition", "sleep", "focus", "plan", "weekly"] as const;
export type FeedbackSection = (typeof FEEDBACK_SECTIONS)[number];

export const FEEDBACK_REASONS = ["too_hard", "too_easy", "no_time", "not_relevant", "dislike", "inaccurate", "other"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

export const REASON_LABELS: Record<FeedbackReason, string> = {
  too_hard: "Слишком тяжело",
  too_easy: "Слишком легко",
  no_time: "Не хватает времени",
  not_relevant: "Не про меня",
  dislike: "Не нравится",
  inaccurate: "Неточно",
  other: "Другое",
};

/** Which reasons make sense under which part of the advice. */
export const REASONS_FOR: Record<FeedbackSection, FeedbackReason[]> = {
  overall: ["not_relevant", "inaccurate", "too_hard", "too_easy", "other"],
  training: ["too_hard", "too_easy", "no_time", "dislike", "not_relevant"],
  nutrition: ["dislike", "too_hard", "inaccurate", "not_relevant"],
  sleep: ["not_relevant", "too_hard", "inaccurate", "other"],
  focus: ["not_relevant", "no_time", "inaccurate", "other"],
  plan: ["too_hard", "too_easy", "no_time", "dislike", "other"],
  weekly: ["inaccurate", "not_relevant", "other"],
};

export interface FeedbackRow {
  date: string;
  section: string;
  vote: number;
  reason: string | null;
  comment: string | null;
}

export interface FeedbackSummary {
  up: number;
  down: number;
  by_section: Partial<Record<FeedbackSection, { up: number; down: number; reasons: Partial<Record<FeedbackReason, number>> }>>;
  /** The latest votes with their reasons, newest first, for Claude to read literally. */
  recent: Array<{ date: string; section: string; vote: "👍" | "👎"; reason: string | null; comment: string | null }>;
}

export function feedbackSummary(rows: FeedbackRow[], recentN = 12): FeedbackSummary {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1));
  const s: FeedbackSummary = { up: 0, down: 0, by_section: {}, recent: [] };
  for (const r of sorted) {
    if (!(FEEDBACK_SECTIONS as readonly string[]).includes(r.section)) continue;
    const sec = (s.by_section[r.section as FeedbackSection] ??= { up: 0, down: 0, reasons: {} });
    if (r.vote > 0) {
      s.up += 1;
      sec.up += 1;
    } else {
      s.down += 1;
      sec.down += 1;
      if (r.reason && (FEEDBACK_REASONS as readonly string[]).includes(r.reason)) {
        const k = r.reason as FeedbackReason;
        sec.reasons[k] = (sec.reasons[k] ?? 0) + 1;
      }
    }
    if (s.recent.length < recentN) {
      s.recent.push({
        date: r.date,
        section: r.section,
        vote: r.vote > 0 ? "👍" : "👎",
        reason: r.reason && r.reason in REASON_LABELS ? REASON_LABELS[r.reason as FeedbackReason] : null,
        comment: r.comment,
      });
    }
  }
  return s;
}
