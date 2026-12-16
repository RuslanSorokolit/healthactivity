// Notification texts. Pure: no database, safe to test. Short enough for a lock screen,
// and never anything private (alcohol, weight, food) in them.

import { clip, type PushMessage } from "./prefs";
import type { ChallengeReminder } from "../challenges/reminders";

type DayType = "hard" | "moderate" | "easy" | "rest";

const DAY_TYPE: Record<DayType, string> = {
  hard: "Тяжёлый день",
  moderate: "Умеренный день",
  easy: "Лёгкий день",
  rest: "День отдыха",
};

const quote = (title: string) => `«${clip(title, 60)}»`;
const challengeUrl = (id: string) => `/people/challenge?id=${id}`;

/** The morning plan is ready. */
export function morningMessage(content: { day_type?: string; headline?: string } | null | undefined): PushMessage {
  const type = DAY_TYPE[content?.day_type as DayType];
  return {
    kind: "morning",
    title: type ? `${type}: план готов ☀️` : "План на сегодня готов ☀️",
    body: clip(content?.headline || "Откройте приложение, чтобы посмотреть советы на день."),
    url: "/",
    tag: "morning",
  };
}

/** 21:00: when to go to bed tonight, from today's plan. Null when there is nothing useful to say. */
export function eveningMessage(content: { sleep?: { bedtime?: string; advice?: string } } | null | undefined): PushMessage | null {
  const bedtime = content?.sleep?.bedtime?.trim();
  if (!bedtime) return null;
  const advice = content?.sleep?.advice?.trim();
  const time = /^\d{1,2}:\d{2}$/.test(bedtime) ? `в ${bedtime}` : bedtime;
  return {
    kind: "evening",
    title: "Скоро пора спать 🌙",
    body: clip(advice ? `Сегодня лучше лечь ${time}. ${advice}` : `Сегодня лучше лечь ${time}.`),
    url: "/",
    tag: "evening",
  };
}

/** Monday: the weekly review is ready. A fixed text: Claude's headline may mention weight or alcohol. */
export function weeklyMessage(): PushMessage {
  return {
    kind: "morning",
    title: "Итоги недели готовы 📊",
    body: "Посмотрите, как прошла неделя и на чём сосредоточиться дальше.",
    url: "/insights",
    tag: "weekly",
  };
}

export interface ChallengeRef {
  id: string;
  title: string;
}

export function inviteMessage(c: ChallengeRef, from: string): PushMessage {
  return {
    kind: "challenges",
    title: `${from} бросает вам вызов ⚔️`,
    body: `${quote(c.title)}. Откройте, чтобы принять или отказаться.`,
    url: challengeUrl(c.id),
    tag: `ch-${c.id}`,
  };
}

export function responseMessage(c: ChallengeRef, who: string, accepted: boolean): PushMessage {
  return {
    kind: "challenges",
    title: accepted ? `${who}: вызов принят 💪` : `${who}: отказ от вызова`,
    body: accepted ? `${quote(c.title)}. Соревнование началось!` : quote(c.title),
    url: challengeUrl(c.id),
    tag: `ch-${c.id}`,
  };
}

export function proofMessage(c: ChallengeRef, who: string): PushMessage {
  return {
    kind: "challenges",
    title: `${who}: новое доказательство 📸`,
    body: `${quote(c.title)}. Посмотрите и решите: засчитать или нет.`,
    url: challengeUrl(c.id),
    tag: `ch-${c.id}-proof`,
  };
}

export function verdictMessage(c: ChallengeRef, approved: boolean): PushMessage {
  return {
    kind: "challenges",
    title: approved ? "Ваше доказательство засчитали ✅" : "Доказательство не засчитали",
    body: approved ? quote(c.title) : `${quote(c.title)}. Можно прислать новое.`,
    url: challengeUrl(c.id),
    tag: `ch-${c.id}`,
  };
}

/** Nobody answered the invitation in time: only the author hears about it. */
export function noAnswerMessage(c: ChallengeRef): PushMessage {
  return {
    kind: "challenges",
    title: "Вызов не состоялся",
    body: `${quote(c.title)}: никто не ответил вовремя.`,
    url: challengeUrl(c.id),
    tag: `ch-${c.id}`,
  };
}

function names(list: string[]): string {
  if (list.length <= 2) return list.join(" и ");
  return `${list.slice(0, 2).join(", ")} и ещё ${list.length - 2}`;
}

/**
 * The result of a finished challenge for one player.
 * `winners` are the other winners' names (without this player).
 */
export function resultMessage(
  c: ChallengeRef & { kind: "metric" | "custom"; mode: "most" | "target" },
  me: { won: boolean; xp?: number },
  otherWinners: string[],
): PushMessage {
  let body: string;
  if (c.kind === "custom") {
    if (me.won) body = otherWinners.length ? `🏆 Вы справились! Вместе с вами: ${names(otherWinners)}.` : "🏆 Вы справились!";
    else body = otherWinners.length ? `Справились: ${names(otherWinners)}. В следующий раз получится!` : "Никто не справился. Может, ещё раз?";
  } else if (c.mode === "target") {
    if (me.won) body = "🎯 Вы дошли до цели!";
    else body = otherWinners.length ? `Цели достигли: ${names(otherWinners)}. В следующий раз получится!` : "До цели никто не дошёл.";
  } else if (me.won) {
    body = otherWinners.length ? "🏆 Ничья, вы среди победителей!" : "🏆 Вы победили!";
  } else {
    body = otherWinners.length
      ? `🏆 ${otherWinners.length > 1 ? "Победители" : "Победитель"}: ${names(otherWinners)}. Реванш?`
      : "За эти дни данные с часов не пришли.";
  }
  if (me.xp) body = `${body} +${me.xp} XP`;
  return {
    kind: "challenges",
    title: `Итоги: ${quote(c.title)}`,
    body: clip(body),
    url: challengeUrl(c.id),
    tag: `ch-${c.id}`,
  };
}

/** The result of a team challenge for one player. */
export function teamResultMessage(c: ChallengeRef, teams: Array<{ name: string; emoji: string }>, myTeam: 1 | 2 | null, winner: 1 | 2 | null, xp = 0): PushMessage {
  const w = winner ? teams[winner - 1] : null;
  const text = !w
    ? "Ничья: команды набрали поровну."
    : myTeam === winner
      ? `🏆 Ваша команда ${w.emoji} ${clip(w.name, 30)} победила!`
      : `Победила команда ${w.emoji} ${clip(w.name, 30)}. Реванш?`;
  const body = clip(xp ? `${text} +${xp} XP` : text);
  return { kind: "challenges", title: `Итоги: ${quote(c.title)}`, body, url: challengeUrl(c.id), tag: `ch-${c.id}` };
}

/** Afternoon and evening reminders about a challenge (never anyone else's numbers). */
export function reminderMessage(c: ChallengeRef, r: ChallengeReminder): PushMessage {
  const base = { kind: "challenges" as const, url: challengeUrl(c.id), tag: `ch-${c.id}-remind` };
  switch (r.kind) {
    case "invite":
      return { ...base, title: `${r.from} ждёт ответа на вызов ⚔️`, body: `${quote(c.title)}. Примите вызов или откажитесь.` };
    case "last_day_lead":
      return { ...base, title: "Последний день вызова 🏁", body: `${quote(c.title)}: вы лидируете. Удержите позицию до конца дня!` };
    case "last_day_behind":
      return { ...base, title: "Последний день вызова 🏁", body: `${quote(c.title)}: вы на ${r.place}-м месте из ${r.players}. Ещё есть время догнать!` };
    case "last_day_target":
      return { ...base, title: "Последний день вызова 🎯", body: `${quote(c.title)}: до цели осталось ${r.left}.` };
    case "proof":
      return {
        ...base,
        title: r.endsToday ? "Сегодня последний день задания 📸" : "Завтра последний день задания 📸",
        body: `${quote(c.title)}. Не забудьте прислать доказательство.`,
      };
  }
}

/** Someone invited this person into a group (they still have to say yes). */
export function groupInviteMessage(group: { id: string; name: string; emoji: string }, from: string): PushMessage {
  return {
    kind: "challenges",
    title: `${from} зовёт вас в группу ${group.emoji}`,
    body: clip(`«${group.name}». Откройте, чтобы вступить или отказаться.`),
    url: "/people",
    tag: `grp-${group.id}`,
  };
}

/** The invited person joined: whoever invited them hears about it. */
export function groupJoinedMessage(group: { id: string; name: string; emoji: string }, who: string): PushMessage {
  return {
    kind: "challenges",
    title: `${who} теперь в группе ${group.emoji}`,
    body: clip(`«${group.name}»: посмотрите, как дела у всех.`),
    url: `/people/group?id=${group.id}`,
    tag: `grp-${group.id}`,
  };
}
