import clsx from "clsx";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { METRICS, type Metric } from "@/lib/challenges/rules";
import type { ChallengeView, PlayerView } from "@/lib/challenges/view";
import { timeLeftText } from "@/lib/challenges/view";
import { formatDayRu } from "@/lib/utils/dates";
import { Avatar } from "@/components/game";

export function challengeEmoji(v: Pick<ChallengeView, "c">): string {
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
  return v.c.kind === "metric" && v.c.metric ? METRIC_HUE[v.c.metric] : "var(--m-battery)";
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

export function periodText(v: ChallengeView): string {
  const { c } = v;
  return c.start_date === c.end_date ? formatDayRu(c.start_date) : `${formatDayRu(c.start_date)} – ${formatDayRu(c.end_date)}`;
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
    if (!winners.length) return { text: "До цели никто не дошёл", good: false };
    return { text: `🎯 Цели достигли: ${names(winners)}`, good: meWon };
  }
  if (!winners.length) return { text: "Данных за эти дни не пришло", good: false };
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
  if (!c.metric) return null;
  const def = METRICS[c.metric];
  const color = challengeColor(v);
  const rows = limit ? v.players.slice(0, limit) : v.players;
  return (
    <ol className="space-y-2.5">
      {rows.map((p) => {
        const reached = c.mode === "target" && c.target != null && (p.value ?? 0) >= c.target;
        const medal = p.place != null && p.place <= 3 && (p.value ?? 0) > 0 && c.mode === "most" ? ["🥇", "🥈", "🥉"][p.place - 1] : null;
        return (
          <li key={p.user_id} className="flex items-center gap-2.5">
            <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={32} level={p.level} badge={false} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className={clsx("truncate", p.is_me ? "font-bold" : "font-medium")}>
                  {medal && <span aria-hidden>{medal} </span>}
                  {p.is_me ? "Вы" : p.name}
                  {p.won && " 🏆"}
                </span>
                <span className="tabular shrink-0 text-[13px] text-ink-2">
                  {def.format(p.value ?? 0)}
                  {reached && " ✅"}
                </span>
              </div>
              <div className="mt-1">
                <ProgressBar share={p.share} color={color} good={reached || p.won} />
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Team against team: each team's average per member (that is what decides), and with
 * `members` the people of each team under it.
 */
export function TeamStandings({ v, members = false }: { v: ChallengeView; members?: boolean }) {
  const { c } = v;
  if (!c.metric || !v.teams) return null;
  const def = METRICS[c.metric];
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
                {t.members ? def.format(t.avg) : "—"}
                <span className="text-ink-3"> на чел.</span>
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
                    <span className="tabular shrink-0 text-[13px] text-ink-2">{def.format(p.value ?? 0)}</span>
                  </li>
                ))}
                {waiting.map((p) => (
                  <li key={p.user_id} className="flex items-center gap-2 text-sm text-ink-3">
                    <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={26} badge={false} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="shrink-0 text-xs">ещё не ответил(а)</span>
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
