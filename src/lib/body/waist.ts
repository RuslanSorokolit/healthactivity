/**
 * Waist circumference: the most reliable home measure of visceral fat (the fat around the organs).
 * Scales only estimate visceral fat from body fat %, a tape measure sees the belly itself.
 *
 * Norm: waist under half the height (NICE 2022: waist-to-height ratio 0.4–0.49 healthy, 0.5–0.59
 * increased risk, 0.6+ high), the same rule body age uses. Without a height: WHO cut-offs
 * (men 94 / 102 cm, women 80 / 88 cm). Pure helpers except loadWaist.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, daysBetween } from "../utils/dates";
import { changeSince, dec, gauge, type Gauge } from "./composition";

export interface WaistPoint {
  id: string;
  source: string;
  date: string;
  measured_at: string;
  waist_cm: number;
  /** Set when the waist was written together with a weight (the weight form). */
  weight_kg: number | null;
}

/** Waist measurements (with or without a weight), oldest first. */
export async function loadWaist(db: SupabaseClient, userId: string, from: string, to: string): Promise<WaistPoint[]> {
  const { data, error } = await db
    .from("body_measurements")
    .select("id, source, date, measured_at, waist_cm, weight_kg")
    .eq("user_id", userId)
    .gte("date", from)
    .lte("date", to)
    .not("waist_cm", "is", null)
    .order("measured_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(`body_measurements (waist): ${error.message}`);
  return (data ?? []).map((r) => ({
    id: String(r.id),
    source: String(r.source),
    date: String(r.date),
    measured_at: String(r.measured_at),
    waist_cm: Number(r.waist_cm),
    weight_kg: r.weight_kg != null ? Number(r.weight_kg) : null,
  }));
}

/** One waist a day (the last measurement of the day), oldest first. */
export function dailyWaist(points: WaistPoint[]): Array<{ date: string; value: number }> {
  const byDay = new Map<string, number>();
  for (const p of [...points].sort((a, b) => a.measured_at.localeCompare(b.measured_at))) byDay.set(p.date, p.waist_cm);
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
}

export interface WaistNorm {
  /** Up to this is the norm; from `high` on it is far above. */
  max: number;
  high: number;
  by: "height" | "sex";
}

export function waistNorm(sex: string | null | undefined, heightCm: number | string | null | undefined): WaistNorm | null {
  const h = Number(heightCm);
  if (heightCm != null && Number.isFinite(h) && h >= 120 && h <= 230) return { max: Math.round(h * 0.5), high: Math.round(h * 0.6), by: "height" };
  if (sex === "male") return { max: 94, high: 102, by: "sex" };
  if (sex === "female") return { max: 80, high: 88, by: "sex" };
  return null;
}

/** «Норма до 90 см — половина роста». */
export function waistNormText(n: WaistNorm): string {
  return n.by === "height" ? `норма до ${n.max} см — половина роста` : `норма до ${n.max} см`;
}

/** Waist on the same kind of bar as the scale tiles: norm · above · far above. */
export function waistGauge(cm: number | null, sex: string | null | undefined, heightCm: number | string | null | undefined): Gauge | null {
  const n = waistNorm(sex, heightCm);
  if (cm == null || !n) return null;
  const [status, tone] =
    cm <= n.max ? (["в норме", "good"] as const) : cm < n.high ? ([`выше нормы на ${dec(cm - n.max)} см`, "warn"] as const) : ([`намного выше нормы, на ${dec(cm - n.max)} см`, "bad"] as const);
  return gauge(n.max - 15, n.high + 10, [{ to: n.max, tone: "good" }, { to: n.high, tone: "warn" }, { to: Infinity, tone: "bad" }], cm, status, tone, waistNormText(n));
}

/** Measure once a week; after four weeks without a measurement the reminder gives up. */
export const WAIST_EVERY_DAYS = 7;
export const WAIST_REMIND_UNTIL_DAYS = 28;

export interface WaistDue {
  last: { date: string; value: number };
  daysSince: number;
  /** A week or more since the last measurement. */
  due: boolean;
  /** Worth a card on «Сегодня»: due, but not so long ago that the person clearly stopped. */
  remind: boolean;
  /** When the next measurement is due. */
  nextDate: string;
}

export function waistDue(points: WaistPoint[], today: string): WaistDue | null {
  const last = dailyWaist(points).at(-1);
  if (!last) return null;
  const daysSince = Math.max(0, daysBetween(last.date, today));
  const due = daysSince >= WAIST_EVERY_DAYS;
  return { last, daysSince, due, remind: due && daysSince <= WAIST_REMIND_UNTIL_DAYS, nextDate: addDays(last.date, WAIST_EVERY_DAYS) };
}

/** The advice block: latest waist, its zone and the change over a month (null without a measurement in 60 days). */
export function waistForPrompt(points: WaistPoint[], today: string, sex: string | null | undefined, heightCm: number | string | null | undefined) {
  const daily = dailyWaist(points);
  const last = daily.at(-1);
  if (!last || last.date < addDays(today, -60)) return null;
  const n = waistNorm(sex, heightCm);
  const change = changeSince(daily, today, 30);
  return {
    cm: last.value,
    days_ago: Math.max(0, daysBetween(last.date, today)),
    norm_max_cm: n?.max ?? null,
    zone: n ? (last.value <= n.max ? "normal" : last.value < n.high ? "high" : "very_high") : null,
    change_cm: change ? Math.round((change.now - change.before) * 10) / 10 : null,
    change_days: change ? Math.max(0, daysBetween(change.beforeDate, last.date)) : null,
    measurements_60d: daily.filter((p) => p.date >= addDays(today, -60)).length,
  };
}
