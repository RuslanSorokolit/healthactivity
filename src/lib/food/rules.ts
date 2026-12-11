/** Pure helpers for the food diary (no I/O), shared by the server and tests. */

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const MEAL_LABEL: Record<MealType, string> = { breakfast: "Завтрак", lunch: "Обед", dinner: "Ужин", snack: "Перекус" };

export function isMealType(v: unknown): v is MealType {
  return typeof v === "string" && (MEAL_TYPES as readonly string[]).includes(v);
}

export function mealTypeByHour(hour: number): MealType {
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 21) return "dinner";
  return "snack";
}

/** Portion buttons under a meal: "ate half", "a bit more" and so on. */
export const PORTION_FACTORS = [
  { factor: 0.5, label: "½" },
  { factor: 0.75, label: "¾" },
  { factor: 1.25, label: "×1¼" },
  { factor: 1.5, label: "×1½" },
  { factor: 2, label: "×2" },
] as const;

export function isPortionFactor(v: number): boolean {
  return PORTION_FACTORS.some((p) => p.factor === v);
}

/** Grams after scaling a portion, rounded to whole grams (never below 1 g). */
export function scaleGrams(grams: number, factor: number): number {
  return Math.max(1, Math.round(grams * factor));
}

/** A meal analysis that never came back (the function stopped) is shown as failed. */
export const ANALYSIS_STALE_MS = 4 * 60_000;

export function effectiveStatus(status: string, updatedAt: string | null | undefined, now: number): string {
  if (status !== "analyzing" || !updatedAt) return status;
  return now - Date.parse(updatedAt) > ANALYSIS_STALE_MS ? "stale" : status;
}

export interface RecentMeal {
  id: string;
  title: string | null;
  kcal: number;
  local_date: string;
  eaten_at: string;
}

/**
 * Meals worth repeating with one tap: the latest copy of each distinct dish (by title),
 * newest first. Dishes already logged on `date` are left out.
 */
export function repeatCandidates(meals: RecentMeal[], date: string, limit = 8): RecentMeal[] {
  const key = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
  const onDate = new Set(meals.filter((m) => m.local_date === date && m.title).map((m) => key(m.title!)));
  const seen = new Set<string>();
  const out: RecentMeal[] = [];
  for (const m of [...meals].sort((a, b) => (a.eaten_at < b.eaten_at ? 1 : -1))) {
    if (!m.title || m.kcal <= 0) continue;
    const k = key(m.title);
    if (seen.has(k) || onDate.has(k)) continue;
    seen.add(k);
    out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}

export interface DayFood {
  kcal_target: number | null;
  protein_target: number | null;
  eaten_kcal: number;
  eaten_protein: number;
  meals_before: number;
}

/** The lines about the day that Claude reads with a photo, so the tip fits the person's day. */
export function dayContextLines(d: DayFood): string[] {
  const lines: string[] = [];
  if (d.kcal_target || d.protein_target) {
    const parts = [d.kcal_target ? `${Math.round(d.kcal_target)} ккал` : null, d.protein_target ? `белок ${Math.round(d.protein_target)} г` : null].filter(Boolean);
    lines.push(`Цель на день: ${parts.join(", ")}.`);
  } else {
    lines.push("Цели по калориям на день пока нет.");
  }
  lines.push(
    d.meals_before
      ? `До этого приёма за день съедено: ${Math.round(d.eaten_kcal)} ккал, белок ${Math.round(d.eaten_protein)} г (приёмов: ${d.meals_before}).`
      : "Это первый записанный приём пищи за день.",
  );
  return lines;
}
