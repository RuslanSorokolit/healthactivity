import { z } from "zod";

/** Longest name other people see in ratings, challenges and the feed. */
export const NAME_MAX = 60;

/** Angle brackets are what turns text into page code, so a name may never hold them. The database checks the same rule. */
const CODE_CHARS = /[<>]/;

/**
 * The rule for a person's display name, shared by sign-up, the questionnaire and Settings.
 * A name is plain text: angle brackets are refused with a clear message instead of being stored.
 */
export const personName = z
  .string()
  .trim()
  .min(1, "Как к вам обращаться?")
  .max(NAME_MAX, `Имя слишком длинное: не больше ${NAME_MAX} знаков.`)
  .refine((v) => !CODE_CHARS.test(v), "В имени нельзя использовать знаки < и >.");
