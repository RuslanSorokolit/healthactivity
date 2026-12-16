import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronRight, Eye, Plus, Swords, Trophy, Users } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { loadChallenges, settleList, type Challenge } from "@/lib/challenges/server";
import { buildViews, type ChallengeView } from "@/lib/challenges/view";
import { METRICS, listMetrics } from "@/lib/challenges/rules";
import { loadBoard, loadGroups, type BoardRow, type GroupInfo } from "@/lib/game/queries";
import { loadMyInvites } from "@/lib/groups/server";
import { addDays, nowMs, plural, weekStart } from "@/lib/utils/dates";
import { Card, Notice, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Avatar } from "@/components/game";
import { ChallengeCard, ChallengeMark, periodText } from "./challenge-ui";
import { RespondButtons } from "./people-client";
import { PeopleList, type DirectoryPerson } from "./people-list";
import { InviteAnswer } from "./group/group-client";

export const metadata: Metadata = { title: "Люди" };

export default function PeoplePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <People />
    </Suspense>
  );
}

interface DirectoryRow {
  user_id: string;
  display_name: string;
  avatar: string | null;
  is_me: boolean;
  is_mate: boolean;
  points: number;
  level: number;
  streak: number;
  streak_today: boolean;
  steps: number | string | null;
  workouts: number | null;
  joined_on: string;
}

async function People() {
  const { supabase, userId, today } = await requireUser();
  const admin = hasAdminKey() ? createAdminClient() : null;
  const now = nowMs();
  const monday = weekStart(today);

  const [groups, loaded, groupInvites] = await Promise.all([
    loadGroups(supabase, userId),
    loadChallenges(supabase, userId).catch(() => null),
    loadMyInvites(supabase, admin, userId).catch(() => []),
  ]);
  let challenges: Challenge[] = loaded ?? [];
  if (admin && challenges.length && (await settleList(admin, challenges, now))) challenges = await loadChallenges(supabase, userId);

  const [directory, boards, views] = await Promise.all([
    supabase.rpc("people_directory", { p_from: monday, p_to: addDays(monday, 6) }),
    Promise.all(groups.map((g) => loadBoard(supabase, g.id, monday, addDays(monday, 6)).catch(() => [] as BoardRow[]))),
    buildViews(supabase, admin, userId, challenges, { nowMs: now }),
  ]);

  // Which of my groups each person is in (for the little group emojis).
  const groupsOf = new Map<string, GroupInfo[]>();
  boards.forEach((board, i) => {
    for (const r of board) groupsOf.set(r.user_id, [...(groupsOf.get(r.user_id) ?? []), groups[i]]);
  });
  const emojis = (id: string) => (groupsOf.get(id) ?? []).map((g) => g.emoji).join("");

  let people: DirectoryPerson[];
  let myPoints: number | null;
  if (!directory.error && directory.data) {
    // Everyone in the app (except those who hid themselves), best week first.
    const rows = directory.data as DirectoryRow[];
    myPoints = rows.find((r) => r.is_me)?.points ?? null;
    people = rows
      .filter((r) => !r.is_me)
      .map((r) => ({
        id: r.user_id,
        name: r.display_name || "Без имени",
        avatar: r.avatar,
        level: r.level,
        points: r.points,
        streak: r.streak,
        streakToday: r.streak_today,
        steps: r.steps != null ? Number(r.steps) : null,
        workouts: r.workouts,
        groups: emojis(r.user_id),
      }));
  } else {
    // Before the directory migration: group mates only.
    const byId = new Map<string, BoardRow>();
    for (const r of boards.flat()) if (!r.is_me) byId.set(r.user_id, r);
    myPoints = boards.flat().find((r) => r.is_me)?.points ?? null;
    people = [...byId.values()]
      .sort((a, b) => b.points - a.points)
      .map((r) => ({
        id: r.user_id,
        name: r.display_name,
        avatar: r.avatar,
        level: r.level,
        points: r.points,
        streak: r.streak,
        streakToday: r.streak_today,
        steps: r.steps,
        workouts: r.workouts,
        groups: emojis(r.user_id),
      }));
  }

  const isOpen = (v: ChallengeView) => v.c.status === "pending" || v.c.status === "active";
  const invites = views.filter((v) => isOpen(v) && v.me.status === "invited" && !v.ended);
  const reviews = views.flatMap((v) =>
    isOpen(v) && v.c.kind === "custom" && v.me.status === "accepted"
      ? v.players.filter((p) => !p.is_me && p.proof_status === "pending" && p.my_vote === null).map((p) => ({ v, p }))
      : [],
  );
  const active = views.filter((v) => isOpen(v) && v.me.status === "accepted");
  const finished = views.filter((v) => !isOpen(v) && (v.me.status === "accepted" || v.me.status === "left") && v.c.status === "finished").slice(0, 8);

  const bigGroups = groups.filter((g) => g.members > 2);
  const groupsCard = (
    <Card
      title="Мои группы"
      eyebrow={<><Users aria-hidden className="size-3.5" /> Семья и друзья</>}
      action={
        groups.length > 0 && groups.length < 5 ? (
          <Link href="/people/group?new=1" className="inline-flex items-center gap-1 text-sm text-accent-ink">
            <Plus aria-hidden className="size-4" /> Новая
          </Link>
        ) : undefined
      }
    >
      {groups.length > 0 ? (
        <ul className="-my-1 divide-y divide-line">
          {groups.map((g, i) => {
            const mates = (boards[i] ?? []).filter((r) => !r.is_me);
            return (
              <li key={g.id}>
                <Link href={`/people/group?id=${g.id}`} className="flex items-center gap-3 py-2.5">
                  <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-2xl">
                    {g.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{g.name}</span>
                    <span className="block truncate text-xs text-ink-2">
                      {mates.length === 0
                        ? "Пока только вы: добавьте близких"
                        : `${g.members} ${plural(g.members, ["участник", "участника", "участников"])}: вы, ${mates.map((m) => m.display_name).join(", ")}`}
                    </span>
                  </span>
                  {mates.length > 0 && (
                    <span aria-hidden className="flex shrink-0 -space-x-2.5">
                      {mates.slice(0, 3).map((m) => (
                        <span key={m.user_id} className="rounded-full ring-2 ring-surface">
                          <Avatar id={m.user_id} name={m.display_name} avatar={m.avatar} size={30} />
                        </span>
                      ))}
                    </span>
                  )}
                  <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <>
          <p className="mb-3 text-sm text-ink-2">
            Создайте группу «Семья» или «Друзья»: участники видят шаги, сон, готовность и тренировки друг друга. Каждый сам выбирает, что показывать.
          </p>
          <Link href="/people/group?new=1" className={clsx(buttonClass("primary"), "w-full")}>
            <Plus aria-hidden className="size-4" /> Создать группу
          </Link>
        </>
      )}
    </Card>
  );
  const peopleCard =
    people.length === 0 ? (
      <Card title="Здесь будут ваши близкие" eyebrow={<><Users aria-hidden className="size-3.5" /> Люди</>}>
        <ul className="mb-4 space-y-2 text-sm text-ink-2">
          <li>👨‍👩‍👧 Пригласите близких: здесь появится каждый, кто зарегистрируется в приложении.</li>
          <li>📈 Вы увидите, как идут дела у каждого на этой неделе.</li>
          <li>⚔️ Бросайте вызовы: например, «Кто сделает больше шагов за неделю» или своё задание вроде «Научиться жонглировать» с фото или видео.</li>
        </ul>
        <Link href={groups.length ? `/people/group?id=${groups[0].id}#add` : "/people/group?new=1"} className={clsx(buttonClass("primary"), "w-full")}>
          {groups.length ? "Открыть ссылку-приглашение" : "Создать группу и пригласить"}
        </Link>
      </Card>
    ) : (
      <Card title="Рейтинг недели" eyebrow={<><Users aria-hidden className="size-3.5" /> Все участники</>}>
        <PeopleList people={people} myPoints={myPoints} />
        {people.length >= 2 && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
            <Link
              href="/people/new?teams=1"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink-2 hover:bg-surface-3"
            >
              <span aria-hidden>⚔️</span> Команда на команду
            </Link>
            {bigGroups.map((g) => (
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
        <p className="mt-3 text-xs text-ink-3">
          Очки начисляются за выполнение личных целей, поэтому соревноваться честно, даже если у вас разные часы и разная форма. Шаги и тренировки другого
          человека видны, только если вы с ним в одной группе и он это показывает.
          {groups.length === 0 && (
            <>
              {" "}
              <Link href="/people/group?new=1" className="text-accent-ink underline-offset-2 hover:underline">
                Создайте группу
              </Link>
              , чтобы видеть показатели друг друга и бросать вызовы всей семье.
            </>
          )}
        </p>
      </Card>
    );

  return (
    <>
      <PageHeader
        title="Люди"
        subtitle="Как дела у всех на этой неделе и ваши вызовы"
        action={
          people.length > 0 ? (
            <Link href="/people/new" className={clsx(buttonClass("primary"), "min-h-10 whitespace-nowrap px-3.5 text-sm")}>
              <Swords aria-hidden className="size-4" /> Новый вызов
            </Link>
          ) : undefined
        }
      />
      {loaded === null && (
        <div className="mb-4">
          <Notice tone="warn">Вызовы скоро заработают. Обновите страницу через пару минут.</Notice>
        </div>
      )}
      {/* Phones: the people list first, unless someone is waiting for an answer. */}
      <Split
        aside={
          <>
            {groupsCard}
            {peopleCard}
          </>
        }
        asideFirst={invites.length === 0 && reviews.length === 0 && groupInvites.length === 0}
      >
        {groupInvites.length > 0 && (
          <Card title="Вас приглашают в группу" eyebrow={<><Users aria-hidden className="size-3.5" /> Приглашение</>}>
            <ul className="space-y-3">
              {groupInvites.map((gi) => (
                <li key={gi.group_id} className="rounded-2xl border border-accent/30 bg-accent-wash p-3.5">
                  <div className="flex items-start gap-3">
                    <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-2xl">
                      {gi.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold leading-snug">«{gi.name}»</span>
                      <span className="mt-0.5 block text-xs text-ink-2">
                        Зовёт {gi.from}
                        {gi.members.length > 0 && ` · в группе: ${gi.members.join(", ")}`}
                      </span>
                    </span>
                  </div>
                  <p className="mb-3 mt-2 text-xs text-ink-3">
                    Участники группы видят шаги, тренировки, сон и готовность друг друга. Ваши вес, еда, алкоголь и цикл останутся скрытыми. Что показывать,
                    можно поменять в любой момент на странице группы.
                  </p>
                  <InviteAnswer groupId={gi.group_id} />
                </li>
              ))}
            </ul>
          </Card>
        )}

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
                        Автор: {v.author} · {periodText(v)}
                        {v.players.length + v.others.length > 2 &&
                          ` · ${v.players.length + v.others.length} ${plural(v.players.length + v.others.length, ["участник", "участника", "участников"])}`}
                      </span>
                    </span>
                  </Link>
                  {v.c.details && <p className="mt-2 text-sm text-ink-2">{v.c.details}</p>}
                  <p className="mb-3 mt-2 text-xs text-ink-3">
                    {v.c.kind === "metric" && v.combo
                      ? `Участники увидят только ваши итоги за эти дни по показателям: ${listMetrics(v.goals.map((g) => g.metric))}.`
                      : v.c.kind === "metric" && v.c.metric
                        ? `Участники увидят только ваш итог за эти дни по показателю «${METRICS[v.c.metric].label}».`
                        : "Нужно будет прислать фото или видео, а остальные участники решат, засчитать ли его."}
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
                <li>
                  📊 По данным часов: кто сделает больше шагов, проведёт больше тренировок или чаще будет спать по 7 часов. Можно выбрать сразу несколько показателей. Всё
                  считается одинаково для Garmin, Apple Watch и Android.
                </li>
                <li>🎯 Своё задание: «Научиться жонглировать», «Простоять в планке 3 минуты». Каждый присылает фото или видео, остальные решают, засчитать ли его.</li>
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
