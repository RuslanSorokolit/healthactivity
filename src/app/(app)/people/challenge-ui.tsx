import clsx from "clsx";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { METRICS, formatScore, type ComboPart, type Metric, type Mode } from "@/lib/challenges/rules";
import type { ChallengeView, PlayerView } from "@/lib/challenges/view";
import { timeLeftText } from "@/lib/challenges/view";
import { formatDayRu, plural } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Avatar } from "@/components/game";

export function challengeEmoji(v: Pick<ChallengeView, "c">): string {
  if (v.c.kind === "metric" && v.c.metrics) return "🏅";
  return v.c.kind === "metric" && v.c.metric ? METRICS[v.c.metric].emoji : "🎯";
}

const METRIC_HUE: Record<Metric, string> = {
  steps: "var(--m-steps)",
  active_min: "var(--m-train)",
  workouts: "var(--m-train)",
  points: "var(--xp)",
  norm_days: "var(--good)",
  sleep7: "var(--m-sleep)",
};

/** The challenge's color: the measure's hue, gold for custom tasks. */
export function challengeColor(v: Pick<ChallengeView, "c">): string {
  if (v.c.kind === "metric" && v.c.metrics) return "var(--accent)";
  return v.c.kind === "metric" && v.c.metric ? METRIC_HUE[v.c.metric] : "var(--m-battery)";
}

/** How a player's ranking number reads: "62 000 шагов", "250 баллов", "выполнено на 74%". */
export function valueText(v: Pick<ChallengeView, "c" | "combo" | "goals">, n: number): string {
  if (!v.combo) return v.goals[0] ? METRICS[v.goals[0].metric].format(n) : fmt(n);
  if (v.c.mode === "target") return n >= 100 ? "все цели" : `выполнено на ${Math.floor(n)}%`;
  return formatScore(n);
}

/** "Шаги, тренировки и сон": the rule of a challenge with several measures, in one sentence. */
export function comboRule(mode: Mode): string {
  return mode === "target"
    ? "Побеждают все, кто выполнит цель по каждому показателю."
    : "По каждому показателю лидер получает 100 баллов, остальные — долю от его результата (вдвое меньше шагов — 50 баллов). Баллы складываются, побеждает тот, у кого сумма больше.";
}

/** The challenge's emoji on a soft square of its color. */
export function ChallengeMark({ v, size = 40 }: { v: Pick<ChallengeView, "c">; size?: number }) {
  const color = challengeColor(v);
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-xl"
      style={{ width: size, height: size, fontSize: size * 0.5, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
    >
      {challengeEmoji(v)}
    </span>
  );
}

/** "11 декабря", "11–17 декабря", "28 декабря – 3 января". */
export function periodText(v: Pick<ChallengeView, "c">): string {
  const { c } = v;
  if (c.start_date === c.end_date) return formatDayRu(c.start_date);
  if (c.start_date.slice(0, 7) === c.end_date.slice(0, 7)) return `${Number(c.start_date.slice(8, 10))}–${formatDayRu(c.end_date)}`;
  return `${formatDayRu(c.start_date)} – ${formatDayRu(c.end_date)}`;
}

function names(list: PlayerView[]): string {
  return list.map((p) => (p.is_me ? "вы" : p.name)).join(", ");
}

/** One line about how it ended, from this person's point of view. */
export function outcomeText(v: ChallengeView): { text: string; good: boolean } {
  const { c } = v;
  if (c.status === "cancelled") {
    const reason = c.result.reason;
    const text =
      reason === "no_answer" ? "Никто не ответил на вызов" : reason === "declined" ? "Вызов не приняли" : reason === "left" ? "Участники вышли из вызова" : "Вызов отменён";
    return { text, good: false };
  }
  if (v.teams) {
    if (c.result.reason === "team_empty") return { text: "Одна из команд так и не собралась", good: false };
    const w = v.teams.find((t) => t.won);
    if (!w) return { text: "🤝 Ничья: команды набрали поровну", good: false };
    return w.team === v.myTeam ? { text: `🏆 Ваша команда ${w.emoji} ${w.name} победила!`, good: true } : { text: `🏆 Победила команда ${w.emoji} ${w.name}`, good: false };
  }
  const winners = v.players.filter((p) => p.won);
  const meWon = winners.some((p) => p.is_me);
  if (c.kind === "custom") {
    if (!winners.length) return { text: "Никто не справился. Может, ещё раз?", good: false };
    if (meWon && winners.length === 1) return { text: "🏆 Вы справились!", good: true };
    return { text: `🏆 Справились: ${names(winners)}`, good: meWon };
  }
  if (c.mode === "target") {
    if (!winners.length) return { text: v.combo ? "Все цели не выполнил никто" : "До цели никто не дошёл", good: false };
    if (meWon && winners.length === 1) return { text: v.combo ? "🎯 Вы выполнили все цели!" : "🎯 Вы дошли до цели!", good: true };
    return { text: `🎯 ${v.combo ? "Все цели выполнили" : "Цели достигли"}: ${names(winners)}`, good: meWon };
  }
  if (!winners.length) return { text: "За эти дни данные с часов не пришли", good: false };
  if (meWon) return { text: winners.length > 1 ? "🏆 Ничья, вы среди победителей!" : "🏆 Вы победили!", good: true };
  return { text: `🏆 ${winners.length > 1 ? "Победители" : "Победитель"}: ${names(winners)}`, good: false };
}

export const PROOF_STATUS: Record<PlayerView["proof_status"], { text: string; className: string }> = {
  none: { text: "ждём доказательство", className: "bg-white/[0.06] text-ink-2" },
  pending: { text: "на проверке", className: "bg-warning/15 text-warning" },
  approved: { text: "засчитано", className: "bg-good/15 text-good-ink" },
  rejected: { text: "не засчитано", className: "bg-critical/15 text-critical-ink" },
};

function ProgressBar({ share, color, good }: { share: number; color: string; good: boolean }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
      <div className="h-full rounded-full" style={{ width: `${Math.max(share > 0 ? 3 : 0, Math.round(share * 100))}%`, background: good ? "var(--good)" : color }} />
    </div>
  );
}

/** Players of a standard challenge with their totals and bars. */
export function MetricStandings({ v, limit }: { v: ChallengeView; limit?: number }) {
  const { c } = v;
  if (!v.goals.length) return null;
  const color = challengeColor(v);
  const rows = limit ? v.players.slice(0, limit) : v.players;
  return (
    <ol className="space-y-2.5">
      {rows.map((p) => {
        const reached = c.mode === "target" && c.target != null && (p.value ?? 0) >= c.target;
        const medal = p.place != null && p.place <= 3 && (p.value ?? 0) > 0 && c.mode === "most" ? ["🥇", "🥈", "🥉"][p.place - 1] : null;
        return (
          <li key={p.user_id} className="flex items-start gap-2.5">
            <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={32} level={p.level} badge={false} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className={clsx("truncate", p.is_me ? "font-bold" : "font-medium")}>
                  {medal && <span aria-hidden>{medal} </span>}
                  {p.is_me ? "Вы" : p.name}
                  {p.won && " 🏆"}
                </span>
                <span className="tabular shrink-0 text-[13px] text-ink-2">
                  {valueText(v, p.value ?? 0)}
                  {reached && " ✅"}
                </span>
              </div>
              <div className="mt-1">
                <ProgressBar share={p.share} color={color} good={reached || p.won} />
              </div>
              {p.parts && limit != null && <PartChips parts={p.parts} mode={c.mode} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Small line under a player's bar: their result in each measure (compact cards). */
function PartChips({ parts, mode }: { parts: ComboPart[]; mode: Mode }) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
      {parts.map((x) => (
        <span key={x.metric} className={clsx("tabular whitespace-nowrap", (x.lead || x.reached) && "font-semibold text-ink")}>
          <span aria-hidden>{METRICS[x.metric].emoji}</span> <span className="sr-only">{METRICS[x.metric].label}: </span>
          {fmt(Math.round(x.value))}
          {mode === "target" && x.reached && " ✅"}
        </span>
      ))}
    </div>
  );
}

/** "Сон от 7 часов": a measure's short name for column heads. */
const shortLabel = (m: Metric) => METRICS[m].short.charAt(0).toUpperCase() + METRICS[m].short.slice(1);
const scoreWord = (n: number) => `${n} ${plural(n, ["балл", "балла", "баллов"])}`;

/**
 * Several measures: a scoreboard, one row per player and one column per measure. Each cell
 * shows the result and, under it, the points it brought (or % of the goal). Phones get one
 * block per player instead, so nothing hides behind a sideways scroll.
 */
export function ComboTable({ v }: { v: ChallengeView }) {
  const { c } = v;
  if (!v.combo || !v.players.length) return null;
  const target = c.mode === "target";
  const cols = `minmax(7rem, 1.3fr) repeat(${v.goals.length}, minmax(5rem, 1fr)) minmax(4.5rem, 0.8fr)`;
  const total = (p: PlayerView) => (target ? `${Math.floor(p.value ?? 0)}%` : formatScore(p.value ?? 0));
  return (
    <>
      <ul className="space-y-2.5 sm:hidden">
        {v.players.map((p) => (
          <li key={p.user_id} className="rounded-2xl border border-line p-3">
            <div className="flex items-center gap-2">
              <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={26} badge={false} />
              <span className={clsx("min-w-0 flex-1 truncate text-sm", p.is_me ? "font-bold" : "font-medium")}>{p.is_me ? "Вы" : p.name}</span>
              <span className="tabular shrink-0 text-sm font-bold">{target ? `выполнено ${total(p)}` : total(p)}</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              {(p.parts ?? []).map((x) => (
                <div key={x.metric} className={clsx("min-w-0 rounded-xl px-2 py-1.5", x.lead || x.reached ? "bg-accent-wash" : "bg-white/[0.04]")}>
                  <div className="truncate text-[11px] text-ink-3">
                    <span aria-hidden>{METRICS[x.metric].emoji}</span> {shortLabel(x.metric)}
                  </div>
                  <div className="tabular text-sm font-semibold">
                    {fmt(Math.round(x.value))}
                    {x.reached && " ✅"}
                  </div>
                  <div className={clsx("tabular text-[11px]", x.lead ? "text-accent-ink" : "text-ink-3")}>{target ? `${x.score}% цели` : scoreWord(x.score)}</div>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="-mx-1 hidden overflow-x-auto px-1 sm:block">
        <div role="table" aria-label="Результаты по показателям" className="w-full text-sm" style={{ display: "grid", gridTemplateColumns: cols }}>
          <div role="row" className="contents">
            <span role="columnheader" className="self-end pb-2 text-xs text-ink-3">
              Участник
            </span>
            {v.goals.map((g) => (
              <span key={g.metric} role="columnheader" className="self-end px-1.5 pb-2 text-right text-xs leading-tight text-ink-3">
                <span aria-hidden className="mb-0.5 block text-base">
                  {METRICS[g.metric].emoji}
                </span>
                {shortLabel(g.metric)}
                {target && g.target != null && <span className="block text-ink-2">цель {fmt(g.target)}</span>}
              </span>
            ))}
            <span role="columnheader" className="self-end pb-2 pl-1.5 text-right text-xs font-semibold leading-tight text-ink-2">
              {target ? "Выполнено" : "Итого"}
            </span>
          </div>
          {v.players.map((p) => (
            <div key={p.user_id} role="row" className="contents">
              <span role="cell" className="flex min-w-0 items-center gap-2 border-t border-line py-2.5">
                <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={26} badge={false} />
                <span className={clsx("truncate", p.is_me ? "font-bold" : "font-medium")}>{p.is_me ? "Вы" : p.name}</span>
              </span>
              {(p.parts ?? []).map((x) => (
                <span key={x.metric} role="cell" className="border-t border-line px-1.5 py-2.5 text-right">
                  <span className={clsx("tabular block", x.lead || x.reached ? "font-bold" : "")}>
                    {fmt(Math.round(x.value))}
                    {x.reached && " ✅"}
                  </span>
                  <span className={clsx("tabular block text-xs", x.lead ? "text-accent-ink" : "text-ink-3")}>{target ? `${x.score}%` : scoreWord(x.score)}</span>
                </span>
              ))}
              <span role="cell" className="tabular flex items-center justify-end border-t border-line py-2.5 pl-1.5 text-right font-bold">
                {total(p)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * Team against team: each team's average per member (that is what decides), and with
 * `members` the people of each team under it.
 */
export function TeamStandings({ v, members = false }: { v: ChallengeView; members?: boolean }) {
  const { c } = v;
  if (!v.goals.length || !v.teams) return null;
  const color = challengeColor(v);
  const leader = v.teams[0].avg === v.teams[1].avg ? null : v.teams[0].avg > v.teams[1].avg ? 1 : 2;
  return (
    <div className="space-y-4">
      {v.teams.map((t) => {
        const people = v.players.filter((p) => p.team === t.team);
        const waiting = v.others.filter((p) => p.team === t.team && p.status === "invited");
        return (
          <div key={t.team}>
            <div className="flex items-baseline justify-between gap-2">
              <span className={clsx("min-w-0 truncate text-[15px]", t.team === v.myTeam ? "font-bold" : "font-semibold")}>
                <span aria-hidden>{t.emoji} </span>
                {t.name}
                {t.team === v.myTeam && <span className="ml-1.5 text-xs font-normal text-ink-2">ваша</span>}
                {t.won && " 🏆"}
              </span>
              <span className="tabular shrink-0 text-[13px] text-ink-2">
                {t.members ? valueText(v, t.avg) : "—"}
                <span className="text-ink-3"> на человека</span>
              </span>
            </div>
            <div className="mt-1.5">
              <ProgressBar share={t.share} color={color} good={t.won || (c.status !== "finished" && leader === t.team && t.members > 0)} />
            </div>
            {members && (
              <ul className="mt-2.5 space-y-1.5">
                {people.map((p) => (
                  <li key={p.user_id} className="flex items-center gap-2 text-sm">
                    <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={26} badge={false} />
                    <span className={clsx("min-w-0 flex-1 truncate", p.is_me ? "font-bold" : "font-medium")}>{p.is_me ? "Вы" : p.name}</span>
                    <span className="tabular shrink-0 text-[13px] text-ink-2">{valueText(v, p.value ?? 0)}</span>
                  </li>
                ))}
                {waiting.map((p) => (
                  <li key={p.user_id} className="flex items-center gap-2 text-sm text-ink-3">
                    <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={26} badge={false} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="shrink-0 text-xs">ждём ответа</span>
                  </li>
                ))}
                {people.length === 0 && waiting.length === 0 && <li className="text-xs text-ink-3">В команде никого не осталось.</li>}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Players of a custom challenge with where their proof stands. */
export function ProofStandings({ v }: { v: ChallengeView }) {
  return (
    <ul className="space-y-2">
      {v.players.map((p) => (
        <li key={p.user_id} className="flex items-center gap-2.5">
          <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={32} level={p.level} badge={false} />
          <span className={clsx("min-w-0 flex-1 truncate text-sm", p.is_me ? "font-bold" : "font-medium")}>{p.is_me ? "Вы" : p.name}</span>
          <span className={clsx("shrink-0 rounded-full px-2 py-0.5 text-xs", PROOF_STATUS[p.proof_status].className)}>{PROOF_STATUS[p.proof_status].text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Compact card for the list on «Люди». */
export function ChallengeCard({ v }: { v: ChallengeView }) {
  const { c } = v;
  const waiting = v.others.filter((p) => p.status === "invited");
  const open = c.status === "active" || c.status === "pending";
  const outcome = open ? null : outcomeText(v);
  return (
    <Link href={`/people/challenge?id=${c.id}`} className="block rounded-2xl border border-line bg-surface-2/60 p-3.5 transition-colors hover:bg-surface-2">
      <div className="flex items-start gap-3">
        <ChallengeMark v={v} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold leading-snug">{c.title}</div>
          <div className="mt-0.5 text-xs text-ink-2">
            {periodText(v)} · {timeLeftText(v)}
          </div>
        </div>
        <ChevronRight aria-hidden className="mt-2 size-5 shrink-0 text-ink-3" />
      </div>
      {open && v.teams && (
        <div className="mt-3">
          <TeamStandings v={v} />
        </div>
      )}
      {open && !v.teams && v.players.length > 1 && (
        <div className="mt-3">{c.kind === "metric" ? <MetricStandings v={v} limit={3} /> : <ProofStandings v={v} />}</div>
      )}
      {open && waiting.length > 0 && <p className="mt-2 text-xs text-ink-2">Ждём ответа: {names(waiting)}</p>}
      {outcome && <p className={clsx("mt-2 text-sm", outcome.good ? "font-medium text-good-ink" : "text-ink-2")}>{outcome.text}</p>}
    </Link>
  );
}
