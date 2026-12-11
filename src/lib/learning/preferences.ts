/**
 * What the app has understood about the person from their 👍/👎, the tasks they do or skip,
 * their sleep rhythm and (if they log it) their evenings with alcohol. Each item has a text
 * for the person ("Тренировки делаю короче: вы дважды отметили «не хватает времени»") and a
 * rule for Claude. Pure and explainable: every item names the data it came from.
 */
import { addDays, plural, weekdayIndex } from "../utils/dates";
import { mean } from "../utils/num";
import { minutesToClock } from "./patterns";
import { CATEGORY_LABELS, type FeedbackRow, type TaskStats } from "./stats";

export type PreferenceArea = "training" | "nutrition" | "sleep" | "focus" | "tasks" | "alcohol" | "general";

export interface Preference {
  key: string;
  area: PreferenceArea;
  /** Shown to the person. */
  text: string;
  /** Read by Claude every morning. */
  rule: string;
}

const WEEKDAYS_PL = ["понедельникам", "вторникам", "средам", "четвергам", "пятницам", "субботам", "воскресеньям"];
const WEEKDAYS_ACC = ["понедельник", "вторник", "среду", "четверг", "пятницу", "субботу", "воскресенье"];

const times = (n: number) => `${n} ${plural(n, ["раз", "раза", "раз"])}`;

/** From the person's votes and reasons over the last `windowDays` days. */
export function feedbackPreferences(rows: FeedbackRow[], today: string, windowDays = 28): Preference[] {
  const since = addDays(today, -windowDays);
  const recent = rows.filter((r) => r.date >= since && r.date <= today);
  const count = (sections: string[], reason?: string, vote = -1) =>
    recent.filter((r) => sections.includes(r.section) && r.vote === vote && (reason == null || r.reason === reason)).length;
  const out: Preference[] = [];
  const TRAIN = ["training", "plan", "overall"];

  const hard = count(TRAIN, "too_hard");
  const easy = count(TRAIN, "too_easy");
  if (hard - easy >= 2) {
    out.push({
      key: "training_lighter",
      area: "training",
      text: `Тренировки даю полегче: вы ${times(hard)} отметили «слишком тяжело».`,
      rule: `Человек ${hard} раз за 4 недели отметил тренировки как слишком тяжёлые: давай объём и интенсивность примерно на 15–20% ниже, чем предложил бы иначе.`,
    });
  } else if (easy - hard >= 2) {
    out.push({
      key: "training_harder",
      area: "training",
      text: `Тренировки даю интенсивнее: вы ${times(easy)} отметили «слишком легко».`,
      rule: `Человек ${easy} раз за 4 недели отметил тренировки как слишком лёгкие: при хорошей готовности давай объём или интенсивность чуть выше.`,
    });
  }
  const noTime = count([...TRAIN, "focus"], "no_time");
  if (noTime >= 2) {
    out.push({
      key: "short_sessions",
      area: "training",
      text: `Делаю тренировки короче: вы ${times(noTime)} отметили «не хватает времени».`,
      rule: "Человеку часто не хватает времени: тренировки не длиннее 30 минут, задачи на 5–15 минут.",
    });
  }
  const dislikeTraining = count(TRAIN, "dislike");
  if (dislikeTraining >= 2) {
    out.push({
      key: "training_variety",
      area: "training",
      text: "Меняю формат тренировок: несколько предложенных тренировок вам не понравились.",
      rule: "Предложенные тренировки человеку не нравились: чередуй виды нагрузки и предлагай то, что он выполнял охотно (см. learning.tasks.done_examples).",
    });
  }
  const foodDown = count(["nutrition"], "dislike") + count(["nutrition"], "too_hard");
  if (foodDown >= 2) {
    out.push({
      key: "food_simple",
      area: "nutrition",
      text: "Советы по еде стали проще: прошлые вам не подходили.",
      rule: "Советы по питанию человеку не подходили: одна простая конкретная мысль из обычных местных продуктов, без строгих правил.",
    });
  }
  const inaccurate = recent.filter((r) => r.vote < 0 && (r.reason === "inaccurate" || r.reason === "not_relevant")).length;
  if (inaccurate >= 2) {
    out.push({
      key: "stick_to_data",
      area: "general",
      text: "Строже опираюсь на ваши цифры: вы отмечали советы как неточные или «не про меня».",
      rule: "Человек отмечал советы как неточные или не про него: каждую рекомендацию привязывай к конкретной цифре из его данных, без общих фраз.",
    });
  }
  const sleepDown = count(["sleep"]);
  if (sleepDown >= 2) {
    out.push({
      key: "sleep_realistic",
      area: "sleep",
      text: "Время отбоя предлагаю реалистичнее, ближе к вашему обычному.",
      rule: "Советы по сну человеку не подходили: сдвигай отбой не больше чем на 30 минут от его обычного времени.",
    });
  }
  for (const [section, label] of [
    ["training", "тренировкам"],
    ["nutrition", "питанию"],
    ["sleep", "сну"],
    ["focus", "фокусу"],
  ] as const) {
    const up = count([section], undefined, 1);
    const down = count([section]);
    if (up >= 3 && down === 0) {
      out.push({
        key: `liked_${section}`,
        area: section === "nutrition" ? "nutrition" : section === "sleep" ? "sleep" : section === "focus" ? "focus" : "training",
        text: `Советы по ${label} вам нравятся (${up} 👍): сохраняю этот формат.`,
        rule: `Советы по разделу ${section} человек ${up} раз оценил 👍 без 👎: сохраняй их стиль и подробность.`,
      });
    }
  }
  return out;
}

/** From how often the daily tasks of each kind are done. */
export function taskPreferences(tasks: TaskStats | null): Preference[] {
  if (!tasks) return [];
  const out: Preference[] = [];
  for (const [cat, s] of Object.entries(tasks.by_category)) {
    if (!s || s.rate == null) continue;
    const label = CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS] ?? cat;
    if (s.given >= 6 && s.rate < 0.35) {
      out.push({
        key: `tasks_easier_${cat}`,
        area: "tasks",
        text: `${label}: выполняется ${Math.round(s.rate * 100)}% задач, поэтому даю совсем простые шаги.`,
        rule: `Задачи категории ${cat} выполняются на ${Math.round(s.rate * 100)}%: давай в ней одну очень лёгкую задачу на 2–5 минут.`,
      });
    } else if (s.given >= 8 && s.rate >= 0.85) {
      out.push({
        key: `tasks_more_${cat}`,
        area: "tasks",
        text: `${label}: вы выполняете ${Math.round(s.rate * 100)}% задач, можно чуть амбициознее.`,
        rule: `Задачи категории ${cat} выполняются на ${Math.round(s.rate * 100)}%: можно ставить их чуть сложнее.`,
      });
    }
  }
  return out;
}

export interface AlcoholRhythm {
  /** Weekdays (0 = Monday) of evenings with 2+ standard drinks in at least half of the recent weeks. */
  weekdays: number[];
  tonight_likely: boolean;
  weeks: number;
}

/** Usual party evenings from the private alcohol log (only for people who log it). */
export function alcoholRhythm(rows: Array<{ date: string; std_drinks: number }>, today: string, weeks = 8): AlcoholRhythm | null {
  const since = addDays(today, -weeks * 7);
  const evenings = new Map<string, number>();
  for (const r of rows) if (r.date >= since && r.date < today) evenings.set(r.date, (evenings.get(r.date) ?? 0) + Number(r.std_drinks));
  if (!rows.length) return null;
  const first = [...evenings.keys()].sort()[0];
  if (!first) return null;
  const spanWeeks = Math.max(1, Math.ceil((Date.parse(today) - Date.parse(first)) / (7 * 86_400_000)));
  if (spanWeeks < 3) return { weekdays: [], tonight_likely: false, weeks: spanWeeks };
  const byWd = Array.from({ length: 7 }, () => 0);
  for (const [date, std] of evenings) if (std >= 2) byWd[weekdayIndex(date)] += 1;
  const weekdays = byWd.map((n, wd) => ({ n, wd })).filter((x) => x.n >= 2 && x.n / spanWeeks >= 0.5).map((x) => x.wd);
  return { weekdays, tonight_likely: weekdays.includes(weekdayIndex(today)), weeks: spanWeeks };
}

export function alcoholPreferences(r: AlcoholRhythm | null): Preference[] {
  if (!r || !r.weekdays.length) return [];
  const names = r.weekdays.map((w) => WEEKDAYS_PL[w]).join(" и ");
  const acc = r.weekdays.map((w) => WEEKDAYS_ACC[w]).join(" и ");
  return [
    {
      key: "alcohol_rhythm",
      area: "alcohol",
      text: `По ${names} у вас обычно вечер с алкоголем. В ${acc} утром подскажу, как подготовиться, а на следующий день предложу нагрузку полегче.`,
      rule: `По ${names} у человека обычно вечер с алкоголем. В такой день: тренировку лучше днём, а не вечером; одна практичная подсказка, как подготовиться (белковый ужин заранее, вода между напитками, заранее решить свою норму), без нравоучений.`,
    },
  ];
}

export interface SleepRhythm {
  avg_sleep_min: number;
  /** Average bedtime on work nights (Sun–Thu) and weekend nights (Fri–Sat), minutes after 18:00. */
  weeknight_bed: number | null;
  weekend_bed: number | null;
  /** How much later the weekend bedtime is, minutes ("social jet lag"). */
  shift_min: number | null;
  nights: number;
}

/** Sleep over the last two weeks: average length and weekend shift. */
export function sleepRhythm(days: Array<{ date: string; sleep_min: number | null; bedtime_min: number | null }>, today: string): SleepRhythm | null {
  const recent = days.filter((d) => d.date > addDays(today, -15) && d.date <= today && d.sleep_min != null && d.sleep_min > 120);
  if (recent.length < 7) return null;
  // A night is dated by the morning: the night before Saturday and Sunday mornings is the weekend.
  const weekend = (date: string) => [5, 6].includes(weekdayIndex(date));
  const bed = (f: (d: string) => boolean) => mean(recent.filter((d) => f(d.date) && d.bedtime_min != null).map((d) => d.bedtime_min!));
  const wk = bed((d) => !weekend(d));
  const we = bed(weekend);
  return {
    avg_sleep_min: Math.round(mean(recent.map((d) => d.sleep_min!))!),
    weeknight_bed: wk != null ? Math.round(wk) : null,
    weekend_bed: we != null ? Math.round(we) : null,
    shift_min: wk != null && we != null ? Math.round(we - wk) : null,
    nights: recent.length,
  };
}

export function sleepPreferences(r: SleepRhythm | null): Preference[] {
  if (!r) return [];
  const out: Preference[] = [];
  const h = Math.floor(r.avg_sleep_min / 60);
  const m = r.avg_sleep_min % 60;
  if (r.avg_sleep_min < 390) {
    out.push({
      key: "sleep_debt",
      area: "sleep",
      text: `За последние 2 недели вы спите в среднем ${h} ч ${m} мин, поэтому сейчас главное в советах — сон.`,
      rule: `Средний сон за 2 недели ${h} ч ${m} мин (меньше 6,5 ч): сон в приоритете, не ставь ранние тяжёлые тренировки за счёт сна, задача про отбой каждый день.`,
    });
  }
  if (r.shift_min != null && r.shift_min >= 60 && r.weeknight_bed != null && r.weekend_bed != null) {
    out.push({
      key: "sleep_weekend_shift",
      area: "sleep",
      text: `В выходные вы ложитесь примерно на ${Math.round(r.shift_min / 15) * 15} минут позже (${minutesToClock(r.weekend_bed)} вместо ${minutesToClock(r.weeknight_bed)}): советую держать время подъёма ровным.`,
      rule: `Отбой в выходные в среднем на ${r.shift_min} мин позже, чем в будни (${minutesToClock(r.weekend_bed)} против ${minutesToClock(r.weeknight_bed)}): советуй ровное время подъёма и постепенный сдвиг отбоя, особенно в воскресенье вечером.`,
    });
  }
  return out;
}

export interface Learned {
  preferences: Preference[];
  alcohol: AlcoholRhythm | null;
  sleep: SleepRhythm | null;
}

/** Everything above in one go (the morning advice and the «Итоги» page use the same list). */
export function learnedAboutPerson(input: {
  today: string;
  feedback: FeedbackRow[];
  tasks: TaskStats | null;
  alcohol: Array<{ date: string; std_drinks: number }>;
  sleepDays: Array<{ date: string; sleep_min: number | null; bedtime_min: number | null }>;
}): Learned {
  const alcohol = alcoholRhythm(input.alcohol, input.today);
  const sleep = sleepRhythm(input.sleepDays, input.today);
  return {
    preferences: [
      ...feedbackPreferences(input.feedback, input.today),
      ...taskPreferences(input.tasks),
      ...sleepPreferences(sleep),
      ...alcoholPreferences(alcohol),
    ],
    alcohol,
    sleep,
  };
}
