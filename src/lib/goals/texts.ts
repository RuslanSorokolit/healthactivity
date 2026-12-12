/**
 * Russian wording for goals. Pure, safe on the server and the client.
 * Rules (copy-style): verbs in titles, correct plurals, decimal comma, no abbreviations, gender-neutral.
 */
import { fmt, round } from "../utils/num";
import { daysBetween, formatDayRu, formatMinutes, plural } from "../utils/dates";
import { YEARS, yearsWord } from "../body-age/texts";
import type { FactorKey, Sex } from "../body-age/model";
import { fatNorm } from "../body-age/model";
import { KIND_INFO, type Assessment, type GoalKind, type PaceStatus, type UnsafeReason, type Verdict } from "./model";

export const KIND_LABEL: Record<GoalKind, string> = {
  body_age: "Возраст тела",
  weight: "Вес",
  body_fat: "Жир в теле",
  vo2max: "Выносливость (VO2max)",
  rhr: "Пульс покоя",
  hrv: "HRV",
  steps: "Шаги в день",
  sleep: "Сон за ночь",
  training: "Тренировки в неделю",
  alcohol: "Алкоголь в неделю",
  water: "Вода в день",
  custom: "Своя цель",
};

/** Default title with a verb, for goals saved without one (older weight goals) and for the manual list. */
export const KIND_TITLE: Record<GoalKind, string> = {
  body_age: "Омолодить тело",
  weight: "Прийти к весу",
  body_fat: "Снизить процент жира",
  vo2max: "Поднять выносливость",
  rhr: "Снизить пульс покоя",
  hrv: "Поднять HRV",
  steps: "Больше ходить",
  sleep: "Спать дольше",
  training: "Тренироваться регулярно",
  alcohol: "Пить меньше алкоголя",
  water: "Пить больше воды",
  custom: "Своя цель",
};

export const KIND_EMOJI: Record<GoalKind, string> = {
  body_age: "🧬",
  weight: "⚖️",
  body_fat: "📉",
  vo2max: "🫀",
  rhr: "❤️",
  hrv: "📈",
  steps: "👟",
  sleep: "🌙",
  training: "🏋️",
  alcohol: "🍷",
  water: "💧",
  custom: "🎯",
};

/** Unit word as people say it after the number. */
export function unitAfter(kind: GoalKind, v: number, customUnit?: string | null): string {
  const r = round(v, KIND_INFO[kind].digits);
  const fraction = !Number.isInteger(r);
  switch (kind) {
    case "body_age":
      return fraction ? "года" : YEARS(r);
    case "weight":
      return "кг";
    case "body_fat":
      return "%";
    case "vo2max":
      return "мл/кг/мин";
    case "rhr":
      return "уд/мин";
    case "hrv":
      return "мс";
    case "steps":
      return plural(Math.round(v), ["шаг", "шага", "шагов"]);
    case "sleep":
      return "";
    case "training":
      return fraction ? "тренировки" : plural(r, ["тренировка", "тренировки", "тренировок"]);
    case "alcohol":
      return fraction ? "порции" : plural(r, ["порция", "порции", "порций"]);
    case "water":
      return "л";
    case "custom":
      return customUnitAfter(r, customUnit);
  }
}

/** Common words for custom goals, so the number agrees: «4 раза», «25 минут», «1,5 километра». */
const CUSTOM_UNITS: Array<[string, string, string]> = [
  ["раз", "раза", "раз"],
  ["повторение", "повторения", "повторений"],
  ["подтягивание", "подтягивания", "подтягиваний"],
  ["отжимание", "отжимания", "отжиманий"],
  ["приседание", "приседания", "приседаний"],
  ["минута", "минуты", "минут"],
  ["секунда", "секунды", "секунд"],
  ["час", "часа", "часов"],
  ["день", "дня", "дней"],
  ["неделя", "недели", "недель"],
  ["километр", "километра", "километров"],
  ["метр", "метра", "метров"],
  ["круг", "круга", "кругов"],
  ["страница", "страницы", "страниц"],
  ["книга", "книги", "книг"],
  ["стакан", "стакана", "стаканов"],
  ["тренировка", "тренировки", "тренировок"],
  ["шаг", "шага", "шагов"],
];

function customUnitAfter(v: number, unit?: string | null): string {
  const u = (unit ?? "").trim();
  const forms = CUSTOM_UNITS.find((f) => f.includes(u.toLowerCase()));
  if (!forms) return u;
  return Number.isInteger(v) ? plural(v, forms) : forms[1];
}

/** «43 года», «85,5 кг», «7 ч 30 мин», «10 000 шагов», «2,5 л». */
export function valueText(kind: GoalKind, v: number | null | undefined, customUnit?: string | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (kind === "sleep") return formatMinutes(Math.round((v * 60) / 5) * 5);
  const digits = kind === "steps" ? 0 : kind === "body_age" ? 0 : KIND_INFO[kind].digits;
  const shown = kind === "steps" ? Math.round(v / 10) * 10 : v;
  const unit = unitAfter(kind, shown, customUnit);
  return unit ? `${fmt(shown, digits)} ${unit}` : fmt(shown, digits);
}

/** «в неделю» / «в день» after habits that are counted per period. */
export function perText(kind: GoalKind): string {
  return kind === "training" || kind === "alcohol" ? " в неделю" : kind === "steps" || kind === "water" ? " в день" : "";
}

export const VERDICT: Record<Verdict, { label: string; tone: "good" | "accent" | "warning" | "bad" | "muted" }> = {
  done: { label: "Достигнута", tone: "good" },
  realistic: { label: "Реально", tone: "good" },
  ambitious: { label: "Амбициозно", tone: "accent" },
  unrealistic: { label: "Пока нереально", tone: "warning" },
  unsafe: { label: "Не советуем", tone: "bad" },
  unknown: { label: "Без прогноза", tone: "muted" },
};

/** «через 20 недель», «через 3 месяца», «через год и 2 месяца». */
export function inTime(weeks: number): string {
  if (weeks <= 6) return `через ${weeks} ${plural(weeks, ["неделю", "недели", "недель"])}`;
  const months = Math.round(weeks / 4.345);
  if (months < 12) return `через ${months} ${plural(months, ["месяц", "месяца", "месяцев"])}`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  const years = y === 1 ? "год" : `${y} ${plural(y, ["год", "года", "лет"])}`;
  return m ? `через ${years} и ${m} ${plural(m, ["месяц", "месяца", "месяцев"])}` : `через ${years}`;
}

const day = (iso: string, today: string) => formatDayRu(iso, { year: iso.slice(0, 4) !== today.slice(0, 4) });

/** The main honest sentence under a goal. */
export function verdictText(a: Assessment, o: { today: string; deadline: string | null; unit?: string | null; vo2Needed?: number | null; vo2Now?: number | null }): string {
  const v = (x: number | null) => valueText(a.kind, x, o.unit);
  const real = a.weeksReal != null && a.etaReal ? `${inTime(a.weeksReal)}, к ${day(a.etaReal, o.today)}` : null;
  const fast = a.weeksFast != null && a.etaFast ? `${inTime(a.weeksFast)}, к ${day(a.etaFast, o.today)}` : null;
  switch (a.verdict) {
    case "done":
      return "Цель уже достигнута. Можно держать результат или поставить следующую.";
    case "unknown":
      return a.kind === "hrv"
        ? "HRV растёт от сна, выносливости и меньшего количества алкоголя, но насколько, заранее сказать нельзя: он очень индивидуален. Покажем, как он меняется."
        : a.kind === "custom"
          ? "Часы эту цель не измеряют. Отмечайте результат сами: приложение покажет прогресс, а советы дня будут учитывать цель."
          : "Пока нет данных для прогноза. Он появится, когда часы пришлют нужные измерения.";
    case "unsafe":
      return "";
    case "realistic":
      if (o.deadline && real) {
        const spare = daysBetween(a.etaReal!, o.deadline);
        return spare >= 14
          ? `Успеваете с запасом: спокойным темпом цель будет ${real}, раньше срока.`
          : `Успеваете к сроку спокойным темпом: цель будет ${real}.`;
      }
      return fast && fast !== real ? `Спокойным темпом цель будет ${real}. Если делать всё по максимуму, ${fast}.` : `Спокойным темпом цель будет ${real}.`;
    case "ambitious":
      if (o.deadline) {
        return `К ${day(o.deadline, o.today)} получится только по максимуму, без пропусков. ${
          real ? `Спокойным темпом цель будет ${real}.` : `Спокойным темпом к этой дате реально выйти на ${v(a.atDeadline)}.`
        }`;
      }
      return `Получится только по максимуму, без пропусков: ${fast}. Спокойным темпом через год реально выйти на ${v(a.bestYear)}.`;
    case "unrealistic": {
      if (o.deadline) {
        const target = real ? ` Сама цель реальна ${real}.` : fast ? ` Сама цель достижима только по максимуму: ${fast}.` : "";
        return `К ${day(o.deadline, o.today)} не успеть даже по максимуму: к этой дате реально выйти на ${v(a.atDeadline)}.${target}`;
      }
      const best = a.bestEver != null && a.bestYear != null && a.bestEver !== a.bestYear ? `, а по максимуму — примерно на ${v(a.bestEver)}` : "";
      let need = "";
      if (a.kind === "body_age") {
        need =
          o.vo2Needed != null
            ? ` Чтобы выйти на ${v(a.target)}, нужна выносливость (VO2max) около ${fmt(o.vo2Needed)}${o.vo2Now != null ? ` при нынешних ${fmt(o.vo2Now, 1)}` : ""}: такая бывает у спортсменов, которые годами тренируют выносливость.`
            : ` Так низко возраст тела не опускается даже у спортсменов с отличной выносливостью.`;
      }
      return `Даже по максимуму за 3 года не получается. Спокойным темпом через год реально выйти на ${v(a.bestYear)}${best}.${need}`;
    }
  }
}

/** Why a target is not advised, with a healthy alternative. */
export function unsafeText(reason: UnsafeReason, o: { heightCm?: number | null; sex?: Sex | null; age?: number | null }): string {
  switch (reason) {
    case "bmi_low": {
      const min = o.heightCm ? round(18.5 * (o.heightCm / 100) ** 2, 0) : null;
      return `Такой вес ниже нормы для вашего роста: индекс массы тела меньше 18,5. Это вредно, вместе с жиром уходят мышцы и прочность костей.${min ? ` Самый лёгкий здоровый вес — около ${fmt(min)} кг.` : ""}`;
    }
    case "fat_low": {
      const [low, hi] = o.sex ? fatNorm(o.sex, o.age ?? 40) : [10, 25];
      return `Жира меньше ${fmt(low)} % — ниже нормы для вашего пола и возраста. Это вредно для гормонов и иммунитета. Здоровая цель — от ${fmt(low)} до ${fmt(hi)} %.`;
    }
    case "sleep_short":
      return "Меньше 6,5 часа сна по часам — это недосып: хуже восстановление, внимание и обмен веществ. Цель — от 7 до 8 часов.";
    case "sleep_long":
      return "Больше 9,5 часа сна не полезнее: в исследованиях долгий сон связан с худшим здоровьем. Цель — от 7 до 9 часов.";
    case "water_high":
      return "Больше 4,5 литра в день без жары и тяжёлых тренировок не нужно, а много воды сразу вымывает соль. Обычно хватает 2–3 литров.";
    case "steps_extreme":
      return "Больше 40 000 шагов в день — это 6–7 часов ходьбы. Польза для здоровья растёт примерно до 10–12 тысяч шагов.";
    case "rhr_low":
      return "Пульс покоя ниже 40 бывает только у спортсменов на выносливость. Специально к нему стремиться не нужно.";
    case "training_rest":
      return "Больше 10 тренировок в неделю без дней отдыха — риск перетренироваться и получить травму.";
  }
}

export function paceText(status: PaceStatus, kind: GoalKind, planned: number | null, unit?: string | null): string | null {
  switch (status) {
    case "early":
      return null;
    case "ahead":
      return `Опережаете план: по плану сейчас было бы ${valueText(kind, planned, unit)}.`;
    case "on_track":
      return "Идёте по плану.";
    case "behind":
      return `Отстаёте от плана: по плану сейчас было бы ${valueText(kind, planned, unit)}.`;
  }
}

export const FACTOR_ACTION: Record<FactorKey, string> = {
  fitness: "Кардио 3–4 раза в неделю по 30–45 минут, раз в неделю — интервалы: 4 раза по 4 минуты тяжело",
  body: "Снижать вес по 0,5 % в неделю, с силовыми и белком",
  steps: "Шагов до 10 000 в день, прибавляя по 500 в неделю",
  sleep: "Спать 7–8 часов: ложиться на 10–15 минут раньше каждую неделю",
  rhythm: "Ложиться и вставать в одно время, разброс не больше получаса",
  alcohol: "Алкоголя не больше 7 порций в неделю",
  rhr: "Пульс покоя снизится сам от кардио, сна и меньшего количества алкоголя",
};

/** Concrete steps for a goal, computed from the person's numbers. */
export function actionsFor(kind: GoalKind, o: { now: number | null; target: number | null; weightKg?: number | null; vo2Measured?: boolean; weightForFat?: number | null }): string[] {
  const w = o.weightKg ?? null;
  const step = (n: number, s: number) => fmt(Math.round(n / s) * s);
  switch (kind) {
    case "body_age":
      return o.vo2Measured === false
        ? ["Раз в неделю пробежка или быстрая ходьба 15–20 минут на улице: часы начнут измерять VO2max, и прогноз станет точнее."]
        : [];
    case "weight":
      if (o.now != null && o.target != null && o.target > o.now) {
        return [
          "Есть на 250–300 ккал больше, чем тратите: так растут мышцы, а не жир.",
          `Белка около ${step(1.8 * o.now, 10)} г в день.`,
          "Силовые 3–4 раза в неделю, постепенно прибавляя веса.",
        ];
      }
      return [
        w ? `Есть примерно на ${step(w * 0.005 * 7700 / 7, 50)} ккал меньше, чем тратите: это минус 0,5 % веса в неделю.` : "Небольшой дефицит калорий: минус 0,5 % веса в неделю.",
        w ? `Белка ${step(1.6 * (o.target ?? w), 10)}–${step(2.2 * (o.target ?? w), 10)} г в день и силовые 2–3 раза в неделю, чтобы уходил жир, а не мышцы.` : "Белок и силовые 2–3 раза в неделю, чтобы уходил жир, а не мышцы.",
        "Взвешиваться утром 2–3 раза в неделю: важен средний вес, а не один день.",
      ];
    case "body_fat":
      return [
        o.weightForFat ? `Для этого вес около ${fmt(round(o.weightForFat, 1), 1)} кг при сохранённых мышцах.` : "Снижать вес по 0,5 % в неделю, сохраняя мышцы.",
        "Силовые 2–3 раза в неделю и белок 1,6–2,2 г на кг веса.",
        "Взвешиваться на умных весах в одно время, утром натощак: так процент жира скачет меньше.",
      ];
    case "vo2max":
      return [
        "Кардио 3–4 раза в неделю по 30–45 минут в темпе, когда можно говорить, но не петь.",
        "Раз в неделю интервалы: 4 раза по 4 минуты тяжело, между ними 3 минуты легко.",
        "Часы меряют VO2max после бега или быстрой ходьбы на улице: делайте такую тренировку хотя бы раз в неделю.",
      ];
    case "rhr":
      return ["Кардио 3–4 раза в неделю по 30–45 минут.", "Сон 7–8 часов.", "Меньше алкоголя по вечерам: он поднимает пульс ночью."];
    case "steps":
      return o.now != null
        ? [
            `На этой неделе — ${step(o.now + 500, 100)} шагов в день, через месяц — ${step(Math.min(o.target ?? Infinity, o.now + 2000), 100)}.`,
            "Прогулка 15 минут после еды — это около 1 500 шагов.",
          ]
        : ["Прибавляйте по 500 шагов в день каждую неделю."];
    case "sleep":
      return ["Ложиться на 10–15 минут раньше каждую неделю.", "Вставать в одно время, в выходные тоже.", "Без кофе и крепкого чая после 14:00."];
    case "training":
      return ["Прибавлять по одной тренировке раз в 2–3 недели.", "Дни тренировок лучше решить заранее: в разделе «План» можно составить расписание."];
    case "alcohol":
      return ["Заранее решить, в какие дни и сколько.", "Записывать каждую порцию в журнал: приложение посчитает неделю.", "Чередовать со стаканом воды."];
    case "water":
      return ["Стакан воды сразу после пробуждения и к каждой еде.", "Бутылка воды на столе и в сумке."];
    case "hrv":
      return ["Сон 7–8 часов в одно и то же время.", "Кардио 3–4 раза в неделю.", "Меньше алкоголя: после него HRV падает на 1–3 ночи."];
    case "custom":
      return [];
  }
}

export function yearsGain(years: number): string {
  return `−${fmt(Math.abs(years), 1)} ${yearsWord(years)}`;
}

/** Where the paces come from (shown under «Откуда цифры»). */
export const GOAL_SOURCES = [
  "Похудение: 0,5–1 % веса в неделю — рекомендации NHLBI (США) и NICE (Великобритания).",
  "Набор мышц: 0,25–0,5 % веса в неделю — Iraki et al., Sports 2019.",
  "Выносливость: +16 % VO2max за год у нетренированных, больше половины — за первые 3 месяца (Scharhag-Rosenberger et al., Med Sci Sports Exerc 2009); интервалы 4 по 4 минуты — Helgerud et al., 2007.",
  "Пульс покоя: −6 % примерно за 12 недель кардио (Reimers et al., J Clin Med 2018).",
  "Возраст тела: та же модель, что на странице «Возраст тела», шаг за шагом вперёд.",
];
