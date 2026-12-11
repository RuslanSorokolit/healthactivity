/**
 * Russian wording for the body-age screens. Pure, safe on the server and the client.
 */
import { fmt, round } from "../utils/num";
import { plural } from "../utils/dates";
import { fatNorm, type BodyAgeResult, type FactorKey, type Lever, type LeverKey, type Missing, type Sex } from "./model";

/** «1 порция», «3 порции», «1,5 порции» (a fraction takes the genitive singular). */
const portionsWord = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? plural(r, ["порция", "порции", "порций"]) : "порции";
};

export const YEARS = (n: number) => plural(Math.abs(Math.round(n)), ["год", "года", "лет"]);

/** Word after a number shown with one decimal: «0,7 года», «1 год», «5 лет». */
export function yearsWord(v: number): string {
  const r = Math.round(Math.abs(v) * 10) / 10;
  return Number.isInteger(r) ? plural(r, ["год", "года", "лет"]) : "года";
}

/** «+1,2 года» / «−0,6 года» / «+2 года» for factor rows («г.» read as grams next to weight). */
export function yearsShort(v: number): string {
  if (Math.abs(v) < 0.05) return "0";
  const r = Math.abs(round(v, 1));
  return `${v > 0 ? "+" : "−"}${fmt(r, 1)} ${yearsWord(r)}`;
}

/**
 * The body age as shown: the passport age (whole years, as people say it) plus the rounded gap.
 * So the big number always agrees with «как по паспорту» / «на 2 года старше паспорта».
 */
export function shownAge(bodyAge: number, delta: number): number {
  return Math.floor(bodyAge - delta) + Math.round(delta);
}

/** «на 4 года старше паспорта» / «на 2 года моложе» / «как по паспорту». */
export function deltaText(delta: number): string {
  const d = Math.round(delta);
  if (d === 0) return "как по паспорту";
  return `на ${Math.abs(d)} ${YEARS(d)} ${d > 0 ? "старше" : "моложе"} паспорта`;
}

export const FACTOR_LABEL: Record<FactorKey, string> = {
  fitness: "Выносливость (VO2max)",
  rhr: "Пульс покоя",
  body: "Вес, жир и талия",
  steps: "Шаги",
  sleep: "Сон",
  rhythm: "Режим сна",
  alcohol: "Алкоголь",
};

function hoursText(h: number): string {
  const min = Math.round(h * 60);
  return `${Math.floor(min / 60)} ч ${String(min % 60).padStart(2, "0")} мин`;
}

const SOURCE_NAME: Record<string, string> = { garmin: "Garmin", apple_health: "Apple Watch", health_connect: "часы Android" };

/** The value shown on a factor row. */
export function factorValue(key: FactorKey, r: BodyAgeResult): string {
  const f = r.factors.find((x) => x.key === key);
  const v = f?.value ?? null;
  switch (key) {
    case "fitness":
      return r.vo2.method === "measured" ? `${fmt(r.vo2.value, 1)} · ${SOURCE_NAME[r.vo2.source] ?? "часы"}` : `≈ ${fmt(r.vo2.value, 1)} · оценка`;
    case "rhr":
      return v != null ? `${fmt(v)} уд/мин` : "—";
    case "body":
      if (r.body.by === "fat" && r.body.fatPct != null) {
        return `жир ${fmt(r.body.fatPct, 1)} %${r.body.visceral != null ? ` · висцеральный ${fmt(r.body.visceral)}` : ""}`;
      }
      if (r.body.by === "waist" && r.body.whtr != null) return `талия/рост ${fmt(r.body.whtr, 2)}`;
      return r.body.bmi != null ? `ИМТ ${fmt(r.body.bmi, 1)}` : "—";
    case "steps":
      return v != null ? `${fmt(Math.round(v / 100) * 100)} в день` : "—";
    case "sleep":
      return v != null ? hoursText(v) : "—";
    case "rhythm":
      return v != null ? `±${fmt(v)} мин` : "—";
    case "alcohol":
      return v != null ? `${fmt(v / 10, 1)} ${portionsWord(v / 10)} в неделю` : "—";
  }
}

/** One line under a factor: what is neutral and how it is counted. */
export function factorNote(key: FactorKey, r: BodyAgeResult, sex: Sex): string {
  const ageNow = Math.round(r.chronological);
  switch (key) {
    case "fitness": {
      const who = sex === "male" ? "мужчин" : "женщин";
      const fa = Math.round(r.vo2.fitnessAge);
      const like = fa <= 20 ? "выше, чем у среднего 20-летнего" : `как в среднем у ${fa}-летних`;
      const base = `Среднее у здоровых ${who} ${ageNow} лет — ${fmt(r.vo2.reference, 1)} (строгая норвежская планка HUNT); ваш уровень ${like}. Это главный фактор долголетия.`;
      return r.vo2.method === "measured"
        ? base
        : `${base} Часы VO2max ещё не измерили, поэтому оценка по пульсу, весу и тренировкам (формула NTNU, точность ±5).`;
    }
    case "rhr":
      return "60 уд/мин — без поправки. Каждые +10 уд/мин ≈ +1,7 года, ниже 60 — небольшой плюс.";
    case "body": {
      if (r.body.by === "fat" && r.body.fatPct != null) {
        const [, hi] = fatNorm(sex, r.chronological);
        const who = sex === "male" ? "мужчины" : "женщины";
        const eq = r.body.bmiEq != null ? ` По жиру ваше тело как при ИМТ ${fmt(r.body.bmiEq, 1)}${r.body.bmi != null ? ` (по весу и росту ${fmt(r.body.bmi, 1)})` : ""}.` : "";
        const visc = r.body.visceral != null ? " Висцеральный жир 1–9 — без поправки, выше — +0,2 года за каждую единицу." : "";
        return `По умным весам: до ${hi} % жира у ${who} ${Math.round(r.chronological)} лет — без поправки.${eq}${visc} Весы ошибаются на 3–5 %, важнее тренд.`;
      }
      return r.body.by === "waist" ? "Талия меньше половины роста — без поправки." : "ИМТ 18,5–25 — без поправки. Точнее считать по талии: внесите её в «Вес».";
    }
    case "steps":
      return "7 000 шагов в день — без поправки, польза растёт до 12 000 (после 60 лет — до 8 000).";
    case "sleep":
      return "По часам 6 ч 45 мин – 8 ч 45 мин — без поправки. Часы видят сон на 20–40 минут короче, чем кажется.";
    case "rhythm":
      return "Разброс середины сна по ночам. До 30 минут — бонус, больше часа — минус.";
    case "alcohol":
      return "По вашему журналу. До 10 порций (100 г спирта) в неделю — без поправки. Видно только вам.";
  }
}

export function missingFactorNote(key: FactorKey): string {
  switch (key) {
    case "steps":
      return "Мало дней с шагами — пока не учитываем";
    case "sleep":
      return "Мало ночей со сном — пока не учитываем";
    case "rhythm":
      return "Нужно 7+ ночей — пока не учитываем";
    default:
      return "Пока нет данных";
  }
}

const n0 = (v: number) => fmt(Math.round(v));

export function leverTitle(l: Lever): string {
  switch (l.key) {
    case "training":
      return "Кардио 3–4 раза в неделю";
    case "weight":
      return l.fatTo != null ? `Снизить жир до ${fmt(Math.round(l.fatTo))} %` : `Снизить вес до ${fmt(l.to, 1)} кг`;
    case "steps":
      return `${n0(l.to)} шагов в день`;
    case "sleep":
      return "Спать 7+ часов";
    case "rhythm":
      return "Ложиться в одно время";
    case "alcohol":
      return "Меньше алкоголя";
  }
}

export function leverText(l: Lever, vo2Measured: boolean): string {
  switch (l.key) {
    case "training":
      return vo2Measured
        ? `До пота и учащённого дыхания, по 30–45 минут; раз в неделю интервалы 4×4 минуты. За 3 месяца VO2max вырастет примерно с ${fmt(l.from, 1)} до ${fmt(l.to, 1)}, а пульс покоя обычно снижается на 3–5 ударов.`
        : "До пота и учащённого дыхания, по 30–45 минут: бег, велосипед, плавание, быстрая ходьба в горку. Раз в неделю — интервалы 4×4 минуты. Пульс покоя обычно снижается на 3–5 ударов за пару месяцев.";
    case "weight":
      if (l.fatFrom != null && l.fatTo != null) {
        return `Сейчас ${fmt(l.fatFrom, 1)} % жира и ${fmt(l.from, 1)} кг. Минус ${fmt(round(l.from - l.to, 1), 1)} кг жира при сохранении мышц (силовые 2 раза в неделю и достаточно белка) — вес около ${fmt(l.to, 1)} кг. Безопасный темп — 0,5–0,7 кг в неделю.`;
      }
      return `Сейчас ${fmt(l.from, 1)} кг, минус ${fmt(round(l.from - l.to, 1), 1)} кг. Безопасный темп — 0,5–0,7 кг в неделю.`;
    case "steps":
      return `Сейчас около ${n0(l.from)}. Прогулка 20–30 минут в день добавляет 2 500–3 500 шагов.`;
    case "sleep":
      return `Сейчас около ${hoursText(l.from)} по часам. Ложитесь на 30–45 минут раньше.`;
    case "rhythm":
      return `Сейчас середина сна гуляет на ±${n0(l.from)} мин. Цель — разброс до 30 минут, в выходные тоже.`;
    case "alcohol":
      return `Сейчас около ${fmt(l.from / 10, 1)} ${portionsWord(l.from / 10)} в неделю. Цель — не больше 7, лучше меньше.`;
  }
}

export const MISSING_TEXT: Record<Missing, string> = {
  birth_year: "год рождения",
  sex: "пол",
  rhr: "пульс покоя (наденьте часы хотя бы на 2 ночи)",
  body: "рост и вес",
};

export const LEVER_EMOJI: Record<LeverKey, string> = {
  training: "🏃",
  weight: "⚖️",
  steps: "👟",
  sleep: "🌙",
  rhythm: "⏰",
  alcohol: "🍷",
};

/** Why the estimate is still rough. */
export function preliminaryText(r: BodyAgeResult, coverageDays: number): string {
  const parts: string[] = [];
  if (coverageDays < 10) parts.push(`данные только за ${coverageDays} ${plural(coverageDays, ["день", "дня", "дней"])} из 28`);
  if (r.reasons.includes("pa_default")) parts.push("тренировки пока не видны — считаем как «иногда»");
  if (r.reasons.includes("pa_answer")) parts.push("тренировки пока взяты из анкеты");
  return parts.length ? `Предварительно: ${parts.join(", ")}. Через 2 недели с часами оценка станет точнее.` : "Предварительная оценка.";
}
