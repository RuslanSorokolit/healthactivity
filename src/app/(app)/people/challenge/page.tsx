import type { Metadata } from "next";
import Link from "next/link";
import { challengeXp } from "@/lib/game/challenge-rewards";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { loadChallenges, settleList } from "@/lib/challenges/server";
import { buildViews, timeLeftText, type ChallengeView, type PlayerView } from "@/lib/challenges/view";
import { METRICS, listMetrics } from "@/lib/challenges/rules";
import { nowMs, plural } from "@/lib/utils/dates";
import { withFirstFrame } from "@/lib/video-client";
import { Card, Notice, PageSkeleton, Split } from "@/components/ui";
import { Avatar } from "@/components/game";
import { timeAgo } from "../../game/feed";
import { ChallengeMark, ComboTable, MetricStandings, PROOF_STATUS, TeamStandings, challengeColor, comboRule, outcomeText, periodText } from "../challenge-ui";
import { LeaveButton, ProofUpload, RespondButtons, VoteButtons } from "../people-client";

export const metadata: Metadata = { title: "Вызов" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ChallengePage({ searchParams }: PageProps<"/people/challenge">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ChallengeScreen searchParams={searchParams} />
    </Suspense>
  );
}

async function ChallengeScreen({ searchParams }: { searchParams: PageProps<"/people/challenge">["searchParams"] }) {
  const { supabase, userId, profile } = await requireUser();
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const back = (
    <Link href="/people" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-2">
      <ChevronLeft aria-hidden className="size-4" /> Люди
    </Link>
  );
  if (!UUID.test(id)) return <>{back}<Notice tone="warn">Вызов не найден.</Notice></>;

  const admin = hasAdminKey() ? createAdminClient() : null;
  const now = nowMs();
  let list = await loadChallenges(supabase, userId, { id }).catch(() => []);
  if (admin && list.length && (await settleList(admin, list, now))) list = await loadChallenges(supabase, userId, { id });
  const [v] = await buildViews(supabase, admin, userId, list, { nowMs: now, proofUrls: true });
  if (!v) return <>{back}<Notice tone="warn">Вызов не найден или вы в нём не участвуете.</Notice></>;

  const { c, me } = v;
  const open = c.status === "pending" || c.status === "active";
  const playing = me.status === "accepted";
  const outcome = open ? null : outcomeText(v);
  const waiting = v.others.filter((p) => p.status === "invited");
  // Bonus XP this challenge brought the viewer (counted into the level by the game engine).
  const myRow = c.participants.find((p) => p.user_id === userId);
  const earnedXp =
    c.status === "finished" && playing
      ? challengeXp({ kind: c.kind, mode: c.mode, teams: Boolean(c.teams), players: c.participants.filter((p) => p.status === "accepted").length, won: myRow?.won === true })
      : 0;

  const color = challengeColor(v);
  const sameForAll = "Данные часов считаются одинаково для Garmin, Apple Watch и Android.";
  const goalList = v.goals
    .filter((g) => g.target != null)
    .map((g) => `${METRICS[g.metric].emoji} ${METRICS[g.metric].format(g.target!)}`)
    .join(", ");
  const rules =
    c.kind === "custom"
      ? `Доказательство: ${c.proof === "photo" ? "фото" : c.proof === "video" ? "видео" : "фото или видео"}. Засчитывают его другие участники: нужно одобрение ${
          v.needed === 1 ? "хотя бы одного из них" : `${v.needed} ${plural(v.needed, ["участника", "участников", "участников"])}`
        }. Если до конца срока никто не возразит, доказательство засчитается автоматически.`
      : v.teams
        ? `Команда на команду${v.combo ? ` по показателям: ${listMetrics(v.goals.map((g) => g.metric))}` : ""}. ${
            v.combo ? `${comboRule("most")} ` : ""
          }Побеждает команда с лучшим средним результатом на человека, поэтому неважно, сколько людей в каждой команде. ${sameForAll}`
        : v.combo
          ? `Показатели: ${listMetrics(v.goals.map((g) => g.metric))}. ${c.mode === "target" && goalList ? `Цели на весь срок: ${goalList}. ` : ""}${comboRule(c.mode)} ${sameForAll}`
          : c.mode === "target" && c.metric && c.target != null
            ? `Цель на весь срок: ${METRICS[c.metric].format(c.target)}. Побеждают все, кто до неё дойдёт.`
            : `Побеждает тот, у кого больше за весь срок. ${sameForAll}`;
  const kindLabel =
    c.kind === "custom" ? "Своё задание" : `${v.teams ? "Команды" : "Вызов"} · ${v.combo ? "Многоборье" : c.metric ? METRICS[c.metric].label : ""}`;
  const shownTo = v.combo ? `ваши итоги по показателям: ${listMetrics(v.goals.map((g) => g.metric))}` : `только ваш итог по показателю «${c.metric ? METRICS[c.metric].label : ""}»`;

  return (
    <>
      {back}
      <section className="hero-card relative mb-4 overflow-hidden rounded-3xl p-5 lg:mb-5 lg:p-6">
        <span
          aria-hidden
          className="pointer-events-none absolute -left-24 -top-24 size-72 rounded-full opacity-60 blur-3xl"
          style={{ background: `color-mix(in srgb, ${color} 35%, transparent)` }}
        />
        <div className="relative flex items-start gap-4">
          <ChallengeMark v={v} size={56} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold uppercase tracking-[0.08em]" style={{ color }}>
              {kindLabel}
            </div>
            <h1 className="mt-1 text-[22px] font-bold leading-tight tracking-tight lg:text-[28px]">{c.title}</h1>
            <p className="mt-1.5 text-sm text-ink-2">
              {periodText(v)} · <span className="font-semibold text-ink">{timeLeftText(v)}</span> · {v.mine ? "ваш вызов" : `автор: ${v.author}`}
            </p>
          </div>
        </div>
        {outcome && (
          <p className={clsx("relative mt-4 rounded-2xl px-3.5 py-2.5 text-[15px] font-semibold", outcome.good ? "bg-good/15 text-good-ink" : "bg-white/[0.06] text-ink")}>
            {outcome.text}
            {earnedXp > 0 && <span className="ml-1.5 whitespace-nowrap rounded-full bg-white/10 px-2 py-0.5 text-[13px]">+{earnedXp} XP</span>}
          </p>
        )}
      </section>

      <Split
        aside={
          <>
            <Card title="Условия">
              {c.details && <p className="mb-2 whitespace-pre-line text-sm">{c.details}</p>}
              <p className="text-sm text-ink-2">{rules}</p>
              {open && c.kind === "metric" && (
                <p className="mt-2 text-xs text-ink-3">
                  Цифры обновляются, когда приходят данные с часов. Итоги подводятся в полдень следующего дня после окончания, чтобы у всех успели синхронизироваться
                  часы.
                </p>
              )}
              {c.status === "finished" && (c.group_id || v.teams) && v.players.some((p) => p.won) && (
                <p className="mt-2 text-xs text-ink-3">Победа появилась в ленте группы: там можно поздравить победителя.</p>
              )}
            </Card>
            {v.others.length > 0 && (
              <Card title="Приглашённые">
                <ul className="space-y-2.5">
                  {v.others.map((p) => (
                    <li key={p.user_id} className="flex items-center gap-2.5">
                      <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={30} badge={false} />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.is_me ? "Вы" : p.name}</span>
                      <span className="text-xs text-ink-3">{p.status === "invited" ? "ждём ответа" : p.status === "declined" ? "отказ" : "больше не участвует"}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {open && playing && (
              <div className="px-1">
                <LeaveButton id={c.id} cancel={c.created_by === userId && c.status === "pending"} />
              </div>
            )}
          </>
        }
      >
        {sp.created === "1" && open && (
          <Notice tone="ok">Вызов отправлен! Приглашённые увидят его в разделе «Люди»: там появится красная точка. Соревнование начнётся, как только кто-нибудь примет вызов.</Notice>
        )}

        {me.status === "invited" && open && !v.ended && (
          <Card title="Принять вызов?" eyebrow="Вас вызвали">
            <p className="mb-3 text-sm text-ink-2">
              {c.kind === "metric"
                ? `Считаются данные ваших часов за эти дни. Участники увидят ${shownTo}.`
                : "Выполните задание и пришлите фото или видео. Остальные участники посмотрят его и решат, засчитать ли."}
            </p>
            <RespondButtons id={c.id} />
          </Card>
        )}

        {v.teams ? (
          <>
            <Card title={c.status === "finished" ? "Итоги" : "Счёт команд"}>
              <TeamStandings v={v} members />
            </Card>
            {v.combo && v.players.length > 0 && (
              <Card title="По показателям">
                <ComboTable v={v} />
              </Card>
            )}
          </>
        ) : c.kind === "metric" ? (
          <>
            <Card title={c.status === "finished" ? "Итоги" : "Текущие результаты"}>
              {v.players.length < 2 && open ? (
                <p className="text-sm text-ink-2">Ждём, когда примут вызов{waiting.length ? `: ${waiting.map((p) => p.name).join(", ")}` : ""}.</p>
              ) : (
                <MetricStandings v={v} />
              )}
            </Card>
            {v.combo && (v.players.length >= 2 || !open) && (
              <Card title="По показателям">
                <ComboTable v={v} />
                <p className="mt-3 text-xs text-ink-3">{comboRule(c.mode)}</p>
              </Card>
            )}
          </>
        ) : (
          <>
            {playing && open && (
              <Card title={me.proof_status === "none" ? "Ваше доказательство" : "Ваше доказательство отправлено"}>
                <MyProofState v={v} />
                <ProofUpload id={c.id} userId={userId} proof={c.proof ?? "any"} replacing={me.proof_status !== "none"} />
              </Card>
            )}
            <Card title="Участники">
              {v.players.length < 2 && open && (
                <p className="mb-3 text-sm text-ink-2">Ждём, когда примут вызов{waiting.length ? `: ${waiting.map((p) => p.name).join(", ")}` : ""}.</p>
              )}
              <ul className="space-y-5">
                {v.players.map((p) => (
                  <ProofItem key={p.user_id} p={p} v={v} canVote={open && playing && !p.is_me} now={now} tz={profile.timezone} />
                ))}
              </ul>
            </Card>
          </>
        )}
      </Split>
    </>
  );
}

function MyProofState({ v }: { v: ChallengeView }) {
  const mine = v.players.find((p) => p.is_me);
  if (!mine || mine.proof_status === "none") {
    return <p className="mb-3 text-sm text-ink-2">Когда справитесь, снимите фото или видео и отправьте сюда. Его увидят только участники этого вызова.</p>;
  }
  const rejections = mine.votes.filter((x) => !x.approve);
  return (
    <div className="mb-3 space-y-2 text-sm">
      <p>
        Статус: <span className={clsx("rounded-full px-2 py-0.5 text-xs", PROOF_STATUS[mine.proof_status].className)}>{PROOF_STATUS[mine.proof_status].text}</span>
      </p>
      {rejections.map((r, i) => (
        <p key={i} className="text-ink-2">
          {r.voter}: не засчитано{r.comment ? ` — «${r.comment}»` : ""}
        </p>
      ))}
      {mine.proof_status === "rejected" && <p className="text-ink-2">Можно прислать новое доказательство, оценки обнулятся.</p>}
    </div>
  );
}

function ProofItem({ p, v, canVote, now, tz }: { p: PlayerView; v: ChallengeView; canVote: boolean; now: number; tz: string }) {
  return (
    <li id={`proof-${p.user_id}`} className="scroll-mt-4">
      <div className="flex items-center gap-2.5">
        <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={36} level={p.level} badge={false} />
        <span className={clsx("min-w-0 flex-1 truncate text-sm", p.is_me ? "font-bold" : "font-medium")}>
          {p.is_me ? "Вы" : p.name}
          {p.won && " 🏆"}
        </span>
        <span className={clsx("shrink-0 rounded-full px-2 py-0.5 text-xs", PROOF_STATUS[p.proof_status].className)}>{PROOF_STATUS[p.proof_status].text}</span>
      </div>
      {p.proof_url && (
        <div className="mt-2.5 overflow-hidden rounded-2xl border border-line bg-black/30">
          {p.proof_type === "video" ? (
            <video src={withFirstFrame(p.proof_url)} controls playsInline preload="metadata" className="max-h-96 w-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.proof_url} alt={`Доказательство: ${p.is_me ? "ваше" : p.name}`} loading="lazy" className="max-h-96 w-full object-contain" />
          )}
        </div>
      )}
      {p.proof_url && p.proof_type === "video" && (
        <a href={p.proof_url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-accent-ink">
          Видео не играет? Открыть отдельно
        </a>
      )}
      {(p.proof_note || p.proof_at) && (
        <p className="mt-1.5 text-sm text-ink-2">
          {p.proof_note && <>«{p.proof_note}» · </>}
          {p.proof_at && <span className="text-xs text-ink-3">{timeAgo(p.proof_at, now, tz)}</span>}
        </p>
      )}
      {p.votes.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-xs text-ink-2">
          {p.votes.map((x, i) => (
            <li key={i}>
              {x.mine ? "Вы" : x.voter}: {x.approve ? "✅ засчитано" : "❌ не засчитано"}
              {x.comment && ` — «${x.comment}»`}
            </li>
          ))}
        </ul>
      )}
      {canVote && (p.proof_status === "pending" || p.my_vote !== null) && (
        <div className="mt-2">
          <VoteButtons id={v.c.id} subjectId={p.user_id} name={p.name} myVote={p.my_vote} />
        </div>
      )}
    </li>
  );
}
