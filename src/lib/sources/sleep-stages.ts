/**
 * Sleep stage names as phones print them. Apple's Shortcuts and some exports give the stage as
 * a word in the phone's language («Повільний» on a Ukrainian iPhone means Core sleep), so the
 * word list covers the languages friends' phones may use. A word nobody listed comes back as
 * "unknown" (never silently as "asleep"), so the caller can still count it and say so.
 */
export type SleepStage = "deep" | "rem" | "core" | "awake" | "inbed" | "asleep" | "unknown";

/** HKCategoryValueSleepAnalysis raw values. */
export const APPLE_STAGE_CODES: Record<number, SleepStage> = { 0: "inbed", 1: "asleep", 2: "awake", 3: "core", 4: "deep", 5: "rem" };

/** Order matters: the first match wins ("Awake in bed" is awake; «Быстрый сон» is REM, not plain sleep). */
const STAGE_WORDS: Array<[RegExp, SleepStage]> = [
  [/awake|wach|éveil|eveil|réveil|reveil|despiert|acordad|svegli|czuwa|uyan|бодр|бадьор|просып|прокид|пробужд|неспан|не спит|не спить|без сн/, "awake"],
  [/deep|tief|profond|profund|głęb|gleb|derin|глубок|глибок/, "deep"],
  [/\brem\b|paradox|быстр|швидк/, "rem"],
  [/core|light|kern|leicht|essentiel|essenzial|essencial|esencial|básic|basic|léger|leger|ligero|\bleve\b|podstaw|lekki|płytk|hafif|çekirdek|основн|легк|лёгк|ядр|повільн|медлен|поверхн/, "core"],
  [/in ?bed|bett|au lit|\blit\b|cama|letto|łóżk|lozk|yatak|кроват|постел|ліжк/, "inbed"],
  [/asleep|sleep|unspecified|schlaf|sommeil|sueño|sueno|sonno|\bsono\b|\bsen\b|uyku|сон|сна|спит|спить|спав|не указ|не вказ/, "asleep"],
];

export function sleepStageOf(text: string): SleepStage {
  const s = text.trim().toLowerCase();
  if (!s) return "unknown";
  if (/^\d$/.test(s)) return APPLE_STAGE_CODES[Number(s)] ?? "unknown";
  for (const [re, stage] of STAGE_WORDS) if (re.test(s)) return stage;
  return "unknown";
}
