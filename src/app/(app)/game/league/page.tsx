import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Suspense } from "react";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { loadBoard, loadFeed, loadGroups, loadPeople, type BoardRow } from "@/lib/game/queries";
import { addDays, formatMinutes, plural, weekStart } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { nowMs } from "@/lib/utils/dates";
import { Card, Notice, PageSkeleton } from "@/components/ui";
import { Avatar, Bubbles, Flame, GAME_GRADIENT, PointsBars, daysWord, pointsWord } from "@/components/game";
import { CreateGroupForm, InviteShare, LeaveGroupButton, RemoveMemberButton, ResetInviteButton } from "../game-client";
import { FeedList } from "../feed";

export const metadata: Metadata = { title: "Рейтинг" };

export default function LeaguePage({ searchParams }: PageProps<"/game/league">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <League searchParams={searchParams} />
    </Suspense>
  );
}

const PERIODS = { week: "Эта неделя", last: "Прошлая", month: "30 дней" } as const;
type Period = keyof typeof PERIODS;

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

async function League({ searchParams }: { searchParams: PageProps<"/game/league">["searchParams"] }) {
  const { supabase, userId, today, profile } = await requireUser();
  const sp = await searchParams;
  const [groups, feed] = await Promise.all([loadGroups(supabase, userId), loadFeed(supabase, userId, 60)]);
  const group = groups.find((g) => g.id === sp.group) ?? groups[0] ?? null;
  const period: Period = sp.period === "last" || sp.period === "month" ? sp.period : "week";
  const showCreate = sp.new === "1" || !group;
  const now = nowMs();

  const monday = weekStart(today);
  const range: [string, string] =
    period === "week" ? [monday, addDays(monday, 6)] : period === "last" ? [addDays(monday, -7), addDays(monday, -1)] : [addDays(today, -29), today];

  let board: BoardRow[] = [];
  let members: Array<{ user_id: string; role: string; name: string; avatar: string | null }> = [];
  let ownerAdmin = false;
  if (group) {
    const [b, m, people] = await Promise.all([
      loadBoard(supabase, group.id, range[0], range[1]).catch(() => []),
      supabase.from("group_members").select("user_id, role, joined_at").eq("group_id", group.id).order("joined_at"),
      loadPeople(supabase),
    ]);
    board = b;
    members = (m.data ?? []).map((x) => ({ user_id: x.user_id, role: x.role, name: people.get(x.user_id)?.name ?? "Участник", avatar: people.get(x.user_id)?.avatar ?? null }));
    const ownerId = members.find((x) => x.role === "owner")?.user_id;
    if (ownerId === userId) ownerAdmin = profile.is_admin;
    else if (ownerId && hasAdminKey()) {
      const { data } = await createAdminClient().from("profiles").select("is_admin").eq("id", ownerId).maybeSingle();
      ownerAdmin = Boolean(data?.is_admin);
    }
  }
  const linkNote = ownerAdmin
    ? "По ссылке можно сразу создать аккаунт и вступить, даже если человек ещё не пользуется приложением."
    : "По этой ссылке вступают те, у кого уже есть аккаунт. Новых людей регистрирует администратор.";
  const isOwner = group?.role === "owner";
  const memberIds = new Set(members.map((m) => m.user_id));
  const groupFeed = group && !showCreate ? feed.filter((f) => memberIds.has(f.user_id)).slice(0, 40) : feed.slice(0, 40);
  const link = group ? `${await origin()}/join?code=${group.invite_code}` : "";
  const elapsed = period === "week" ? Math.min(7, Math.round((Date.parse(today) - Date.parse(monday)) / 86_400_000) + 1) : period === "last" ? 7 : 30;

  return (
    <div className="space-y-4">
      {groups.length > 0 && (
        <nav aria-label="Группы" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {groups.map((g) => (
            <Link
              key={g.id}
              href={`/game/league?group=${g.id}`}
              aria-current={g.id === group?.id && !showCreate ? "page" : undefined}
              className={clsx(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm",
                g.id === group?.id && !showCreate ? "border-accent bg-accent-wash font-medium text-accent-ink" : "border-line bg-surface text-ink-2",
              )}
            >
              <span aria-hidden>{g.emoji}</span>
              {g.name}
            </Link>
          ))}
          {groups.length < 5 && (
            <Link href="/game/league?new=1" aria-label="Новая группа" className={clsx("inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-sm", sp.new === "1" ? "border-accent text-accent-ink" : "border-dashed border-line text-ink-2")}>
              <Plus className="size-4" /> Группа
            </Link>
          )}
        </nav>
      )}

      {showCreate && (
        <Card title={groups.length ? "Новая группа" : "Соревнуйтесь с близкими"}>
          {!groups.length && (
            <ul className="mb-4 space-y-1.5 text-sm text-ink-2">
              <li>🏆 Рейтинг недели по очкам усилий: шаги к своей цели, активные минуты, сон, задачи дня, дневник еды.</li>
              <li>⚖️ Честно для всех: каждый идёт к своим целям, поэтому новичок может обойти атлета, а Apple Watch и Garmin считаются одинаково.</li>
              <li>🔒 Участники видят только очки, серии, награды и то, чем вы решили поделиться в настройках. Вес, еда и пульс остаются вашими.</li>
              <li>👏 Лента тренировок и наград с реакциями.</li>
            </ul>
          )}
          <CreateGroupForm compact={groups.length > 0} />
        </Card>
      )}

      {group && !showCreate && (
        <>
          {sp.created === "1" && (
            <Card title="Группа создана! Пригласите близких">
              <p className="mb-3 text-sm text-ink-2">Отправьте ссылку в мессенджере. {linkNote}</p>
              <InviteShare link={link} groupName={group.name} />
            </Card>
          )}

          <Card
            title={
              <>
                <span aria-hidden>{group.emoji}</span> {group.name}
              </>
            }
          >
            <nav aria-label="Период" className="mb-3 inline-flex rounded-xl border border-line bg-surface p-1">
              {(Object.keys(PERIODS) as Period[]).map((p) => (
                <Link
                  key={p}
                  href={`/game/league?group=${group.id}&period=${p}`}
                  aria-current={p === period ? "page" : undefined}
                  className={clsx("rounded-xl px-3 py-1.5 text-sm font-semibold transition-colors", p === period ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink")}
                >
                  {PERIODS[p]}
                </Link>
              ))}
            </nav>
            {board.length === 0 ? (
              <Notice tone="warn">Не получилось загрузить рейтинг. Обновите страницу.</Notice>
            ) : (
              <ol className="space-y-2">
                {board.length >= 2 && (
                  <li className="list-none">
                    <Podium rows={board} />
                  </li>
                )}
                {board.map((r, i) => (
                  <BoardItem key={r.user_id} row={r} rank={i + 1} elapsed={elapsed} leader={board[0].points} />
                ))}
              </ol>
            )}
            {board.length === 1 && (
              <p className="mt-3 text-sm text-ink-2">В группе пока только вы. Ссылка-приглашение ниже, в карточке группы.</p>
            )}
            <p className="mt-3 text-xs text-ink-3">Очки усилий считаются от личных целей каждого. Столбики: очки по дням, зелёные — норма дня выполнена.</p>
          </Card>
        </>
      )}

      {/* The feed under a group shows only that group's people, so friends' news don't look like family news. */}
      <Card title={group && !showCreate ? `Лента: ${group.name}` : "Лента"}>
        <FeedList items={groupFeed} meId={userId} now={now} tz={profile.timezone} />
      </Card>

      {group && !showCreate && (
        <Card title="Участники и приглашение">
          <ul className="mb-4 divide-y divide-line">
            {members.map((m) => (
              <li key={m.user_id} className="flex items-center gap-3 py-2">
                <Avatar id={m.user_id} name={m.name} avatar={m.avatar} size={32} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {m.user_id === userId ? "Вы" : m.name}
                  {m.role === "owner" && <span className="ml-2 text-xs text-ink-3">создатель</span>}
                </span>
                {isOwner && m.user_id !== userId && <RemoveMemberButton groupId={group.id} userId={m.user_id} name={m.name} />}
              </li>
            ))}
          </ul>
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="text-sm text-ink-2">Ссылка-приглашение</span>
            {isOwner && <ResetInviteButton groupId={group.id} />}
          </div>
          <InviteShare link={link} groupName={group.name} />
          <p className="mt-2 text-xs text-ink-3">{linkNote} Если ссылка попала не туда, нажмите «Новая ссылка»: старая перестанет работать.</p>
          <div className="mt-4 border-t border-line pt-3">
            <LeaveGroupButton groupId={group.id} owner={isOwner} alone={members.length <= 1} />
          </div>
        </Card>
      )}
    </div>
  );
}

const PODIUM = [
  { place: 2, medal: "🥈", height: 60, avatar: 54 },
  { place: 1, medal: "🥇", height: 84, avatar: 68 },
  { place: 3, medal: "🥉", height: 44, avatar: 54 },
] as const;

/** Top three on a podium: 2nd | 1st | 3rd. */
function Podium({ rows }: { rows: BoardRow[] }) {
  return (
    <div className="relative overflow-hidden rounded-2xl px-3 pt-3 text-white" style={{ background: GAME_GRADIENT }} aria-label="Тройка лидеров" role="img">
      <Bubbles />
      <div className="relative grid grid-cols-3 items-end gap-2">
        {PODIUM.map((p) => {
          const r = rows[p.place - 1];
          if (!r) return <div key={p.place} />;
          return (
            <div key={p.place} className="flex min-w-0 flex-col items-center">
              {p.place === 1 && (
                <span aria-hidden className="animate-pop-in mb-0.5 text-2xl leading-none">
                  👑
                </span>
              )}
              <Avatar id={r.user_id} name={r.display_name} avatar={r.avatar} size={p.avatar} level={r.level} eager />
              <span className="mt-1 max-w-full truncate text-sm font-semibold">{r.is_me ? "Вы" : r.display_name}</span>
              <span className="tabular text-xs text-white/85">
                {fmt(r.points)} {pointsWord(r.points)}
              </span>
              <div
                className={clsx("animate-grow-y mt-1.5 flex w-full justify-center rounded-t-xl pt-1.5 text-2xl", p.place === 1 ? "bg-white/30" : "bg-white/20")}
                style={{ height: p.height }}
              >
                <span aria-hidden>{p.medal}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BoardItem({ row: r, rank, elapsed, leader }: { row: BoardRow; rank: number; elapsed: number; leader: number }) {
  const extras = [
    r.steps != null ? `${fmt(r.steps)} ${plural(r.steps, ["шаг", "шага", "шагов"])}` : null,
    r.workouts != null && r.workouts > 0 ? `${r.workouts} ${plural(r.workouts, ["тренировка", "тренировки", "тренировок"])}` : null,
    r.sleep_avg_min != null ? `сон ${formatMinutes(r.sleep_avg_min)}` : null,
  ].filter(Boolean);
  const gap = leader - r.points;
  return (
    <li className={clsx("rounded-xl border p-3", r.is_me ? "border-accent/40 bg-accent-wash" : "border-line")}>
      <div className="flex items-center gap-3">
        <span className="w-6 shrink-0 text-center text-lg font-semibold tabular">{rank <= 3 ? ["🥇", "🥈", "🥉"][rank - 1] : rank}</span>
        <Avatar id={r.user_id} name={r.display_name} avatar={r.avatar} size={44} level={r.level} badge={false} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{r.is_me ? `${r.display_name} (вы)` : r.display_name}</div>
          {/* The level sits on the second line, so on small phones the name is not cut to a letter. */}
          <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
            <span className="rounded-full bg-xp/15 px-1.5 text-[11px] font-semibold text-xp">уровень {r.level}</span>
            <span>
              норма выполнена {r.days_at_norm} из {elapsed} {plural(elapsed, ["дня", "дней", "дней"])}
              {r.streak > 0 && (
                <>
                  {" "}
                  · <Flame days={r.streak} active={r.streak_today} className="font-normal" /> {daysWord(r.streak)} подряд
                </>
              )}
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="tabular text-xl font-semibold leading-none">{fmt(r.points)}</div>
          <div className="text-[11px] text-ink-3">{pointsWord(r.points)}</div>
        </div>
      </div>
      <div className="mt-2 pl-9">
        <PointsBars values={r.daily} height={22} />
        {(extras.length > 0 || (rank > 1 && gap > 0)) && (
          <p className="mt-1.5 text-xs text-ink-2">
            {extras.join(" · ")}
            {rank > 1 && gap > 0 && r.is_me && <span className="text-accent-ink">{extras.length ? " · " : ""}до 1-го места не хватает {fmt(gap)} {pointsWord(gap)}</span>}
          </p>
        )}
      </div>
    </li>
  );
}
