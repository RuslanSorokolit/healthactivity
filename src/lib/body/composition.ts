/**
 * Body composition from smart scales (fat %, muscle, visceral fat, water, BMR…): loading, simple
 * norms, 30-day changes and the block the advice sees. Pure helpers except loadComposition.
 *
 * Bioimpedance scales are rough for one reading (±3–5 percentage points of fat) but fairly
 * consistent day to day, so the app talks about trends (fat mass vs muscle while losing weight)
 * rather than single numbers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../utils/dates";

export interface CompositionPoint {
  id: string;
  source: string;
  date: string;
  measured_at: string;
  weight_kg: number;
  body_fat_pct: number | null;
  muscle_mass_kg: number | null;
  bmi: number | null;
  body_water_pct: number | null;
  visceral_fat: number | null;
  bmr_kcal: number | null;
  bone_mass_kg: number | null;
  protein_pct: number | null;
  skeletal_muscle_kg: number | null;
  metabolic_age: number | null;
  body_score: number | null;
}

const COLS =
  "id, source, date, measured_at, weight_kg, body_fat_pct, muscle_mass_kg, bmi, body_water_pct, visceral_fat, bmr_kcal, bone_mass_kg, protein_pct, skeletal_muscle_kg, metabolic_age, body_score";

const n = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Weighings with a scale analysis (body fat at least), oldest first. */
export async function loadComposition(db: SupabaseClient, userId: string, from: string, to: string): Promise<CompositionPoint[]> {
  const { data, error } = await db
    .from("body_measurements")
    .select(COLS)
    .eq("user_id", userId)
    .gte("date", from)
    .lte("date", to)
    .not("weight_kg", "is", null)
    .not("body_fat_pct", "is", null)
    .order("measured_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(`body_measurements: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: String(r.id),
    source: String(r.source),
    date: String(r.date),
    measured_at: String(r.measured_at),
    weight_kg: Number(r.weight_kg),
    body_fat_pct: n(r.body_fat_pct),
    muscle_mass_kg: n(r.muscle_mass_kg),
    bmi: n(r.bmi),
    body_water_pct: n(r.body_water_pct),
    visceral_fat: n(r.visceral_fat),
    bmr_kcal: n(r.bmr_kcal),
    bone_mass_kg: n(r.bone_mass_kg),
    protein_pct: n(r.protein_pct),
    skeletal_muscle_kg: n(r.skeletal_muscle_kg),
    metabolic_age: n(r.metabolic_age),
    body_score: n(r.body_score),
  }));
}

export type Zone = "low" | "normal" | "high" | "very_high";

/**
 * Healthy body-fat ranges by sex and age (Gallagher et al. 2000, the ranges most scale apps use):
 * [lower bound of normal, upper bound of normal, start of "very high"].
 */
export function fatRange(sex: string | null | undefined, age: number | null | undefined): [number, number, number] | null {
  if (sex !== "male" && sex !== "female") return null;
  const a = age ?? 35;
  if (sex === "male") return a < 40 ? [8, 20, 25] : a < 60 ? [11, 22, 28] : [13, 25, 30];
  return a < 40 ? [21, 33, 39] : a < 60 ? [23, 34, 40] : [24, 36, 42];
}

export function fatZone(pct: number | null, sex: string | null | undefined, age: number | null | undefined): Zone | null {
  const r = fatRange(sex, age);
  if (pct == null || !r) return null;
  return pct < r[0] ? "low" : pct <= r[1] ? "normal" : pct < r[2] ? "high" : "very_high";
}

/** Visceral fat rating of Xiaomi / Tanita scales: 1–9 normal, 10–14 high, 15+ very high. */
export function visceralZone(v: number | null): Zone | null {
  if (v == null) return null;
  return v < 10 ? "normal" : v < 15 ? "high" : "very_high";
}

/** Body water: about 50–65% for men and 45–60% for women counts as normal on these scales. */
export function waterZone(pct: number | null, sex: string | null | undefined): Zone | null {
  if (pct == null || (sex !== "male" && sex !== "female")) return null;
  const [lo, hi] = sex === "male" ? [50, 65] : [45, 60];
  return pct < lo ? "low" : pct <= hi ? "normal" : "high";
}

export const ZONE_LABEL: Record<Zone, string> = { low: "ниже нормы", normal: "норма", high: "выше нормы", very_high: "намного выше нормы" };

const fatKg = (p: CompositionPoint) => (p.body_fat_pct != null ? (p.weight_kg * p.body_fat_pct) / 100 : null);
const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

/** Average of the weighings in the last `days` days ending at `end` (smooths daily noise). */
function windowAvg(points: CompositionPoint[], end: string, days: number, pick: (p: CompositionPoint) => number | null): number | null {
  const from = addDays(end, -(days - 1));
  const vals = points.filter((p) => p.date >= from && p.date <= end).map(pick).filter((v): v is number => v != null);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

export interface CompositionChange {
  days: number;
  weight_kg: number | null;
  fat_kg: number | null;
  fat_pct: number | null;
  muscle_kg: number | null;
}

/**
 * Change over `days` days: the last week's average against the week ending `days` days earlier.
 * Null when one of the two windows has no weighing.
 */
export function compositionChange(points: CompositionPoint[], today: string, days = 30): CompositionChange | null {
  const prevEnd = addDays(today, -days);
  const diff = (pick: (p: CompositionPoint) => number | null) => {
    const now = windowAvg(points, today, 7, pick);
    const before = windowAvg(points, prevEnd, 7, pick);
    return now != null && before != null ? r1(now - before) : null;
  };
  const weight = diff((p) => p.weight_kg);
  if (weight == null) return null;
  return { days, weight_kg: weight, fat_kg: diff(fatKg), fat_pct: diff((p) => p.body_fat_pct), muscle_kg: diff((p) => p.muscle_mass_kg) };
}

/** The scale's own reading (with the full analysis) beats a copy that went through another app. */
const richness = (p: { source: string; body_fat_pct: number | null }) => (p.source === "xiaomi" ? 2 : 0) + (p.body_fat_pct != null ? 1 : 0);

/** Two readings from one device or app this close together: the later corrects the earlier. */
const CORRECTION_MS = 10 * 60_000;

/**
 * Hides the same weighing arriving twice (the scale app also writes it to Apple Health or Garmin):
 * within 15 minutes and 0.3 kg, the reading with the scale analysis wins. Within 10 minutes from
 * the same source, the later reading replaces the earlier: a typo fixed in Garmin Connect
 * (88 kg, then 94 kg a minute later) or stepping on the scale again. Entries made in this app
 * stay, since the person can delete them.
 */
export function dedupeWeighings<T extends { source: string; measured_at: string; weight_kg: number; body_fat_pct: number | null }>(points: T[]): T[] {
  const sorted = [...points].sort((a, b) => a.measured_at.localeCompare(b.measured_at));
  const keep: T[] = [];
  for (const p of sorted) {
    let fixed = -1;
    for (let i = keep.length - 1; i >= 0 && fixed < 0; i--) {
      const k = keep[i];
      if (p.source !== "manual" && k.source === p.source && Date.parse(p.measured_at) - Date.parse(k.measured_at) <= CORRECTION_MS) fixed = i;
    }
    if (fixed >= 0) {
      keep[fixed] = p;
      continue;
    }
    const twin = keep.findIndex(
      (k) => k.source !== p.source && k.source !== "manual" && p.source !== "manual" && Math.abs(Date.parse(k.measured_at) - Date.parse(p.measured_at)) <= 15 * 60_000 && Math.abs(k.weight_kg - p.weight_kg) <= 0.3,
    );
    if (twin < 0) keep.push(p);
    else if (richness(p) > richness(keep[twin])) keep[twin] = p;
  }
  return keep;
}

/** The advice block: latest analysis, zones and the 30-day change (null without scale data). */
export function compositionForPrompt(points: CompositionPoint[], today: string, sex: string | null | undefined, age: number | null | undefined) {
  const latest = points.at(-1);
  if (!latest || latest.date < addDays(today, -45)) return null;
  const change = compositionChange(points, today, 30);
  return {
    date: latest.date,
    days_ago: Math.round((Date.parse(today) - Date.parse(latest.date)) / 86_400_000),
    weight_kg: latest.weight_kg,
    fat_pct: latest.body_fat_pct,
    fat_kg: r1(fatKg(latest)),
    fat_zone: fatZone(latest.body_fat_pct, sex, age),
    muscle_kg: latest.muscle_mass_kg,
    skeletal_muscle_kg: latest.skeletal_muscle_kg,
    visceral_fat: latest.visceral_fat,
    visceral_zone: visceralZone(latest.visceral_fat),
    water_pct: latest.body_water_pct,
    protein_pct: latest.protein_pct,
    bmr_kcal_scale: latest.bmr_kcal,
    metabolic_age_scale: latest.metabolic_age,
    change_30d: change,
    weighings_30d: points.filter((p) => p.date > addDays(today, -30)).length,
  };
}
