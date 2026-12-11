/**
 * The short questionnaire («Анкета») a new account answers at sign-up, and the gaps an
 * existing account still has. Pure: the labels and checks are shared by the page, the
 * settings form, «Сегодня» and the server actions.
 */
import { DIETS, DIET_LABELS, PLAN_GOALS, type Diet, type PlanGoal } from "../plan/types";

export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very_active"] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];
/** Everyday movement outside workouts (workouts are asked separately). */
export const ACTIVITY_LABELS: Record<ActivityLevel, { title: string; hint: string }> = {
  sedentary: { title: "Почти весь день сижу", hint: "Офис, машина, до 5 тыс. шагов" },
  light: { title: "Немного хожу", hint: "5–7 тыс. шагов в день" },
  moderate: { title: "Много хожу", hint: "7–10 тыс. шагов, часть дня на ногах" },
  active: { title: "Весь день на ногах", hint: "Больше 10 тыс. шагов" },
  very_active: { title: "Тяжёлая физическая работа", hint: "Стройка, склад, спорт как работа" },
};

export const TRAINING_FREQS = ["none", "1-2", "3-4", "5+"] as const;
export type TrainingFreq = (typeof TRAINING_FREQS)[number];
export const TRAINING_LABELS: Record<TrainingFreq, string> = {
  none: "Пока не тренируюсь",
  "1-2": "1–2 раза в неделю",
  "3-4": "3–4 раза",
  "5+": "5 и больше",
};

export const DEVICES = ["apple", "garmin", "android", "other", "none"] as const;
export type Device = (typeof DEVICES)[number];
export const DEVICE_LABELS: Record<Device, { title: string; hint: string; emoji: string }> = {
  apple: { title: "Apple Watch", hint: "Или просто iPhone: шаги и сон", emoji: "⌚" },
  garmin: { title: "Garmin", hint: "Любые часы Garmin", emoji: "🧭" },
  android: { title: "Часы на Android", hint: "Samsung, Xiaomi, Google Pixel, Huawei…", emoji: "🤖" },
  other: { title: "Другие", hint: "Whoop, Polar, Oura, Fitbit…", emoji: "💍" },
  none: { title: "Пока без часов", hint: "Еда, вес и самочувствие вручную", emoji: "✋" },
};
/** The settings card for each device (anchor on /settings). */
export const DEVICE_ANCHOR: Record<Device, string | null> = { apple: "apple", garmin: "garmin", android: "android", other: null, none: null };
/** The data source each device connects through. */
export const DEVICE_SOURCE: Record<Device, string | null> = { apple: "apple_health", garmin: "garmin", android: "health_connect", other: null, none: null };

export const isGoal = (v: unknown): v is PlanGoal => typeof v === "string" && (PLAN_GOALS as readonly string[]).includes(v);
export const isActivityLevel = (v: unknown): v is ActivityLevel => typeof v === "string" && (ACTIVITY_LEVELS as readonly string[]).includes(v);
export const isTrainingFreq = (v: unknown): v is TrainingFreq => typeof v === "string" && (TRAINING_FREQS as readonly string[]).includes(v);
export const isDevice = (v: unknown): v is Device => typeof v === "string" && (DEVICES as readonly string[]).includes(v);

/**
 * When everyday movement is all the app knows (no step data yet), the energy formula uses
 * this factor instead of a generic one. Workouts are added on top separately.
 */
export const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.25,
  light: 1.35,
  moderate: 1.45,
  active: 1.55,
  very_active: 1.7,
};

export interface AboutProfile {
  display_name?: string | null;
  sex?: string | null;
  birth_year?: number | null;
  height_cm?: number | string | null;
  goal?: string | null;
  activity_level?: string | null;
  training_freq?: string | null;
  device?: string | null;
  onboarded_at?: string | null;
}

export type AboutGap = "sex" | "age" | "height" | "weight" | "goal" | "activity" | "device";
export const GAP_LABELS: Record<AboutGap, string> = {
  sex: "пол",
  age: "год рождения",
  height: "рост",
  weight: "вес",
  goal: "цель",
  activity: "активность",
  device: "часы",
};

/** What the app still doesn't know about the person, in the order the questionnaire asks. */
export function aboutGaps(p: AboutProfile, opts: { hasWeight: boolean }): AboutGap[] {
  const gaps: AboutGap[] = [];
  if (p.sex !== "male" && p.sex !== "female") gaps.push("sex");
  if (!p.birth_year) gaps.push("age");
  if (p.height_cm == null || p.height_cm === "") gaps.push("height");
  if (!opts.hasWeight) gaps.push("weight");
  if (!isGoal(p.goal)) gaps.push("goal");
  if (!isActivityLevel(p.activity_level)) gaps.push("activity");
  if (!isDevice(p.device)) gaps.push("device");
  return gaps;
}

/**
 * «Сегодня» asks once: until the person finishes or dismisses the questionnaire, and only
 * while something is missing.
 */
export function shouldAskAbout(p: AboutProfile, opts: { hasWeight: boolean }): boolean {
  return !p.onboarded_at && aboutGaps(p, opts).length > 0;
}

/** "пол, рост и цель" */
export function gapsText(gaps: AboutGap[]): string {
  const words = gaps.map((g) => GAP_LABELS[g]);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} и ${words.at(-1)}`;
}

// ---------------------------------------------------------------------------
// Health notes («Здоровье и особенности»): private, only for the person's own advice.
// ---------------------------------------------------------------------------

export const HEALTH_TEXT_MAX = 300;
export const HEALTH_FIELDS = ["limitations", "conditions", "medications", "allergies"] as const;
export type HealthField = (typeof HEALTH_FIELDS)[number];

export const HEALTH_LABELS: Record<HealthField, { label: string; placeholder: string }> = {
  limitations: { label: "Травмы, боли, ограничения в движении", placeholder: "Например: болит колено при приседе, грыжа в пояснице" },
  conditions: { label: "Болезни и состояния, о которых важно знать", placeholder: "Например: повышенное давление, астма, диабет, беременность" },
  medications: { label: "Лекарства, которые принимаете постоянно", placeholder: "Например: таблетки от давления (бета-блокатор)" },
  allergies: { label: "Аллергии и непереносимость продуктов", placeholder: "Например: орехи, лактоза, креветки" },
};

export interface HealthNotes {
  limitations: string;
  conditions: string;
  medications: string;
  allergies: string;
  diets: Diet[];
}

export const EMPTY_HEALTH: HealthNotes = { limitations: "", conditions: "", medications: "", allergies: "", diets: [] };

const cleanText = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, HEALTH_TEXT_MAX) : "");

/** Reads the stored json (or form values) safely: unknown keys and junk are dropped. */
export function healthOf(raw: unknown): HealthNotes {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const diets = Array.isArray(r.diets) ? r.diets.filter((d): d is Diet => typeof d === "string" && (DIETS as readonly string[]).includes(d)) : [];
  return {
    limitations: cleanText(r.limitations),
    conditions: cleanText(r.conditions),
    medications: cleanText(r.medications),
    allergies: cleanText(r.allergies),
    diets: [...new Set(diets)],
  };
}

export function hasHealthNotes(h: HealthNotes): boolean {
  return HEALTH_FIELDS.some((f) => h[f]) || h.diets.length > 0;
}

/** Only what the person filled in, in words Claude reads; null when nothing. */
export function healthForPrompt(h: HealthNotes) {
  if (!hasHealthNotes(h)) return null;
  return {
    injuries_and_limitations: h.limitations || null,
    conditions: h.conditions || null,
    regular_medications: h.medications || null,
    food_allergies: h.allergies || null,
    food_restrictions: h.diets.length ? h.diets.map((d) => DIET_LABELS[d]) : null,
  };
}

/** Lines for the food-photo prompt: only what matters for food. */
export function healthFoodLines(h: HealthNotes): string[] {
  const lines: string[] = [];
  if (h.allergies) lines.push(`Аллергии и непереносимость: ${h.allergies}.`);
  if (h.diets.length) lines.push(`Ограничения в питании: ${h.diets.map((d) => DIET_LABELS[d].toLowerCase()).join(", ")}.`);
  if (h.conditions) lines.push(`Болезни и состояния: ${h.conditions}.`);
  return lines;
}
