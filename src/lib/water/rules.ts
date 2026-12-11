/**
 * Water and other drinks: pure helpers for the pages, the advice and the imports.
 * Built on:
 * - EFSA adequate intake of total water: women 2.0 L, men 2.5 L a day, about 20% of it from
 *   food, so about 1.6 / 2.0 L from drinks in a temperate climate.
 * - Heat, humidity and exercise raise sweat losses a lot (ACSM: drink to avoid losing more
 *   than ~2% of body weight; roughly 0.5–1 L per hour of training, more in the tropics).
 * - Beverage hydration index (Maughan 2016): tea, coffee, milk and juice hydrate about as well
 *   as water, so every non-alcoholic drink counts towards fluid. Alcohol is logged separately.
 * - Caffeine (EFSA 2015): up to 400 mg a day and 200 mg at once is safe for healthy adults;
 *   it stays in the body for hours, so late cups cut sleep.
 * - Free sugars (WHO): under 50 g a day, better under 25 g; sweet drinks are the biggest source.
 */
import { localHour } from "../utils/dates";
import { clamp, round } from "../utils/num";

export const WATER_KINDS = {
  water: { label: "Вода", emoji: "💧", volume_ml: 250, caffeine100: 0, kcal100: 0, sugar100: 0 },
  sparkling: { label: "Газированная вода", emoji: "🫧", volume_ml: 330, caffeine100: 0, kcal100: 0, sugar100: 0 },
  tea: { label: "Чай", emoji: "🍵", volume_ml: 250, caffeine100: 20, kcal100: 1, sugar100: 0 },
  tea_milk: { label: "Чай с молоком", emoji: "🧋", volume_ml: 250, caffeine100: 16, kcal100: 60, sugar100: 8 },
  coffee: { label: "Кофе", emoji: "☕", volume_ml: 200, caffeine100: 40, kcal100: 2, sugar100: 0 },
  coffee_milk: { label: "Кофе с молоком", emoji: "☕", volume_ml: 250, caffeine100: 30, kcal100: 50, sugar100: 6 },
  cocoa: { label: "Какао, Milo", emoji: "🍫", volume_ml: 250, caffeine100: 2, kcal100: 60, sugar100: 7 },
  juice: { label: "Сок", emoji: "🧃", volume_ml: 250, caffeine100: 0, kcal100: 45, sugar100: 9 },
  soda: { label: "Сладкая газировка", emoji: "🥤", volume_ml: 330, caffeine100: 0, kcal100: 42, sugar100: 10.6 },
  energy: { label: "Энергетик", emoji: "⚡", volume_ml: 250, caffeine100: 32, kcal100: 45, sugar100: 11 },
  sports: { label: "Изотоник", emoji: "🏃", volume_ml: 500, caffeine100: 0, kcal100: 25, sugar100: 6 },
  milk: { label: "Молоко", emoji: "🥛", volume_ml: 250, caffeine100: 0, kcal100: 55, sugar100: 0 },
  coconut: { label: "Кокосовая вода", emoji: "🥥", volume_ml: 300, caffeine100: 0, kcal100: 19, sugar100: 5 },
  other: { label: "Другое", emoji: "🥤", volume_ml: 250, caffeine100: 0, kcal100: 0, sugar100: 0 },
} as const;

export type WaterKind = keyof typeof WATER_KINDS;
export const WATER_KIND_KEYS = Object.keys(WATER_KINDS) as WaterKind[];

export function isWaterKind(v: unknown): v is WaterKind {
  return typeof v === "string" && v in WATER_KINDS;
}

/** One-tap buttons (the first two are also on «Сегодня»). */
export const WATER_PRESETS: Array<{ key: string; kind: WaterKind; label: string; volume_ml: number }> = [
  { key: "glass", kind: "water", label: "Стакан 250 мл", volume_ml: 250 },
  { key: "bottle", kind: "water", label: "Бутылка 0,5", volume_ml: 500 },
  { key: "coffee", kind: "coffee", label: "Кофе", volume_ml: 200 },
  { key: "coffee_milk", kind: "coffee_milk", label: "Кофе с молоком", volume_ml: 250 },
  { key: "tea", kind: "tea", label: "Чай", volume_ml: 250 },
  { key: "tea_milk", kind: "tea_milk", label: "Чай с молоком", volume_ml: 250 },
];

/** Caffeine, energy and free sugars of a drink. */
export function drinkFacts(kind: WaterKind, volumeMl: number) {
  const k = WATER_KINDS[kind];
  const f = volumeMl / 100;
  return { caffeine_mg: Math.round(k.caffeine100 * f), kcal: Math.round(k.kcal100 * f), sugar_g: round(k.sugar100 * f, 1) };
}

// Time zones with a hot and humid climate all year (the person is not asked about it).
const HOT_ZONES = new Set([
  "Asia/Kuala_Lumpur", "Asia/Kuching", "Asia/Singapore", "Asia/Bangkok", "Asia/Jakarta", "Asia/Pontianak", "Asia/Makassar", "Asia/Jayapura",
  "Asia/Manila", "Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Phnom_Penh", "Asia/Vientiane", "Asia/Yangon", "Asia/Rangoon", "Asia/Brunei",
  "Asia/Colombo", "Asia/Dhaka", "Asia/Kolkata", "Asia/Calcutta", "Asia/Dubai", "Asia/Qatar", "Asia/Bahrain", "Asia/Muscat", "Asia/Riyadh",
  "Indian/Maldives", "Australia/Darwin", "Pacific/Guam", "Pacific/Fiji", "Africa/Lagos", "Africa/Accra", "Africa/Abidjan", "Africa/Dakar",
  "Africa/Nairobi", "Africa/Dar_es_Salaam", "America/Panama", "America/Bogota", "America/Caracas", "America/Guayaquil", "America/Belem",
  "America/Fortaleza", "America/Recife", "America/Manaus", "America/Cancun", "America/Santo_Domingo", "America/Puerto_Rico", "America/Jamaica",
]);

export function hotClimate(timeZone: string | null | undefined): boolean {
  return Boolean(timeZone && HOT_ZONES.has(timeZone));
}

export interface WaterTargetInput {
  sex: string | null | undefined;
  weightKg: number | null | undefined;
  hot: boolean;
  /** Minutes of workouts that day (so far). */
  workoutMin: number;
  /** Standard drinks of alcohol the evening before. */
  alcoholLastNight: number;
}

export interface WaterTarget {
  ml: number;
  parts: Array<{ label: string; ml: number }>;
}

/** How much to drink in a day (drinks only; food adds about a fifth on top). */
export function waterTarget(i: WaterTargetInput): WaterTarget {
  const female = i.sex === "female";
  const male = i.sex === "male";
  const ref = female ? 60 : male ? 70 : 65;
  const baseL = female ? 1600 : male ? 2000 : 1800;
  const scale = i.weightKg && i.weightKg > 30 && i.weightKg < 300 ? clamp(i.weightKg / ref, 0.85, 1.3) : 1;
  const r50 = (v: number) => Math.round(v / 50) * 50;
  const parts: WaterTarget["parts"] = [{ label: i.weightKg ? `норма для вашего веса (${Math.round(i.weightKg)} кг)` : "базовая норма", ml: r50(baseL * scale) }];
  if (i.hot) parts.push({ label: "жара и влажность", ml: 500 });
  if (i.workoutMin >= 10) parts.push({ label: `тренировки (${Math.round(i.workoutMin)} мин)`, ml: r50(Math.min(2000, i.workoutMin * (i.hot ? 13 : 10))) });
  if (i.alcoholLastNight >= 2) parts.push({ label: "после алкоголя", ml: r50(Math.min(500, i.alcoholLastNight * 100)) });
  return { ml: Math.min(5000, parts.reduce((s, p) => s + p.ml, 0)), parts };
}

export interface WaterRow {
  date: string;
  logged_at: string;
  kind: WaterKind;
  volume_ml: number;
  caffeine_mg: number;
  kcal: number;
  sugar_g: number;
  source?: string;
}

export interface WaterDay {
  ml: number;
  caffeine_mg: number;
  /** Caffeine after 14:00 local (it keeps working for hours and cuts sleep). */
  caffeine_late_mg: number;
  kcal: number;
  sugar_g: number;
  count: number;
}

export function waterDay(rows: WaterRow[], date: string, timeZone: string): WaterDay {
  const day = rows.filter((r) => r.date === date);
  return {
    ml: day.reduce((s, r) => s + r.volume_ml, 0),
    caffeine_mg: day.reduce((s, r) => s + r.caffeine_mg, 0),
    caffeine_late_mg: day.filter((r) => r.source !== "apple" && localHour(timeZone, new Date(r.logged_at)) >= 14).reduce((s, r) => s + r.caffeine_mg, 0),
    kcal: day.reduce((s, r) => s + r.kcal, 0),
    sugar_g: round(day.reduce((s, r) => s + Number(r.sugar_g), 0), 0),
    count: day.length,
  };
}

/**
 * Where the person should be by now: most drinking happens between 7:00 and 21:00.
 * Returns a short nudge when clearly behind, else null.
 */
export function paceHint(ml: number, target: number, hour: number): string | null {
  if (hour < 11 || hour >= 22 || target <= 0) return null;
  const expected = target * clamp((hour - 7) / 14, 0, 1);
  const behind = expected - ml;
  if (behind < 400 || ml >= target) return null;
  const glasses = Math.min(3, Math.max(1, Math.round(behind / 250 / 2)));
  // A rough pace, so a round number: «около 1,1 л», not «1,07 л».
  return `К этому часу обычно выпито около ${litres(Math.round(expected / 100) * 100)} л. Выпейте ${glasses === 1 ? "стакан" : `${glasses} стакана`} воды сейчас, а не всё вечером.`;
}

/** 1250 → "1,25"; 1200 → "1,2"; 2000 → "2". */
export function litres(ml: number): string {
  return String(round(ml / 1000, 2)).replace(".", ",");
}

/** Compact block for the morning advice. */
export function waterForPrompt(input: {
  rows: WaterRow[];
  today: string;
  yesterday: string;
  timeZone: string;
  target: WaterTarget;
  yesterdayTarget: number;
  hot: boolean;
  dates7: string[];
}) {
  const { rows, today, yesterday, timeZone, target } = input;
  const logging = rows.length > 0;
  if (!logging) return { logging: false, target_ml: target.ml, hot_climate: input.hot || undefined };
  const t = waterDay(rows, today, timeZone);
  const y = waterDay(rows, yesterday, timeZone);
  const week = input.dates7.map((d) => waterDay(rows, d, timeZone)).filter((d) => d.count > 0);
  return {
    logging: true,
    target_ml: target.ml,
    target_parts: target.parts.map((p) => `${p.label}: ${p.ml} мл`),
    today_so_far_ml: t.ml,
    yesterday_ml: y.count ? y.ml : null,
    yesterday_target_ml: input.yesterdayTarget,
    avg_7d_ml: week.length ? Math.round(week.reduce((s, d) => s + d.ml, 0) / week.length) : null,
    days_logged_7d: week.length,
    caffeine_mg_yesterday: y.caffeine_mg || undefined,
    caffeine_after_14_yesterday_mg: y.caffeine_late_mg || undefined,
    sweet_drinks_yesterday: y.sugar_g >= 10 ? { kcal: y.kcal, free_sugar_g: y.sugar_g } : undefined,
    hot_climate: input.hot || undefined,
  };
}
