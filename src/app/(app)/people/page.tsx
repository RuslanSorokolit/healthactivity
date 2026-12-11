import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { Eye, Swords, Trophy, Users } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { loadChallenges, settleList, type Challenge } from "@/lib/challenges/server";
import { buildViews, type ChallengeView } from "@/lib/challenges/view";
import { METRICS } from "@/lib/challenges/rules";
import { loadBoard, loadGroups, type BoardRow, type GroupInfo } from "@/lib/game/queries";
import { addDays, nowMs, plural, weekStart } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, Notice, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Avatar, Flame, pointsWord } from "@/components/game";
import { ChallengeCard, ChallengeMark, periodText } from "./challenge-ui";
import { RespondButtons } from "./people-client";

export const metadata: Metadata = { title: "Люди" };

export default function PeoplePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <People />
    </Suspense>
  );
}

interface PersonRow {
  row: BoardRow;
  groups: GroupInfo[];
}

async function People() {
  const { supabase, userId, today } = await requireUser();
  const admin = hasAdminKey() ? createAdminClient() : null;
  const now = nowMs();
  const monday = weekStart(today);

  const [groups, loaded] = await Promise.all([loadGroups(supabase, userId), loadChallenges(supabase, userId).catch(() => null)]);
  let challenges: Challenge[] = loaded ?? [];
  if (admin && challenges.length && (await settleList(admin, challenges, now))) challenges = await loadChallenges(supabase, userId);

  const [boards, views] = await Promise.all([
    Promise.all(groups.map((g) => loadBoard(supabase, g.id, monday, addDays(monday, 6)).catch(() => [] as BoardRow[]))),
    buildViews(supabase, admin, userId, challenges, { nowMs: now }),
  ]);

  // Everyone from all my groups, once, best week first.
  const byId = new Map<string, PersonRow>();
  boards.forEach((board, i) => {
    for (const r of board) {
      if (r.is_me) continue;
      const known = byId.get(r.user_id);
      if (known) known.groups.push(groups[i]);
      else byId.set(r.user_id, { row: r, groups: [groups[i]] });
    }
  });
  const people = [...byId.values()].sort((a, b) => b.row.points - a.row.points);
  const myRow = boards.flat().find((r) => r.is_me) ?? null;

  const isOpen = (v: ChallengeView) => v.c.status === "pending" || v.c.status === "active";
  const invites = views.filter((v) => isOpen(v) && v.me.status === "invited" && !v.ended);
  const reviews = views.flatMap((v) =>
    isOpen(v) && v.c.kind === "custom" && v.me.status === "accepted"
      ? v.players.filter((p) => !p.is_me && p.proof_status === "pending" && p.my_vote === null).map((p) => ({ v, p }))
      : [],
  );
  const active = views.filter((v) => isOpen(v) && v.me.status === "accepted");
  const finished = views.filter((v) => !isOpen(v) && (v.me.status === "accepted" || v.me.status === "left") && v.c.status === "finished").slice(0, 8);

  const peopleCard =
    groups.length === 0 ? (
      <Card title="Здесь будут ваши близкие" eyebrow={<><Users aria-hidden className="size-3.5" /> Люди</>}>
        <ul className="mb-4 space-y-2 text-sm text-ink-2">
          <li>👨‍👩‍👧 Создайте группу и отправьте ссылку-приглашение тем, с кем хотите соревноваться.</li>
          <li>📈 Здесь будет видно, кто как идёт на этой неделе.</li>
          <li>⚔️ Бросайте вызовы: «кто больше шагов за неделю» или своё задание вроде «научиться жонглировать» с фото или видео.</li>
        </ul>
        <Link href="/game/league?new=1" className={clsx(buttonClass("primary"), "w-full")}>
          Создать группу
        </Link>
      </Card>
    ) : people.length === 0 ? (
      <Card title="Пока только вы" eyebrow={<><Users aria-hidden className="size-3.5" /> Люди</>}>
        <p className="mb-3 text-sm text-ink-2">В ваших группах ещё никого нет. Отправьте близким ссылку-приглашение, и они появятся здесь.</p>
        <Link href="/game/league" className={clsx(buttonClass("secondary"), "w-full")}>
          Открыть ссылку-приглашение
        </Link>
      </Card>
    ) : (
      <Card title="Эта неделя" eyebrow={<><Users aria-hidden className="size-3.5" /> Близкие</>}>
        <ul className="-my-1 divide-y divide-line">
          {people.map((p) => (
            <PersonItem key={p.row.user_id} person={p} me={myRow} />
          ))}
        </ul>
        {groups.some((g) => g.members > 2) && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
            {groups
              .filter((g) => g.members > 2)
              .map((g) => (
                <Link
                  key={g.id}
                  href={`/people/new?group=${g.id}`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink-2 hover:bg-surface-3"
                >
                  <span aria-hidden>{g.emoji}</span> Вызов всей группе «{g.name}»
                </Link>
              ))}
          </div>
        )}
        <p className="mt-3 text-xs text-ink-3">Очки усилий считаются от личных целей каждого. Шаги видны, только если человек разрешил это в настройках.</p>
      </Card>
    );

  return (
    <>
      <PageHeader
        title="Люди"
        subtitle="Близкие из ваших групп, их неделя и ваши вызовы"
        action={
          people.length > 0 ? (
            <Link href="/people/new" className={clsx(buttonClass("primary"), "min-h-10 px-3.5 text-sm")}>
              <Swords aria-hidden className="size-4" /> Вызов
            </Link>
          ) : undefined
        }
      />
      {loaded === null && (
        <div className="mb-4">
          <Notice tone="warn">Вызовы ещё включаются. Обновите страницу через пару минут.</Notice>
        </div>
      )}
      <Split aside={peopleCard} sticky>
        {invites.length > 0 && (
          <Card title="Вас вызвали" eyebrow={<><Swords aria-hidden className="size-3.5" /> Новый вызов</>}>
            <ul className="space-y-3">
              {invites.map((v) => (
                <li key={v.c.id} className="rounded-2xl border border-accent/30 bg-accent-wash p-3.5">
                  <Link href={`/people/challenge?id=${v.c.id}`} className="flex items-start gap-3">
                    <ChallengeMark v={v} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold leading-snug">{v.c.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-2">
                        От: {v.author} · {periodText(v)}
                        {v.players.length + v.others.length > 2 && ` · ${v.players.length + v.others.length} участников`}
                      </span>
                    </span>
                  </Link>
                  {v.c.details && <p className="mt-2 text-sm text-ink-2">{v.c.details}</p>}
                  <p className="mb-3 mt-2 text-xs text-ink-3">
                    {v.c.kind === "metric" && v.c.metric
                      ? `Участники увидят только ваш итог по показателю «${METRICS[v.c.metric].label}» за эти дни.`
                      : "Нужно будет прислать фото или видео, остальные участники его засчитают."}
                  </p>
                  <RespondButtons id={v.c.id} />
                </li>
              ))}
            </ul>
          </Card>
        )}

        {reviews.length > 0 && (
          <Card title="Нужно оценить" eyebrow={<><Eye aria-hidden className="size-3.5" /> Доказательства</>}>
            <ul className="-my-1 divide-y divide-line">
              {reviews.map(({ v, p }) => (
                <li key={`${v.c.id}:${p.user_id}`}>
                  <Link href={`/people/challenge?id=${v.c.id}#proof-${p.user_id}`} className="flex items-center gap-3 py-2.5">
                    <Avatar id={p.user_id} name={p.name} avatar={p.avatar} size={36} />
                    <span className="min-w-0 flex-1 text-sm">
                      <b>{p.name}</b>: «{v.c.title}»
                    </span>
                    <span className={clsx(buttonClass("secondary"), "min-h-9 px-3 text-sm")}>Смотреть</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {active.length > 0 ? (
          <Card title="Идут сейчас" eyebrow={<><Trophy aria-hidden className="size-3.5" /> Вызовы</>}>
            <div className="space-y-3">
              {active.map((v) => (
                <ChallengeCard key={v.c.id} v={v} />
              ))}
            </div>
          </Card>
        ) : (
          people.length > 0 &&
          invites.length === 0 && (
            <Card title="Бросьте вызов" eyebrow={<><Trophy aria-hidden className="size-3.5" /> Вызовы</>}>
              <ul className="mb-4 space-y-2 text-sm text-ink-2">
                <li>📊 По данным часов: кто больше шагов, активных минут, тренировок или ночей с хорошим сном. Работает одинаково для Garmin, Apple Watch и Android.</li>
                <li>🎯 Своё задание: «научиться жонглировать», «простоять в планке 3 минуты». Каждый присылает фото или видео, остальные засчитывают.</li>
                <li>👥 Один на один, с несколькими людьми или со всей группой.</li>
              </ul>
              <Link href="/people/new" className={clsx(buttonClass("primary"), "w-full")}>
                <Swords aria-hidden className="size-4" /> Бросить вызов
              </Link>
            </Card>
          )
        )}

        {finished.length > 0 && (
          <Card title="Завершённые">
            <div className="space-y-3">
              {finished.map((v) => (
                <ChallengeCard key={v.c.id} v={v} />
              ))}
            </div>
          </Card>
        )}
      </Split>
    </>
  );
}

function PersonItem({ person, me }: { person: PersonRow; me: BoardRow | null }) {
  const r = person.row;
  const extras = [
    r.steps != null ? `${fmt(r.steps)} шагов` : null,
    r.workouts != null && r.workouts > 0 ? `${r.workouts} ${plural(r.workouts, ["тренировка", "тренировки", "тренировок"])}` : null,
  ].filter(Boolean);
  const gap = me ? r.points - me.points : null;
  return (
    <li className="flex items-center gap-3 py-3">
      <Avatar id={r.user_id} name={r.display_name} avatar={r.avatar} size={44} level={r.level} badge={false} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-[3.5rem] truncate font-semibold">{r.display_name}</span>
          <span className="shrink-0 rounded-full bg-xp/15 px-1.5 text-[11px] font-semibold text-xp">ур. {r.level}</span>
          <span aria-hidden className="shrink-0 text-xs">
            {person.groups.map((g) => g.emoji).join("")}
          </span>
        </div>
        <div className="text-xs text-ink-2">
          <b className="tabular font-semibold text-ink">{fmt(r.points)}</b> {pointsWord(r.points)} · <Flame days={r.streak} active={r.streak_today} className="font-normal" />
        </div>
        {(extras.length > 0 || (gap != null && gap !== 0)) && (
          <div className="truncate text-xs text-ink-3">
            {gap != null && gap !== 0 && <span className={gap > 0 ? "text-ink-2" : "text-good-ink"}>{gap > 0 ? `впереди вас на ${fmt(gap)}` : `вы впереди на ${fmt(-gap)}`}</span>}
            {gap != null && gap !== 0 && extras.length > 0 && " · "}
            {extras.join(" · ")}
          </div>
        )}
      </div>
      <Link href={`/people/new?with=${r.user_id}`} aria-label={`Бросить вызов: ${r.display_name}`} className={clsx(buttonClass("secondary"), "min-h-9 shrink-0 px-3 text-sm max-[400px]:px-2.5")}>
        {/* Small phones: just the icon, so the name keeps its room. */}
        <Swords aria-hidden className="size-4" /> <span className="max-[400px]:sr-only">Вызвать</span>
      </Link>
    </li>
  );
}
