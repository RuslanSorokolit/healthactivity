/**
 * The «Как дела у всех» table on a group's page: one row per measure, one column per member.
 * Pure: the server fills MemberSnapshot only with what each member shows to this group, and
 * this module still checks the member's choice for every cell (a hidden cell never shows a value).
 * Each member's «today» is their own local day, so a person in another time zone isn't half a day off.
 */
import { PHASES, type Phase } from "../cycle/rules";
import { portions, portionsWord } from "../alcohol/rules";
import { addDays, formatMinutes, plural } from "../utils/dates";
import { fmt, round } from "../utils/num";
import type { GroupShare, ShareKey } from "./share";

export type GroupPeriod = "today" | "week";

export interface MemberDay {
  date: string;
  points?: number;
  goal?: number;
  steps?: number | null;
  active_min?: number | null;
  workouts?: number;
  workout_min?: number;
  sleep_min?: number | null;
  sleep_score?: number | null;
  readiness?: number | null;
  /** The night hasn't arrived yet, so the score is counted from the pulse only. */
  readiness_preliminary?: boolean;
  resting_hr?: number | null;
  hrv_ms?: number | null;
  /** Garmin only: the latest value of the day (or the day's high). */
  body_battery?: number | null;
  kcal?: number | null;
  meals?: number;
  water_ml?: number | null;
  /** Standard portions that evening (drinks before 06:00 count for the evening before). */
  alcohol_std?: number | null;
}

export interface MemberSnapshot {
  user_id: string;
  name: string;
  avatar: string | null;
  level: number;
  is_me: boolean;
  /** The member's own local date. */
  today: string;
  share: GroupShare;
  /** Up to 7 days ending on `today`. */
  days: MemberDay[];
  /** Last 30 days of weigh-ins, oldest first. */
  weights: Array<{ date: string; weight_kg: number }>;
  cycle: { phase: Phase; day: number } | null;
}

export type Tone = "good" | "ok" | "low";

export type Cell =
  | { kind: "hidden" }
  | { kind: "empty" }
  | { kind: "value"; text: string; sub?: string; tone?: Tone; best?: boolean; color?: string; n?: number };

export type RowKey =
  | "points"
  | "readiness"
  | "sleep"
  | "steps"
  | "active_min"
  | "workouts"
  | "resting_hr"
  | "hrv"
  | "body_battery"
  | "weight"
  | "food"
  | "water"
  | "alcohol"
  | "cycle";

export interface Row {
  key: RowKey;
  label: string;
  /** Small line under the label (unit or what the number means). */
  hint?: string;
  category: ShareKey | "points";
  cells: Cell[];
}

const EMPTY: Cell = { kind: "empty" };
const HIDDEN: Cell = { kind: "hidden" };

function val(text: string, extra: Omit<Extract<Cell, { kind: "value" }>, "kind" | "text"> = {}): Cell {
  return { kind: "value", text, ...extra };
}

function nums(values: Array<number | null | undefined>): number[] {
  return values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function avg(values: Array<number | null | undefined>): number | null {
  const n = nums(values);
  return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null;
}

function sum(values: Array<number | null | undefined>): number {
  return nums(values).reduce((a, b) => a + b, 0);
}

export function readinessTone(score: number): Tone {
  return score >= 75 ? "good" : score >= 55 ? "ok" : "low";
}

const READINESS_WORD: Record<Tone, string> = { good: "высокая", ok: "средняя", low: "низкая" };

const workoutsWord = (n: number) => plural(n, ["тренировка", "тренировки", "тренировок"]);

function liters(ml: number): string {
  return `${fmt(round(ml / 1000, 1), 1)} л`;
}

/** Days of the period for one member: today only, or the 7 days ending on their today. */
function periodDays(m: MemberSnapshot, period: GroupPeriod): MemberDay[] {
  const from = period === "today" ? m.today : addDays(m.today, -6);
  return m.days.filter((d) => d.date >= from && d.date <= m.today);
}

function dayOf(m: MemberSnapshot, date: string): MemberDay | undefined {
  return m.days.find((d) => d.date === date);
}

type CellFn = (m: MemberSnapshot, period: GroupPeriod) => Cell;

interface RowDef {
  key: RowKey;
  category: ShareKey | "points";
  label: string;
  hint?: (period: GroupPeriod) => string | undefined;
  /** The largest number gets a mark (only when at least two people have a number). */
  best?: boolean;
  only?: GroupPeriod;
  cell: CellFn;
}

const ROWS: RowDef[] = [
  {
    key: "points",
    category: "points",
    label: "Очки усилий",
    hint: (p) => (p === "today" ? "норма дня 100" : "за 7 дней"),
    best: true,
    cell: (m, p) => {
      if (p === "today") {
        const d = dayOf(m, m.today);
        if (d?.points == null) return EMPTY;
        const done = d.points >= (d.goal ?? 100);
        return val(fmt(d.points), { sub: done ? "норма выполнена" : `из ${fmt(d.goal ?? 100)}`, tone: done ? "good" : undefined, n: d.points });
      }
      const ds = periodDays(m, p).filter((d) => d.points != null);
      if (!ds.length) return EMPTY;
      const total = sum(ds.map((d) => d.points));
      const norm = ds.filter((d) => (d.points ?? 0) >= (d.goal ?? 100)).length;
      return val(fmt(total), { sub: `норма ${norm} из 7 дней`, n: total });
    },
  },
  {
    key: "readiness",
    category: "recovery",
    label: "Готовность",
    hint: (p) => (p === "today" ? "из 100" : "в среднем из 100"),
    cell: (m, p) => {
      if (p === "today") {
        const d = dayOf(m, m.today);
        if (d?.readiness == null) return EMPTY;
        const tone = readinessTone(d.readiness);
        return val(String(d.readiness), d.readiness_preliminary ? { sub: "предварительно, без сна" } : { sub: READINESS_WORD[tone], tone, n: d.readiness });
      }
      const a = avg(periodDays(m, p).map((d) => d.readiness));
      if (a == null) return EMPTY;
      const tone = readinessTone(a);
      return val(String(Math.round(a)), { sub: READINESS_WORD[tone], tone, n: a });
    },
  },
  {
    key: "sleep",
    category: "sleep",
    label: "Сон",
    hint: (p) => (p === "today" ? "прошлой ночью" : "в среднем за ночь"),
    cell: (m, p) => {
      if (p === "today") {
        const d = dayOf(m, m.today);
        if (d?.sleep_min == null) return EMPTY;
        const tone: Tone | undefined = d.sleep_min >= 420 ? "good" : d.sleep_min < 360 ? "low" : undefined;
        return val(formatMinutes(d.sleep_min), { sub: d.sleep_score != null ? `оценка ${d.sleep_score}` : undefined, tone, n: d.sleep_min });
      }
      const ds = periodDays(m, p).filter((d) => d.sleep_min != null);
      if (!ds.length) return EMPTY;
      const a = avg(ds.map((d) => d.sleep_min))!;
      const tone: Tone | undefined = a >= 420 ? "good" : a < 360 ? "low" : undefined;
      return val(formatMinutes(Math.round(a)), { sub: `${ds.length} ${plural(ds.length, ["ночь", "ночи", "ночей"])}`, tone, n: a });
    },
  },
  {
    key: "steps",
    category: "activity",
    label: "Шаги",
    hint: (p) => (p === "today" ? "сегодня" : "в среднем за день"),
    best: true,
    cell: (m, p) => {
      if (p === "today") {
        const s = dayOf(m, m.today)?.steps;
        return s == null ? EMPTY : val(fmt(s), { n: s });
      }
      const a = avg(periodDays(m, p).map((d) => d.steps));
      return a == null ? EMPTY : val(fmt(Math.round(a)), { n: a });
    },
  },
  {
    key: "active_min",
    category: "activity",
    label: "Активные минуты",
    hint: (p) => (p === "today" ? "сегодня" : "за 7 дней"),
    best: true,
    cell: (m, p) => {
      const ds = periodDays(m, p).filter((d) => d.active_min != null);
      if (!ds.length) return EMPTY;
      const total = sum(ds.map((d) => d.active_min));
      return val(`${fmt(total)} мин`, { n: total });
    },
  },
  {
    key: "workouts",
    category: "activity",
    label: "Тренировки",
    hint: (p) => (p === "today" ? "сегодня" : "за 7 дней"),
    best: true,
    cell: (m, p) => {
      const ds = periodDays(m, p);
      if (!ds.length) return EMPTY;
      const count = sum(ds.map((d) => d.workouts));
      if (count === 0) return val("нет", { n: 0 });
      const min = sum(ds.map((d) => d.workout_min));
      return val(`${count} ${workoutsWord(count)}`, { sub: min > 0 ? formatMinutes(min) : undefined, n: count });
    },
  },
  {
    key: "resting_hr",
    category: "recovery",
    label: "Пульс покоя",
    hint: (p) => (p === "today" ? "ударов в минуту" : "в среднем, ударов в минуту"),
    cell: (m, p) => {
      const v = p === "today" ? dayOf(m, m.today)?.resting_hr : avg(periodDays(m, p).map((d) => d.resting_hr));
      return v == null ? EMPTY : val(String(Math.round(v)), { n: v });
    },
  },
  {
    key: "hrv",
    category: "recovery",
    label: "HRV",
    hint: (p) => (p === "today" ? "за ночь" : "в среднем"),
    cell: (m, p) => {
      const v = p === "today" ? dayOf(m, m.today)?.hrv_ms : avg(periodDays(m, p).map((d) => d.hrv_ms));
      return v == null ? EMPTY : val(`${Math.round(v)} мс`, { n: v });
    },
  },
  {
    key: "body_battery",
    category: "recovery",
    label: "Body Battery",
    hint: () => "часы Garmin",
    only: "today",
    cell: (m) => {
      const v = dayOf(m, m.today)?.body_battery;
      return v == null ? EMPTY : val(String(v), { n: v });
    },
  },
  {
    key: "weight",
    category: "body",
    label: "Вес",
    hint: (p) => (p === "today" ? "последнее взвешивание" : "изменение за неделю"),
    cell: (m, p) => {
      const last = m.weights.at(-1);
      if (!last) return EMPTY;
      const text = `${fmt(round(last.weight_kg, 1), 1)} кг`;
      if (p === "today") {
        return val(text, { sub: last.date === m.today ? "сегодня" : last.date === addDays(m.today, -1) ? "вчера" : dayMonth(last.date) });
      }
      const start = m.weights.find((w) => w.date >= addDays(m.today, -7));
      if (!start || start === last) return val(text, { sub: "одно взвешивание" });
      const diff = round(last.weight_kg - start.weight_kg, 1);
      return val(text, { sub: diff === 0 ? "без изменений" : `${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff), 1)} кг` });
    },
  },
  {
    key: "food",
    category: "food",
    label: "Еда",
    hint: (p) => (p === "today" ? "сегодня, ккал" : "в среднем за день, ккал"),
    cell: (m, p) => {
      if (p === "today") {
        const d = dayOf(m, m.today);
        if (!d?.kcal) return val("не записано");
        return val(fmt(Math.round(d.kcal)), { sub: d.meals ? `${d.meals} ${plural(d.meals, ["приём", "приёма", "приёмов"])} пищи` : undefined, n: d.kcal });
      }
      const ds = periodDays(m, p).filter((d) => (d.kcal ?? 0) > 0);
      if (!ds.length) return val("не записано");
      return val(fmt(Math.round(avg(ds.map((d) => d.kcal))!)), { sub: `${ds.length} ${plural(ds.length, ["день", "дня", "дней"])} с записями` });
    },
  },
  {
    key: "water",
    category: "food",
    label: "Вода и напитки",
    hint: (p) => (p === "today" ? "сегодня" : "в среднем за день"),
    cell: (m, p) => {
      if (p === "today") {
        const ml = dayOf(m, m.today)?.water_ml;
        return ml ? val(liters(ml), { n: ml }) : val("не записано");
      }
      const a = avg(periodDays(m, p).map((d) => (d.water_ml ? d.water_ml : null)));
      return a == null ? val("не записано") : val(liters(a), { n: a });
    },
  },
  {
    key: "alcohol",
    category: "alcohol",
    label: "Алкоголь",
    hint: (p) => (p === "today" ? "вчера вечером" : "за 7 вечеров"),
    cell: (m, p) => {
      if (p === "today") {
        const y = dayOf(m, addDays(m.today, -1))?.alcohol_std ?? 0;
        const t = dayOf(m, m.today)?.alcohol_std ?? 0;
        if (y <= 0 && t <= 0) return val("не было");
        if (y <= 0) return val(`${portions(t)} ${portionsWord(t)}`, { sub: "сегодня" });
        return val(`${portions(y)} ${portionsWord(y)}`, { sub: t > 0 ? `и сегодня ${portions(t)}` : undefined });
      }
      const ds = m.days.filter((d) => d.date >= addDays(m.today, -7) && d.date <= addDays(m.today, -1) && (d.alcohol_std ?? 0) > 0);
      if (!ds.length) return val("не было");
      const total = round(sum(ds.map((d) => d.alcohol_std)), 1);
      return val(`${portions(total)} ${portionsWord(total)}`, { sub: `${ds.length} ${plural(ds.length, ["вечер", "вечера", "вечеров"])}` });
    },
  },
  {
    key: "cycle",
    category: "cycle",
    label: "Цикл",
    hint: () => "фаза сегодня",
    cell: (m) => {
      if (!m.cycle) return EMPTY;
      const info = PHASES[m.cycle.phase];
      return val(`${info.emoji} ${info.label}`, { sub: `${m.cycle.day}-й день`, color: info.color });
    },
  },
];

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
/** "12 дек" — date only for a table cell (month names are the app's usual short form on charts). */
function dayMonth(iso: string): string {
  const [, mm, dd] = iso.split("-").map(Number);
  return `${dd} ${MONTHS[mm - 1]}`;
}

/** Rows with at least one number; cells in the order of `members`. */
export function buildTable(members: MemberSnapshot[], period: GroupPeriod): Row[] {
  const rows: Row[] = [];
  for (const def of ROWS) {
    if (def.only && def.only !== period) continue;
    const cells = members.map((m) => (def.category !== "points" && !m.share[def.category] ? HIDDEN : def.cell(m, period)));
    // A row nobody can fill (nobody shows it, or no data at all) is left out.
    if (!cells.some((c) => c.kind === "value")) continue;
    // Personal rows (alcohol, cycle) appear only when someone chose to show them, and then
    // the others' cells say nothing rather than «скрыто», so nobody is singled out.
    if (def.category === "alcohol" || def.category === "cycle") {
      for (let i = 0; i < cells.length; i++) if (cells[i].kind === "hidden") cells[i] = EMPTY;
    }
    if (def.best) markBest(cells);
    rows.push({ key: def.key, label: def.label, hint: def.hint?.(period), category: def.category, cells });
  }
  return rows;
}

function markBest(cells: Cell[]) {
  const withN = cells.filter((c): c is Extract<Cell, { kind: "value" }> => c.kind === "value" && typeof c.n === "number");
  if (withN.length < 2) return;
  const max = Math.max(...withN.map((c) => c.n!));
  if (max <= 0) return;
  for (const c of withN) if (c.n === max) c.best = true;
}

/** Whether a member hides everything but the points (for a short note under their name). */
export function hidesAll(share: GroupShare): boolean {
  return !share.activity && !share.sleep && !share.recovery && !share.body && !share.food;
}
