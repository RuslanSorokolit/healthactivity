import "server-only";
import { z } from "zod";
import { callStructured } from "../ai/client";
import type { AiSettings } from "../ai/models";
import { GOAL_KINDS } from "./model";

/**
 * Claude reads a goal written in words and returns the measure, the number and the date.
 * It never judges whether the goal is realistic: the app computes that from the data.
 */
export const GOAL_SYSTEM = `Ты разбираешь цели, которые человек написал своими словами в приложении о здоровье. Твоя задача — только понять, что он хочет: какой показатель, какое число, к какому сроку. Реальность цели и прогноз приложение считает само, ты их не оцениваешь и ничего не советуешь.

Показатели (kind) и единицы value:
- body_age — возраст тела (биологический, фитнес-возраст), в годах. «Хочу биологический возраст 28» → 28.
- weight — вес, в кг (фунты переведи в кг). «Похудеть до 85» → 85.
- body_fat — процент жира в теле, %.
- vo2max — выносливость, VO2max (МПК), мл/кг/мин.
- rhr — пульс покоя, ударов в минуту.
- hrv — вариабельность пульса (HRV), мс.
- steps — шаги в день.
- sleep — сон за ночь, в часах десятичной дробью (7 ч 30 мин → 7.5).
- training — тренировки в неделю, штук.
- alcohol — алкоголь в неделю, в стандартных порциях по 10 г спирта: бокал вина 150 мл ≈ 1.4, бутылка пива 0,5 л 5 % ≈ 2, 50 мл крепкого ≈ 1.3. «Не пить» → 0.
- water — вода в день, в литрах.
- custom — всё остальное, что нельзя измерить часами: «подтянуться 10 раз», «пробежать 5 км за 25 минут», «научиться жонглировать», «меньше сладкого». Для custom заполни unit (единица после числа: «раз», «минут на 5 км», «км») или null, и lower_is_better (true, если меньше — лучше, например время на дистанции).

Как заполнять:
- value_type: absolute — человек назвал итоговое число («до 85 кг», «10 000 шагов»); change — изменение со знаком («сбросить 10 кг» → −10, «на 2000 шагов больше» → 2000, «пульс на 5 ниже» → −5); percent_change — изменение в процентах со знаком («VO2max на 10 % выше» → 10).
- value: число из текста. Если числа нет («хочу больше спать», «хочу помолодеть»), value = null — приложение само предложит реальное число. Не придумывай число за человека.
- deadline: дата YYYY-MM-DD или null, если срока нет. Сегодняшняя дата и год рождения есть в сообщении. «К лету» → 1 июня ближайшего лета; «к новому году» → 31 декабря; «через 3 месяца» → сегодня плюс 3 месяца; «к 40 годам» → 1 июля года, когда исполнится 40.
- title: короткое название цели с глаголом, до 50 символов, без «я хочу» и без срока: «Омолодить тело до 28 лет», «Сбросить вес до 85 кг», «Проходить 10 000 шагов в день», «Спать по 7,5 часа», «Подтягиваться 10 раз». Если числа нет — без числа: «Спать дольше». Безличная форма, без родовых окончаний.
- Если в тексте несколько целей — верни каждую отдельно (не больше трёх).
- question: если в тексте нет ни одной цели, которую можно поставить (приветствие, вопрос не о цели, бессмыслица), goals пустой, а question — короткий вопрос по-русски, что человек хочет изменить. Иначе question = null.

Язык названий: естественный русский, десятичная запятая, без сокращений.`;

export const GoalParseSchema = z.object({
  goals: z.array(
    z.object({
      kind: z.enum(GOAL_KINDS),
      title: z.string(),
      value: z.number().nullable(),
      value_type: z.enum(["absolute", "change", "percent_change"]),
      deadline: z.string().nullable(),
      unit: z.string().nullable(),
      lower_is_better: z.boolean(),
    }),
  ),
  question: z.string().nullable(),
});
export type GoalParse = z.infer<typeof GoalParseSchema>;

export async function parseGoalWords(o: { userId: string; settings: AiSettings | null | undefined; text: string; today: string; birthYear: number | null }): Promise<GoalParse> {
  const { data } = await callStructured({
    userId: o.userId,
    task: "goal",
    settings: o.settings,
    system: GOAL_SYSTEM,
    effort: "low",
    maxTokens: 4000,
    schema: GoalParseSchema,
    content: [
      {
        type: "text",
        text: `Сегодня ${o.today}. Год рождения: ${o.birthYear ?? "не указан"}.\nТекст человека:\n«${o.text}»`,
      },
    ],
  });
  return data;
}
