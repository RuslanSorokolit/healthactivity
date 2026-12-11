/** Shared plan types and the Russian labels the UI and prompts use. */

export const PLAN_GOALS = ["lose_weight", "gain_muscle", "endurance", "health", "maintain"] as const;
export type PlanGoal = (typeof PLAN_GOALS)[number];

export const GOAL_LABELS: Record<PlanGoal, { title: string; emoji: string; hint: string }> = {
  lose_weight: { title: "Сбросить вес", emoji: "🔥", hint: "Минус жир, мышцы сохраняем" },
  gain_muscle: { title: "Набрать мышцы", emoji: "💪", hint: "Силовые и профицит калорий" },
  endurance: { title: "Выносливость", emoji: "🏃", hint: "Бег, велосипед, плавание" },
  health: { title: "Здоровье и энергия", emoji: "❤️", hint: "Сон, сердце, бодрость" },
  maintain: { title: "Держать форму", emoji: "⚖️", hint: "Без похудения и набора веса" },
};

export const PLACES = ["home_none", "home_kit", "gym", "outdoor", "pool"] as const;
export type Place = (typeof PLACES)[number];
export const PLACE_LABELS: Record<Place, string> = {
  home_none: "Дома без инвентаря",
  home_kit: "Дома с гантелями или резинками",
  gym: "Тренажёрный зал",
  outdoor: "Улица, парк",
  pool: "Бассейн",
};

export const LIKES = ["walk", "run", "ride", "swim", "strength", "yoga", "hiit", "martial", "dance", "team"] as const;
export type Like = (typeof LIKES)[number];
export const LIKE_LABELS: Record<Like, string> = {
  walk: "Ходьба",
  run: "Бег",
  ride: "Велосипед",
  swim: "Плавание",
  strength: "Силовые",
  yoga: "Йога, растяжка",
  hiit: "Интервальные",
  martial: "Единоборства",
  dance: "Танцы",
  team: "Игровые виды",
};

export const LEVELS = ["beginner", "some", "experienced"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABELS: Record<Level, string> = {
  beginner: "Новичок",
  some: "Есть немного опыта",
  experienced: "Опытный",
};

export const DIETS = ["halal", "no_pork", "vegetarian", "no_lactose", "no_gluten", "no_seafood"] as const;
export type Diet = (typeof DIETS)[number];
export const DIET_LABELS: Record<Diet, string> = {
  halal: "Халяль",
  no_pork: "Без свинины",
  vegetarian: "Вегетарианство",
  no_lactose: "Без лактозы",
  no_gluten: "Без глютена",
  no_seafood: "Без морепродуктов",
};

export const CUISINES = ["local", "european", "mixed"] as const;
export type Cuisine = (typeof CUISINES)[number];
export const CUISINE_LABELS: Record<Cuisine, string> = {
  local: "Местная азиатская",
  european: "Европейская",
  mixed: "Смешанная",
};

export const COOKING = ["self", "out", "mixed"] as const;
export type Cooking = (typeof COOKING)[number];
export const COOKING_LABELS: Record<Cooking, string> = {
  self: "Чаще готовлю дома",
  out: "Чаще ем вне дома",
  mixed: "По-разному",
};

export const WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

/** Everything the person told the plan form. */
export interface PlanParams {
  goal: PlanGoal;
  sex: "male" | "female";
  birth_year: number;
  height_cm: number;
  weight_kg: number;
  target_weight_kg: number | null;
  target_date: string | null;
  days_per_week: number;
  session_min: number;
  places: Place[];
  level: Level;
  likes: Like[];
  /** 0 = Monday … 6 = Sunday; empty = any. */
  preferred_days: number[];
  limitations: string;
  meals_per_day: number;
  diets: Diet[];
  cuisine: Cuisine;
  cooking: Cooking;
  food_notes: string;
}

export const SESSION_KINDS = ["run", "ride", "walk", "swim", "strength", "hiit", "mobility", "rest", "other"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
export const INTENSITIES = ["rest", "easy", "moderate", "hard"] as const;
export type Intensity = (typeof INTENSITIES)[number];

export const KIND_LABELS: Record<SessionKind, { label: string; emoji: string }> = {
  run: { label: "Бег", emoji: "🏃" },
  ride: { label: "Велосипед", emoji: "🚴" },
  walk: { label: "Ходьба", emoji: "🚶" },
  swim: { label: "Плавание", emoji: "🏊" },
  strength: { label: "Силовая", emoji: "🏋️" },
  hiit: { label: "Интервалы", emoji: "⚡" },
  mobility: { label: "Мобильность", emoji: "🧘" },
  rest: { label: "Отдых", emoji: "😴" },
  other: { label: "Тренировка", emoji: "🤸" },
};

export const INTENSITY_LABELS: Record<Intensity, string> = {
  rest: "отдых",
  easy: "легко",
  moderate: "средне",
  hard: "тяжело",
};

export interface Exercise {
  name: string;
  sets: number | null;
  reps: string;
  rest_s: number | null;
  note: string;
}

/** A plan_sessions row as the app reads it. */
export interface PlanSession {
  id: string;
  date: string;
  week: number;
  kind: SessionKind;
  title: string;
  duration_min: number;
  intensity: Intensity;
  hr_low: number | null;
  hr_high: number | null;
  details: string;
  exercises: Exercise[];
  mark: "done" | "skipped" | null;
  revised: boolean;
}

export const SESSION_COLUMNS = "id, date, week, kind, title, duration_min, intensity, hr_low, hr_high, details, exercises, mark, revised";

/** Calories, macros and the energy estimate behind them. */
export interface NutritionTargets {
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  fiber_g: number;
  bmr: number;
  tdee: number;
  tdee_method: "tracker" | "formula" | "adaptive";
  delta_kcal: number;
  rate_kg_week: number | null;
  floor_applied: boolean;
}
