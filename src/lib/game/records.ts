/** Personal bests, computed from the stored daily facts. */
import { addDays, weekStart } from "../utils/dates";
import type { AwardCategory } from "./awards";
import type { DayFacts, PointsRow } from "./types";

export type RecordKey = "steps" | "active" | "sleep" | "hrv" | "readiness" | "points_day" | "points_week" | "streak" | "distance";
export type RecordFormat = "int" | "minutes" | "ms" | "km" | "days" | "points";

export interface PersonalRecord {
  key: RecordKey;
  label: string;
  value: number;
  /** Day the record was set (week start for the weekly record). */
  date: string;
  format: RecordFormat;
  /** "body" records stay private; the others follow the share settings of their category. */
  category: AwardCategory | "health";
}

interface DailyRecordDef {
  key: RecordKey;
  label: string;
  format: RecordFormat;
  category: PersonalRecord["category"];
  pick: (f: DayFacts, row: PointsRow) => number | null;
  /** Only look back this many days (HRV drifts with fitness and age). */
  windowDays?: number;
}

const DAILY: DailyRecordDef[] = [
  { key: "points_day", label: "Больше всего очков за день", format: "points", category: "general", pick: (_f, r) => (r.points > 0 ? r.points : null) },
  { key: "steps", label: "Больше всего шагов за день", format: "int", category: "steps", pick: (f) => f.steps },
  { key: "active", label: "Больше всего активных минут за день", format: "minutes", category: "workouts", pick: (f) => f.active_min },
  { key: "distance", label: "Самая большая дистанция за день", format: "km", category: "workouts", pick: (f) => (f.workout_km > 0 ? f.workout_km : null) },
  { key: "sleep", label: "Самый длинный сон", format: "minutes", category: "sleep", pick: (f) => f.sleep_min },
  { key: "hrv", label: "Лучший HRV за 90 дней", format: "ms", category: "health", pick: (f) => f.hrv, windowDays: 90 },
  { key: "readiness", label: "Лучшая готовность", format: "int", category: "health", pick: (f) => f.readiness },
];

function bestOf(rows: PointsRow[], def: DailyRecordDef, today: string, until?: string): { value: number; date: string; count: number } | null {
  const from = def.windowDays ? addDays(today, -(def.windowDays - 1)) : "";
  let best: { value: number; date: string } | null = null;
  let count = 0;
  for (const r of rows) {
    if (r.date < from) continue;
    if (until && r.date >= until) break;
    const v = def.pick(r.facts, r);
    if (v == null || !Number.isFinite(v)) continue;
    count += 1;
    if (!best || v > best.value) best = { value: v, date: r.date };
  }
  return best ? { ...best, count } : null;
}

export function personalRecords(rows: PointsRow[], today: string, streak: { best: number; bestDate: string | null }): PersonalRecord[] {
  const out: PersonalRecord[] = [];
  for (const def of DAILY) {
    const b = bestOf(rows, def, today);
    if (b) out.push({ key: def.key, label: def.label, value: b.value, date: b.date, format: def.format, category: def.category });
  }

  const weeks = new Map<string, number>();
  for (const r of rows) weeks.set(weekStart(r.date), (weeks.get(weekStart(r.date)) ?? 0) + r.points);
  let bestWeek: { value: number; date: string } | null = null;
  for (const [date, value] of weeks) if (value > 0 && (!bestWeek || value > bestWeek.value)) bestWeek = { value, date };
  if (bestWeek) out.push({ key: "points_week", label: "Лучшая неделя по очкам", value: bestWeek.value, date: bestWeek.date, format: "points", category: "general" });

  if (streak.best > 0 && streak.bestDate) {
    out.push({ key: "streak", label: "Самая длинная серия", value: streak.best, date: streak.bestDate, format: "days", category: "general" });
  }
  return out;
}

/**
 * Records set in the last two days that beat a best kept over at least 14 earlier
 * days of data: worth a feed post. The first two weeks every day would be a "record".
 */
export function freshRecords(rows: PointsRow[], today: string): Array<PersonalRecord & { previous: number }> {
  const since = addDays(today, -1);
  const out: Array<PersonalRecord & { previous: number }> = [];
  for (const def of DAILY) {
    if (def.category === "health") continue;
    const before = bestOf(rows, def, today, since);
    const now = bestOf(rows, def, today);
    if (!before || !now || before.count < 14) continue;
    if (now.date >= since && now.value > before.value) {
      out.push({ key: def.key, label: def.label, value: now.value, date: now.date, format: def.format, category: def.category, previous: before.value });
    }
  }
  return out;
}
