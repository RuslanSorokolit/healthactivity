/**
 * Periods of the Trends screen: a week and a month day by day, 3 months by weeks, a year by months.
 * Pure date math, shared by the page and the tests.
 */
import { addDays, daysBetween, weekStart } from "../utils/dates";
import { mean } from "../utils/num";

export const PERIOD_KEYS = ["week", "month", "quarter", "year"] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];
export type Bucket = "day" | "week" | "month";

export const PERIOD_LABELS: Record<PeriodKey, string> = { week: "Неделя", month: "Месяц", quarter: "3 месяца", year: "Год" };

export interface Window {
  from: string;
  to: string;
}

export interface Period {
  key: PeriodKey;
  bucket: Bucket;
  /** First day shown on the charts. */
  start: string;
  /** Today. */
  end: string;
  /** The equal stretch just before, for "compared with last week"; null for the year. */
  prev: Window | null;
}

/** ?period=week|month|quarter|year; old links with ?range=7|28|90 still work. Default: month. */
export function parsePeriod(period: unknown, range?: unknown): PeriodKey {
  if (typeof period === "string" && (PERIOD_KEYS as readonly string[]).includes(period)) return period as PeriodKey;
  const r = Number(range);
  if (r === 7) return "week";
  if (r === 90) return "quarter";
  return "month";
}

export function firstOfMonth(iso: string, monthsBack = 0): string {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - monthsBack);
  return d.toISOString().slice(0, 10);
}

function lastOfMonth(iso: string): string {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

export function periodFor(key: PeriodKey, today: string): Period {
  const before = (start: string): Window => {
    const len = daysBetween(start, today) + 1;
    return { from: addDays(start, -len), to: addDays(start, -1) };
  };
  switch (key) {
    case "week": {
      const start = addDays(today, -6);
      return { key, bucket: "day", start, end: today, prev: before(start) };
    }
    case "month": {
      const start = addDays(today, -29);
      return { key, bucket: "day", start, end: today, prev: before(start) };
    }
    case "quarter": {
      // 13 whole weeks, Monday to Sunday; the current one may be partial.
      const start = addDays(weekStart(today), -12 * 7);
      return { key, bucket: "week", start, end: today, prev: before(start) };
    }
    case "year": {
      // 12 calendar months, the current one partial.
      return { key, bucket: "month", start: firstOfMonth(today, 11), end: today, prev: null };
    }
  }
}

const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS_TICK = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS_FULL = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

const dayOf = (iso: string) => Number(iso.slice(8, 10));
const monthOf = (iso: string) => Number(iso.slice(5, 7)) - 1;

export interface Span extends Window {
  /** Tooltip title, e.g. "2–8 дек" or "декабрь 2026". */
  label?: string;
  /** Axis label, e.g. "2 дек" or "дек". */
  tick?: string;
}

/** The chart's points: one per day, week or month, each covering [from, to] (clipped to the period). */
export function spans(p: Period): Span[] {
  const out: Span[] = [];
  if (p.bucket === "day") {
    for (let d = p.start; d <= p.end; d = addDays(d, 1)) out.push({ from: d, to: d });
    return out;
  }
  if (p.bucket === "week") {
    for (let d = p.start; d <= p.end; d = addDays(d, 7)) {
      const to = addDays(d, 6) < p.end ? addDays(d, 6) : p.end;
      const sameMonth = monthOf(d) === monthOf(to);
      const label = sameMonth
        ? `${dayOf(d)}–${dayOf(to)} ${MONTHS_SHORT[monthOf(to)]}`
        : `${dayOf(d)} ${MONTHS_SHORT[monthOf(d)]} – ${dayOf(to)} ${MONTHS_SHORT[monthOf(to)]}`;
      out.push({ from: d, to, label: d === to ? `${dayOf(d)} ${MONTHS_SHORT[monthOf(d)]}` : label, tick: `${dayOf(d)} ${MONTHS_SHORT[monthOf(d)]}` });
    }
    return out;
  }
  for (let d = p.start; d <= p.end; d = firstOfMonth(addDays(lastOfMonth(d), 1))) {
    const last = lastOfMonth(d);
    out.push({
      from: d,
      to: last < p.end ? last : p.end,
      label: `${MONTHS_FULL[monthOf(d)]} ${d.slice(0, 4)}`,
      tick: monthOf(d) === 0 ? `${MONTHS_TICK[0]} ${d.slice(2, 4)}` : MONTHS_TICK[monthOf(d)],
    });
  }
  return out;
}

export interface AggPoint {
  date: string;
  value: number | null;
  label?: string;
  tick?: string;
}

/**
 * Average of the days that have a value, per span. With `zeroFill`, days without a value count as 0
 * (training load: a rest day is a real zero), but only days up to today.
 */
export function aggregate(spansList: Span[], valueOf: (date: string) => number | null | undefined, opts: { zeroFill?: boolean } = {}): AggPoint[] {
  return spansList.map((s) => {
    const vals: number[] = [];
    for (let d = s.from; d <= s.to; d = addDays(d, 1)) {
      const v = valueOf(d);
      if (v != null && Number.isFinite(v)) vals.push(v);
      else if (opts.zeroFill) vals.push(0);
    }
    return { date: s.from, value: mean(vals), label: s.label, tick: s.tick };
  });
}

/** Values of the days in a window that have one. */
export function valuesIn(w: Window, valueOf: (date: string) => number | null | undefined): number[] {
  const out: number[] = [];
  for (let d = w.from; d <= w.to; d = addDays(d, 1)) {
    const v = valueOf(d);
    if (v != null && Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** "2–8 дек", "28 ноя – 4 дек" for a window. */
export function windowLabel(w: Window): string {
  if (w.from === w.to) return `${dayOf(w.from)} ${MONTHS_SHORT[monthOf(w.from)]}`;
  return monthOf(w.from) === monthOf(w.to)
    ? `${dayOf(w.from)}–${dayOf(w.to)} ${MONTHS_SHORT[monthOf(w.to)]}`
    : `${dayOf(w.from)} ${MONTHS_SHORT[monthOf(w.from)]} – ${dayOf(w.to)} ${MONTHS_SHORT[monthOf(w.to)]}`;
}
