/**
 * «Энергия и дела»: a light daily check-in about work, tied to health. Not a task tracker:
 * three taps in the morning (energy, mood, drive), one line for the main task of the day,
 * and in the evening how productive the day was and whether the main task got done.
 * Pure: safe to test and to import from client components.
 */
import { addDays, weekStart } from "../utils/dates";

export type GoalStatus = "done" | "partly" | "not";
export const GOAL_STATUSES: GoalStatus[] = ["done", "partly", "not"];

export const GOAL_STATUS_LABEL: Record<GoalStatus, { label: string; emoji: string }> = {
  done: { label: "Сделано", emoji: "✅" },
  partly: { label: "Частично", emoji: "🌓" },
  not: { label: "Нет", emoji: "✖️" },
};

export function isGoalStatus(v: unknown): v is GoalStatus {
  return typeof v === "string" && (GOAL_STATUSES as string[]).includes(v);
}

export type ScaleKey = "energy" | "mood" | "drive" | "productivity";

export const SCALE_INFO: Record<ScaleKey, { label: string; hint: string; low: string; high: string }> = {
  energy: { label: "Энергия", hint: "сколько сил в теле", low: "нет сил", high: "сил полно" },
  mood: { label: "Настроение", hint: "", low: "плохое", high: "отличное" },
  drive: { label: "Драйв", hint: "желание действовать", low: "ничего не хочется", high: "горы сверну" },
  productivity: { label: "Продуктивность", hint: "как прошёл день по делам", low: "почти ничего", high: "очень продуктивно" },
};

/** From this local hour the card asks about the day that is ending (and tomorrow's main task). */
export const EVENING_HOUR = 17;

export const GOAL_MAX = 140;

/** One line of text for a goal: trimmed, single spaces, at most GOAL_MAX characters (null when empty). */
export function cleanGoal(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const t = text.replace(/\s+/g, " ").trim().slice(0, GOAL_MAX).trim();
  return t || null;
}

export type CheckinDay = "yesterday" | "today" | "tomorrow";

export function dateOf(day: CheckinDay, today: string): string {
  return day === "today" ? today : addDays(today, day === "yesterday" ? -1 : 1);
}

/** What can be written for each day: the day before only gets its evening answers, tomorrow only its main task. */
export const ALLOWED: Record<CheckinDay, { scales: ScaleKey[]; goal: boolean; status: boolean }> = {
  yesterday: { scales: ["productivity"], goal: false, status: true },
  today: { scales: ["energy", "mood", "drive", "productivity"], goal: true, status: true },
  tomorrow: { scales: [], goal: true, status: false },
};

export interface CheckinRow {
  date: string;
  energy?: number | null;
  mood?: number | null;
  focus?: number | null;
  drive?: number | null;
  productivity?: number | null;
  goal?: string | null;
  goal_status?: string | null;
  note?: string | null;
}

/** A rating or a note: what earns the check-in points (a main task set the evening before does not). */
export function isCheckedIn(c: Partial<CheckinRow> | null | undefined): boolean {
  if (!c) return false;
  return [c.energy, c.mood, c.focus, c.drive, c.productivity].some((v) => v != null) || (c.note ?? "").trim() !== "";
}

export type EveningBlock =
  /** After EVENING_HOUR: today's result and tomorrow's main task. */
  | { kind: "today" }
  /** In the morning: yesterday's result is still missing. */
  | { kind: "yesterday"; goal: string | null }
  /** Nothing to ask yet: a quiet hint that the evening part comes later. */
  | { kind: "later" };

/**
 * Which second half the card shows. The day before is asked about only when that day had a
 * check-in or a main task (someone who uses the card) and its productivity is still empty.
 */
export function eveningBlock(hour: number, yesterday: Partial<CheckinRow> | null): EveningBlock {
  if (hour >= EVENING_HOUR) return { kind: "today" };
  const used = yesterday && (isCheckedIn(yesterday) || Boolean(yesterday.goal));
  if (used && yesterday!.productivity == null) return { kind: "yesterday", goal: yesterday!.goal ?? null };
  return { kind: "later" };
}

/** The Monday of this week or of the previous one. */
export function weekOfGoal(which: "this" | "last", today: string): string {
  const w = weekStart(today);
  return which === "this" ? w : addDays(w, -7);
}
