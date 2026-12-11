/** Brain habits ticked on the Focus screen; stored in checkins.habits and used by the pattern search. */
export const BRAIN_HABITS = ["morning_light", "caffeine_late", "breath"] as const;
export type BrainHabit = (typeof BRAIN_HABITS)[number];

export const HABIT_LABELS: Record<BrainHabit, { emoji: string; title: (cutoff: string) => string; hint: string }> = {
  morning_light: {
    emoji: "☀️",
    title: () => "Дневной свет утром",
    hint: "10–20 минут на улице в первый час после подъёма настраивают внутренние часы и улучшают сон.",
  },
  caffeine_late: {
    emoji: "☕",
    title: (cutoff) => `Кофеин после ${cutoff}`,
    hint: "Кофе, чай, кола или энергетик позже этого времени. Отметьте честно — приложение проверит, как это влияет на ваш сон.",
  },
  breath: {
    emoji: "🧘",
    title: () => "Дыхание, медитация или NSDR",
    hint: "Хотя бы 5–10 минут. Снижает стресс и помогает восстановиться днём.",
  },
};
