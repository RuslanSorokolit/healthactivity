/**
 * Awards (badges) with three tiers each: bronze, silver, gold. Each award turns every
 * day into a number; progress is the running sum or the running maximum of it, and a
 * tier is earned on the first day progress reaches its threshold. That makes the
 * earned date exact even when history is loaded weeks later.
 */
import { fmt } from "../utils/num";
import { plural, weekStart, weekdayIndex } from "../utils/dates";
import { levelFor } from "./levels";
import { PERFECT_DAY, stepGoalOf } from "./points";
import { runLengths } from "./streaks";
import { hasAnyData, type DayFacts, type PointsRow } from "./types";
import { challengeDays, type ChallengeOutcome, type ChallengeTotals } from "./challenge-rewards";

export type AwardCategory = "general" | "steps" | "workouts" | "sleep" | "food" | "body" | "brain" | "challenges";

export interface AwardContext {
  rows: PointsRow[];
  streakRun: Map<string, number>;
  /** Active weight goal pointing down: start and target, kg. */
  weightGoal: { start: number | null; target: number } | null;
  /** Finished challenges the person played (wins, team wins, completed tasks, bonus XP). */
  challenges?: ChallengeOutcome[];
  /** Body age: gap to the passport age every 7 days (p = preliminary) and the first solid gap. */
  bodyAge?: { weekly: Array<{ d: string; delta: number; p: boolean }>; baseline: { date: string; delta: number } | null } | null;
}

interface Derived {
  rows: PointsRow[];
  streakRun: Map<string, number>;
  stepGoalRun: number[];
  sleepRun: number[];
  earlyBedRun: number[];
  weekActive: number[];
  weekendBoth: number[];
  levelByDay: number[];
  weightLost: number[];
  /** Per day: challenges summed up, wins (1v1/group), team wins, completed custom tasks. */
  chPlayed: number[];
  chWins: number[];
  chTeam: number[];
  chCustom: number[];
  /** Per day: years younger than the passport, and years won back since the first estimate. */
  bodyYounger: number[];
  bodyGain: number[];
}

export interface AwardDef {
  code: string;
  emoji: string;
  title: string;
  category: AwardCategory;
  tiers: number[];
  mode: "sum" | "max";
  /** Describes one tier: "7 дней подряд с нормой очков". */
  what: (threshold: number) => string;
  value: (f: DayFacts, i: number, d: Derived) => number;
}

const days = (n: number) => plural(n, ["день", "дня", "дней"]);
const nights = (n: number) => plural(n, ["ночь", "ночи", "ночей"]);
const times = (n: number) => plural(n, ["раз", "раза", "раз"]);

export function proteinOk(f: DayFacts): boolean {
  return f.protein_target != null && f.protein_g != null && f.protein_g >= f.protein_target * 0.9;
}

function isEarlyBedtime(t: string | null): boolean {
  if (!t) return false;
  const h = Number(t.slice(0, 2));
  return h >= 18 && h < 23;
}

export const AWARDS: AwardDef[] = [
  {
    code: "start",
    emoji: "🚀",
    title: "Старт",
    category: "general",
    tiers: [1],
    mode: "max",
    what: () => "Первый день с данными",
    value: (f) => (hasAnyData(f) ? 1 : 0),
  },
  {
    code: "streak",
    emoji: "🔥",
    title: "Серия",
    category: "general",
    tiers: [7, 30, 100],
    mode: "max",
    what: (n) => `${n} ${days(n)} подряд с нормой очков`,
    value: (f, _i, d) => d.streakRun.get(f.date) ?? 0,
  },
  {
    code: "plan_done",
    emoji: "✅",
    title: "План выполнен",
    category: "general",
    tiers: [1, 10, 50],
    mode: "sum",
    what: (n) => (n === 1 ? "Все задачи дня выполнены" : `Все задачи дня выполнены ${n} ${times(n)}`),
    value: (f) => (f.tasks_total >= 3 && f.tasks_done >= f.tasks_total ? 1 : 0),
  },
  {
    code: "perfect_day",
    emoji: "💯",
    title: "Идеальный день",
    category: "general",
    tiers: [1, 10, 30],
    mode: "sum",
    what: (n) => (n === 1 ? `День на ${PERFECT_DAY}+ очков` : `${n} ${days(n)} на ${PERFECT_DAY}+ очков`),
    value: (_f, i, d) => (d.rows[i].points >= PERFECT_DAY ? 1 : 0),
  },
  {
    code: "level",
    emoji: "⭐",
    title: "Уровень",
    category: "general",
    tiers: [5, 10, 20],
    mode: "max",
    what: (n) => `Достичь ${n}-го уровня`,
    value: (_f, i, d) => d.levelByDay[i],
  },
  {
    code: "steps_day",
    emoji: "👟",
    title: "Ходок",
    category: "steps",
    tiers: [10000, 15000, 25000],
    mode: "max",
    what: (n) => `${fmt(n)} шагов за день`,
    value: (f) => f.steps ?? 0,
  },
  {
    code: "step_goal_run",
    emoji: "🎯",
    title: "Цель по шагам",
    category: "steps",
    tiers: [5, 14, 30],
    mode: "max",
    what: (n) => `Цель по шагам выполнена ${n} ${days(n)} подряд`,
    value: (_f, i, d) => d.stepGoalRun[i],
  },
  {
    code: "active_week",
    emoji: "⚡",
    title: "Активная неделя",
    category: "workouts",
    tiers: [150, 300, 450],
    mode: "max",
    what: (n) => `${n} активных минут за неделю`,
    value: (_f, i, d) => d.weekActive[i],
  },
  {
    code: "workouts",
    emoji: "🏋️",
    title: "Тренировки",
    category: "workouts",
    tiers: [10, 50, 150],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["тренировка", "тренировки", "тренировок"])}`,
    value: (f) => f.workouts,
  },
  {
    code: "distance",
    emoji: "🗺️",
    title: "Километры",
    category: "workouts",
    tiers: [50, 250, 1000],
    mode: "sum",
    what: (n) => `${fmt(n)} км пешком, бегом, на велосипеде или вплавь`,
    value: (f) => f.workout_km,
  },
  {
    code: "early_workout",
    emoji: "🌅",
    title: "Ранняя пташка",
    category: "workouts",
    tiers: [1, 5, 20],
    mode: "sum",
    what: (n) => (n === 1 ? "Тренировка до 7 утра" : `${n} ${plural(n, ["тренировка", "тренировки", "тренировок"])} до 7 утра`),
    value: (f) => (f.early_workout ? 1 : 0),
  },
  {
    code: "weekend",
    emoji: "🏔️",
    title: "Выходные в деле",
    category: "workouts",
    tiers: [1, 4, 12],
    mode: "sum",
    what: (n) => (n === 1 ? "Тренировки и в субботу, и в воскресенье" : `Тренировки в оба выходных дня ${n} ${times(n)}`),
    value: (_f, i, d) => d.weekendBoth[i],
  },
  {
    code: "sleep_run",
    emoji: "😴",
    title: "Режим сна",
    category: "sleep",
    tiers: [3, 7, 21],
    mode: "max",
    what: (n) => `${n} ${nights(n)} подряд со сном 7+ часов`,
    value: (_f, i, d) => d.sleepRun[i],
  },
  {
    code: "early_bed",
    emoji: "🌙",
    title: "Ранний отбой",
    category: "sleep",
    tiers: [3, 7, 14],
    mode: "max",
    what: (n) => `${n} ${nights(n)} подряд с отбоем до 23:00`,
    value: (_f, i, d) => d.earlyBedRun[i],
  },
  {
    code: "food_diary",
    emoji: "🥗",
    title: "Дневник еды",
    category: "food",
    tiers: [7, 30, 100],
    mode: "sum",
    what: (n) => `${n} ${days(n)} с записью еды (от 2 приёмов)`,
    value: (f) => (f.meals >= 2 ? 1 : 0),
  },
  {
    code: "protein",
    emoji: "🥩",
    title: "Белок",
    category: "food",
    tiers: [5, 20, 60],
    mode: "sum",
    what: (n) => `Белок по плану ${n} ${days(n)}`,
    value: (f) => (proteinOk(f) ? 1 : 0),
  },
  {
    code: "checkins",
    emoji: "📝",
    title: "Самонаблюдение",
    category: "general",
    tiers: [7, 30, 100],
    mode: "sum",
    what: (n) => `Самочувствие отмечено ${n} ${days(n)}`,
    value: (f) => (f.checkin ? 1 : 0),
  },
  {
    code: "weight_loss",
    emoji: "⚖️",
    title: "Минус килограммы",
    category: "body",
    tiers: [1, 3, 5],
    mode: "max",
    what: (n) => `−${n} кг на пути к цели`,
    value: (_f, i, d) => d.weightLost[i],
  },
  {
    code: "deep_work",
    emoji: "🧠",
    title: "Глубокая работа",
    category: "brain",
    tiers: [5, 25, 100],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["час", "часа", "часов"])} в сессиях фокуса`,
    value: (f) => (f.focus_min ?? 0) / 60,
  },
  {
    code: "reaction_tests",
    emoji: "⏱️",
    title: "Ясная голова",
    category: "brain",
    tiers: [5, 20, 60],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["день", "дня", "дней"])} с тестом реакции`,
    value: (f) => (f.brain_test ? 1 : 0),
  },
  {
    code: "challenges_played",
    emoji: "🤝",
    title: "Азарт",
    category: "challenges",
    tiers: [3, 10, 30],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["вызов", "вызова", "вызовов"])} пройдено до конца`,
    value: (_f, i, d) => d.chPlayed[i],
  },
  {
    code: "challenge_wins",
    emoji: "⚔️",
    title: "Победитель",
    category: "challenges",
    tiers: [1, 5, 15],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["победа", "победы", "побед"])} в вызовах`,
    value: (_f, i, d) => d.chWins[i],
  },
  {
    code: "team_wins",
    emoji: "🛡️",
    title: "Командный дух",
    category: "challenges",
    tiers: [1, 3, 10],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["командная победа", "командные победы", "командных побед"])}`,
    value: (_f, i, d) => d.chTeam[i],
  },
  {
    code: "custom_done",
    emoji: "📸",
    title: "Слово держу",
    category: "challenges",
    tiers: [1, 5, 15],
    mode: "sum",
    what: (n) => `${n} ${plural(n, ["задание", "задания", "заданий"])} выполнено с доказательством`,
    value: (_f, i, d) => d.chCustom[i],
  },
  {
    code: "body_younger",
    emoji: "🧬",
    title: "Моложе паспорта",
    category: "body",
    tiers: [1, 3, 5],
    mode: "max",
    what: (n) => `Возраст тела на ${n} ${plural(n, ["год", "года", "лет"])} моложе паспорта`,
    value: (_f, i, d) => d.bodyYounger[i],
  },
  {
    code: "body_gain",
    emoji: "⏳",
    title: "Тело молодеет",
    category: "body",
    tiers: [1, 2, 4],
    mode: "max",
    what: (n) => `Возраст тела снизился на ${n} ${plural(n, ["год", "года", "лет"])}`,
    value: (_f, i, d) => d.bodyGain[i],
  },
];

export const AWARD_BY_CODE = new Map(AWARDS.map((a) => [a.code, a]));

export const TIER_NAMES = ["Бронза", "Серебро", "Золото"] as const;

function derive(ctx: AwardContext): Derived {
  const { rows } = ctx;
  const dates = rows.map((r) => r.date);
  const f = (i: number) => rows[i].facts;

  const weekActive: number[] = [];
  let week = "";
  let acc = 0;
  rows.forEach((r) => {
    const ws = weekStart(r.date);
    if (ws !== week) {
      week = ws;
      acc = 0;
    }
    acc += Math.max(0, r.facts.active_min ?? 0);
    weekActive.push(acc);
  });

  const weekendBoth = rows.map((r, i) =>
    weekdayIndex(r.date) === 6 && i > 0 && r.facts.workouts > 0 && rows[i - 1].facts.workouts > 0 && weekdayIndex(rows[i - 1].date) === 5 ? 1 : 0,
  );

  // Challenges by row: one summed up before the first day with data counts on that day.
  const byDay = challengeDays(ctx.challenges ?? []);
  const zero: ChallengeTotals = { xp: 0, played: 0, wins: 0, teamWins: 0, customDone: 0 };
  const ch = rows.map(() => ({ ...zero }));
  if (rows.length) {
    for (const [date, t] of byDay) {
      let i = dates.indexOf(date);
      if (i < 0) i = date < dates[0] ? 0 : rows.length - 1;
      ch[i].xp += t.xp;
      ch[i].played += t.played;
      ch[i].wins += t.wins;
      ch[i].teamWins += t.teamWins;
      ch[i].customDone += t.customDone;
    }
  }

  let xp = 0;
  const levelByDay = rows.map((r, i) => {
    xp += r.points + ch[i].xp;
    return levelFor(xp).level;
  });

  // Weight lost so far: start minus the mean of the last three weigh-ins, only for a goal to lose.
  const goal = ctx.weightGoal;
  const firstWeight = rows.find((r) => r.facts.weight_kg != null)?.facts.weight_kg ?? null;
  const start = goal?.start ?? firstWeight;
  const recent: number[] = [];
  const weightLost = rows.map((r) => {
    if (r.facts.weight_kg != null) {
      recent.push(r.facts.weight_kg);
      if (recent.length > 3) recent.shift();
    }
    if (!goal || start == null || goal.target >= start || recent.length === 0) return 0;
    const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
    return Math.max(0, Math.floor((start - avg) * 10) / 10);
  });

  // Body age as of each day: the newest weekly point not after it (preliminary points never count).
  const solid = (ctx.bodyAge?.weekly ?? []).filter((w) => !w.p).sort((a, b) => a.d.localeCompare(b.d));
  const base = ctx.bodyAge?.baseline ?? null;
  let k = -1;
  const bodyYounger: number[] = [];
  const bodyGain: number[] = [];
  for (const r of rows) {
    while (k + 1 < solid.length && solid[k + 1].d <= r.date) k++;
    const w = k >= 0 ? solid[k] : null;
    bodyYounger.push(w ? Math.max(0, Math.floor(-w.delta * 10) / 10) : 0);
    bodyGain.push(w && base && w.d > base.date ? Math.max(0, Math.floor((base.delta - w.delta) * 10) / 10) : 0);
  }

  return {
    rows,
    streakRun: ctx.streakRun,
    bodyYounger,
    bodyGain,
    stepGoalRun: runLengths(dates, (_d, i) => (f(i).steps ?? 0) >= stepGoalOf(f(i))),
    sleepRun: runLengths(dates, (_d, i) => (f(i).sleep_min ?? 0) >= 420),
    earlyBedRun: runLengths(dates, (_d, i) => isEarlyBedtime(f(i).bedtime)),
    weekActive,
    weekendBoth,
    levelByDay,
    weightLost,
    chPlayed: ch.map((c) => c.played),
    chWins: ch.map((c) => c.wins),
    chTeam: ch.map((c) => c.teamWins),
    chCustom: ch.map((c) => c.customDone),
  };
}

export interface AwardProgress {
  def: AwardDef;
  /** Current progress (sum or best). */
  value: number;
  /** Highest tier earned, 0 when none. */
  tier: number;
  /** Next threshold, or null when all tiers are earned. */
  next: number | null;
  earned: Array<{ tier: number; date: string }>;
}

/** Progress on every award. `rows` must be dense (one per day) and sorted by date. */
export function evaluateAwards(ctx: AwardContext): AwardProgress[] {
  const d = derive(ctx);
  return AWARDS.map((def) => {
    let progress = 0;
    const earned: Array<{ tier: number; date: string }> = [];
    ctx.rows.forEach((r, i) => {
      const v = def.value(r.facts, i, d);
      progress = def.mode === "sum" ? progress + v : Math.max(progress, v);
      while (earned.length < def.tiers.length && progress >= def.tiers[earned.length]) {
        earned.push({ tier: earned.length + 1, date: r.date });
      }
    });
    const tier = earned.length;
    return { def, value: progress, tier, next: def.tiers[tier] ?? null, earned };
  });
}
