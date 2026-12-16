/**
 * Rough heights (px) of the cards on «Сегодня», measured on a 1440 px wide laptop (main column
 * ≈ 664 px, side column ≈ 428 px). They only decide which laptop column a card goes to, so being
 * off by a few lines is fine. Keep them free of things a tap on the page changes (number of meals,
 * ticked tasks): otherwise one tap could move a card to the other column.
 */
import type { Recommendation } from "@/lib/ai/recommendation";

/** Lines a text takes at about `perLine` characters per line; manual line breaks count too. */
export function textLines(text: string | null | undefined, perLine: number): number {
  if (!text) return 0;
  return text.split("\n").reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / perLine)), 0);
}

/** Section text (14 px) inside a quarter of the advice card. */
const SECTION_CHARS = 36;
const SECTION_LINE = 22.75;
/** A section's bold 17 px title. */
const TITLE_CHARS = 28;
const TITLE_LINE = 23.5;
/** Padding, label and 👍/👎 row of one advice section. */
const SECTION_BASE = 102;

/** «Совет на сегодня» with its four sections, in the wide main column. */
export function adviceHeight(c: Recommendation, opts: { planLine: boolean }): number {
  const meta = [c.training.duration_min > 0 ? `${c.training.duration_min} мин · ` : "", c.training.intensity, c.training.hr_low ? " · пульс 000–000" : ""].join("");
  const training =
    SECTION_BASE +
    textLines(c.training.title, TITLE_CHARS) * TITLE_LINE +
    textLines(meta, 38) * 20 +
    8 +
    textLines(c.training.details, SECTION_CHARS) * SECTION_LINE +
    (opts.planLine ? 20 : 0) +
    (c.plan_note ? 6 + textLines(`Почему: ${c.plan_note}`, SECTION_CHARS) * 20 : 0);
  const nutrition = SECTION_BASE + TITLE_LINE + 2 * 20 + 22 + textLines(c.nutrition.advice, SECTION_CHARS) * SECTION_LINE;
  const sleep = SECTION_BASE + TITLE_LINE + 4 + textLines(c.sleep.advice, SECTION_CHARS) * SECTION_LINE;
  // The focus section also has the timer / reaction test buttons (two rows).
  const focus = SECTION_BASE + textLines(`Лучшее окно ${c.focus.best_window}`, TITLE_CHARS) * TITLE_LINE + 4 + textLines(c.focus.advice, SECTION_CHARS) * SECTION_LINE + 80;
  const warnings = c.warnings.length ? 12 + c.warnings.reduce((s, w) => s + 32 + textLines(w, 70) * 20, 0) + 8 * (c.warnings.length - 1) : 0;
  return Math.round(
    180 + textLines(c.headline, 42) * 33 + textLines(c.summary, 76) * 24.5 + warnings + Math.max(training, nutrition) + Math.max(sleep, focus),
  );
}

/** The advice card before there is advice (a line and maybe a button). */
export const ADVICE_EMPTY = 170;
/** «Итоги недели» link. */
export const WEEKLY_LINK = 92;
/** «Составить план под вашу цель» link. */
export const PLAN_LINK = 86;

/** «После вчерашнего вечера», in the main column. */
export function hangoverHeight(tips: string[], withNote: boolean): number {
  return Math.round(100 + tips.reduce((s, t) => s + textLines(t, 70) * 21, 0) + 6 * Math.max(0, tips.length - 1) + (withNote ? 40 : 0));
}

/** «Задачи на сегодня». */
export function tasksHeight(titles: string[]): number {
  return Math.round(141 + titles.reduce((s, t) => s + Math.max(48, textLines(t, 40) * 21 + 10), 0) + 4 * Math.max(0, titles.length - 1));
}

/** Cycle card (women's accounts). */
export function cycleHeight(known: boolean): number {
  return known ? 316 : 294;
}

/** «Пора измерить талию»: a line and the one-field form. */
export const WAIST_CARD = 214;

/** «Укажите ваш пол». */
export const SEX_CARD = 190;

/** «Еда и вода сегодня»: counted with a meal or two whatever the real number, so adding food never moves the card. */
export function foodHeight(water: boolean): number {
  return 210 + (water ? 155 : 0);
}

/** «Ночь и день». */
export function nightHeight(sleep: { stages: boolean } | null): number {
  return sleep ? (sleep.stages ? 292 : 232) : 172;
}

/**
 * «Самочувствие и дела». The morning scales fold into one line in the evening once answered;
 * the bottom block is the evening summary, the morning question about yesterday, or a short line.
 */
export function checkinHeight(o: { weekGoal: boolean; folded: boolean; block: "today" | "yesterday" | "later"; goalQuestion: boolean }): number {
  const morning = o.folded ? 44 : 309 + 120;
  const bottom = o.block === "today" ? 210 : o.block === "yesterday" ? 123 : 40;
  return 140 + (o.weekGoal ? 48 : 0) + morning + 33 + bottom + (o.block !== "later" && o.goalQuestion ? 78 : 0);
}

/** «Возраст тела». */
export function bodyAgeHeight(o: { cache: boolean; lever: boolean }): number {
  return o.cache ? (o.lever ? 172 : 120) : 106;
}

/** «Цели»: title row plus one row per goal (at most 3). */
export function goalsHeight(n: number): number {
  return 84 + 78 * Math.min(3, n);
}

/** The points / streak / level strip at the bottom. */
export const PROGRESS_STRIP = 98;
