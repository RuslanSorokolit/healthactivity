/**
 * Alcohol log: pure helpers shared by the page, the advice and the weekly patterns.
 * One standard drink = 10 g of pure alcohol (WHO). The log is private: it never leaves
 * the person's own screens and advice.
 */
import { addDays, localDate, localHour } from "../utils/dates";
import { round } from "../utils/num";

export type DrinkKind = "beer" | "wine" | "sparkling" | "spirits" | "cocktail" | "cider" | "other";

export const DRINK_KINDS: Record<DrinkKind, { label: string; emoji: string; abv: number; volume_ml: number; /** kcal from sugars per 100 ml */ extraKcal100: number }> = {
  beer: { label: "Пиво", emoji: "🍺", abv: 5, volume_ml: 500, extraKcal100: 14 },
  wine: { label: "Вино", emoji: "🍷", abv: 12, volume_ml: 150, extraKcal100: 5 },
  sparkling: { label: "Игристое", emoji: "🥂", abv: 11, volume_ml: 120, extraKcal100: 8 },
  spirits: { label: "Крепкое", emoji: "🥃", abv: 40, volume_ml: 40, extraKcal100: 0 },
  cocktail: { label: "Коктейль", emoji: "🍸", abv: 12, volume_ml: 200, extraKcal100: 45 },
  cider: { label: "Сидр", emoji: "🍏", abv: 4.5, volume_ml: 330, extraKcal100: 20 },
  other: { label: "Другое", emoji: "🍶", abv: 15, volume_ml: 100, extraKcal100: 10 },
};

export const DRINK_KIND_KEYS = Object.keys(DRINK_KINDS) as DrinkKind[];

export function isDrinkKind(v: unknown): v is DrinkKind {
  return typeof v === "string" && v in DRINK_KINDS;
}

/** One-tap buttons. */
export const PRESETS: Array<{ key: string; kind: DrinkKind; label: string; volume_ml: number; abv: number }> = [
  { key: "beer05", kind: "beer", label: "Пиво 0,5", volume_ml: 500, abv: 5 },
  { key: "beer033", kind: "beer", label: "Пиво 0,33", volume_ml: 330, abv: 5 },
  { key: "wine", kind: "wine", label: "Бокал вина", volume_ml: 150, abv: 12 },
  { key: "sparkling", kind: "sparkling", label: "Игристое", volume_ml: 120, abv: 11 },
  { key: "shot", kind: "spirits", label: "Шот 40 мл", volume_ml: 40, abv: 40 },
  { key: "cocktail", kind: "cocktail", label: "Коктейль", volume_ml: 200, abv: 12 },
];

/** Grams of pure alcohol. */
export function alcoholGrams(volumeMl: number, abv: number): number {
  return (volumeMl * abv * 0.789) / 100;
}

export function standardDrinks(volumeMl: number, abv: number, count = 1): number {
  return round((alcoholGrams(volumeMl, abv) / 10) * count, 1);
}

export function drinkKcal(kind: DrinkKind, volumeMl: number, abv: number, count = 1): number {
  const fromAlcohol = alcoholGrams(volumeMl, abv) * 7;
  const fromSugar = (DRINK_KINDS[kind].extraKcal100 * volumeMl) / 100;
  return Math.round((fromAlcohol + fromSugar) * count);
}

/**
 * The evening a drink belongs to: anything before 06:00 counts for the day before, so a
 * night out is one entry and its effect shows on the next morning.
 */
export function eveningOf(timeZone: string, at: Date): string {
  const date = localDate(timeZone, at);
  return localHour(timeZone, at) < 6 ? addDays(date, -1) : date;
}

export interface DrinkRow {
  date: string;
  drank_at: string;
  kind: DrinkKind;
  volume_ml: number;
  abv: number;
  count: number;
  std_drinks: number;
  kcal: number;
}

export interface AlcoholDay {
  date: string;
  std_drinks: number;
  kcal: number;
  drinks: number;
  last_at: string | null;
}

export function alcoholDays(rows: DrinkRow[]): AlcoholDay[] {
  const by = new Map<string, AlcoholDay>();
  for (const r of rows) {
    const d = by.get(r.date) ?? { date: r.date, std_drinks: 0, kcal: 0, drinks: 0, last_at: null };
    d.std_drinks = round(d.std_drinks + Number(r.std_drinks), 1);
    d.kcal += Number(r.kcal);
    d.drinks += Number(r.count);
    if (!d.last_at || r.drank_at > d.last_at) d.last_at = r.drank_at;
    by.set(r.date, d);
  }
  return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export type AlcoholLevel = "none" | "light" | "moderate" | "heavy";

/** light < 2, moderate 2–4.9, heavy ≥ 5 standard drinks in one evening. */
export function alcoholLevel(std: number): AlcoholLevel {
  if (std <= 0) return "none";
  if (std < 2) return "light";
  if (std < 5) return "moderate";
  return "heavy";
}

/**
 * Practical, judgement-free tips for the morning after. The order matters: the first ones
 * are the most useful today.
 */
export function recoveryTips(std: number): string[] {
  const level = alcoholLevel(std);
  if (level === "none" || level === "light") return [];
  const tips = [
    "Стакан-два воды сразу, дальше по стакану каждый час-два до обеда.",
    level === "heavy" ? "Электролиты: регидрон, кокосовая вода или щепотка соли с лимоном в воде." : "Солёное к завтраку или электролиты помогут быстрее вернуть воду.",
    "Белковый завтрак (яйца, йогурт, рыба) и фрукты, без жирного фастфуда.",
    level === "heavy"
      ? "Сегодня без тяжёлой тренировки: прогулка 30–40 минут или лёгкая растяжка. Пульс сегодня будет выше обычного, это нормально."
      : "Тренировку можно, но полегче: пульсовая зона 2 или техника вместо рекордов.",
    "Кофе до обеда, не больше 1–2 чашек: обезвоживание и тревожность от кофеина усиливаются.",
    "Сегодня лягте пораньше: после алкоголя сон поверхностный, организму нужно доспать.",
  ];
  return tips;
}

/**
 * What the morning advice gets: last evening and the week, or null when the person has not
 * logged alcohol in two weeks (then the advice never mentions it).
 */
export function alcoholForPrompt(rows: DrinkRow[], today: string, timeZone: string) {
  const recent = rows.filter((r) => r.date >= addDays(today, -13) && r.date <= today);
  if (!recent.length) return null;
  const days = alcoholDays(recent);
  const lastEvening = days.find((d) => d.date === addDays(today, -1)) ?? null;
  const tonight = days.find((d) => d.date === today) ?? null;
  const week = days.filter((d) => d.date >= addDays(today, -7) && d.date < today);
  const time = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("ru-RU", { timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : null;
  return {
    unit: "1 порция = 10 г чистого спирта",
    last_evening: lastEvening
      ? { date: lastEvening.date, portions: lastEvening.std_drinks, kcal: lastEvening.kcal, last_drink_time: time(lastEvening.last_at), level: alcoholLevel(lastEvening.std_drinks) }
      : { date: addDays(today, -1), portions: 0, level: "none" as AlcoholLevel },
    today_so_far: tonight ? { portions: tonight.std_drinks, kcal: tonight.kcal } : null,
    evenings_7d: week.map((d) => ({ date: d.date, portions: d.std_drinks, kcal: d.kcal })),
    portions_7d: round(week.reduce((s, d) => s + d.std_drinks, 0), 1),
  };
}

/** "1,4" */
export function portions(n: number): string {
  return String(Math.round(n * 10) / 10).replace(".", ",");
}

/** "порция / порции / порций" (fractions take "порции"). */
export function portionsWord(n: number): string {
  const v = Math.round(n * 10) / 10;
  if (v % 1 !== 0) return "порции";
  const m10 = v % 10;
  const m100 = v % 100;
  if (m10 === 1 && m100 !== 11) return "порция";
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return "порции";
  return "порций";
}
