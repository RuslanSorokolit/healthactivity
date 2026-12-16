import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronRight, Plus, Users } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadBoard, loadFeed, loadGroups, type BoardRow } from "@/lib/game/queries";
import { addDays, formatMinutes, plural, weekStart } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { nowMs } from "@/lib/utils/dates";
import { Card, Notice, PageSkeleton } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Avatar, Bubbles, Flame, GAME_GRADIENT, PointsBars, daysWord, pointsWord } from "@/components/game";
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

async function League({ searchParams }: { searchParams: PageProps<"/game/league">["searchParams"] }) {
  const { supabase, userId, today, profile } = await requireUser();
  const sp = await searchParams;
  // Groups are created and managed in «Люди» now; old links land there.
  if (sp.new === "1") redirect("/people/group?new=1");
  const [groups, feed] = await Promise.all([loadGroups(supabase, userId), loadFeed(supabase, userId, 60)]);
  const group = groups.find((g) => g.id === sp.group) ?? groups[0] ?? null;
  const period: Period = sp.period === "last" || sp.period === "month" ? sp.period : "week";
  const showCreate = !group;
  const now = nowMs();

  const monday = weekStart(today);
  const range: [string, string] =
    period === "week" ? [monday, addDays(monday, 6)] : period === "last" ? [addDays(monday, -7), addDays(monday, -1)] : [addDays(today, -29), today];

  const board: BoardRow[] = group ? await loadBoard(supabase, group.id, range[0], range[1]).catch(() => []) : [];
  const memberIds = new Set(board.map((m) => m.user_id));
  const groupFeed = group ? feed.filter((f) => memberIds.has(f.user_id)).slice(0, 40) : feed.slice(0, 40);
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
            <Link href="/people/group?new=1" aria-label="Новая группа" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-3 py-1.5 text-sm text-ink-2">
              <Plus className="size-4" /> Группа
            </Link>
          )}
        </nav>
      )}

      {showCreate && (
        <Card title="Соревнуйтесь с близкими">
          <ul className="mb-4 space-y-1.5 text-sm text-ink-2">
            <li>🏆 Рейтинг недели по очкам усилий: шаги к своей цели, активные минуты, сон, задачи дня, дневник еды.</li>
            <li>⚖️ Честно для всех: каждый идёт к своим целям, поэтому новичок может обойти атлета, а Apple Watch и Garmin считаются одинаково.</li>
            <li>📊 В группе видно показатели друг друга: шаги, сон, готовность. Каждый сам выбирает, что показывать.</li>
            <li>👏 Лента тренировок и наград с реакциями.</li>
          </ul>
          <Link href="/people/group?new=1" className={clsx(buttonClass("primary"), "w-full")}>
            <Plus aria-hidden className="size-4" /> Создать группу в разделе «Люди»
          </Link>
        </Card>
      )}

      {group && !showCreate && (
        <>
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
              <p className="mt-3 text-sm text-ink-2">
                В группе пока только вы.{" "}
                <Link href={`/people/group?id=${group.id}#add`} className="font-medium text-accent-ink">
                  Добавить людей
                </Link>
              </p>
            )}
            <p className="mt-3 text-xs text-ink-3">Очки усилий считаются от личных целей каждого. Столбики: очки по дням, зелёные — норма дня выполнена.</p>
          </Card>
        </>
      )}

      {group && !showCreate && (
        <Link href={`/people/group?id=${group.id}`} className="card flex items-center gap-3 rounded-2xl p-4 transition-colors hover:bg-surface-2">
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-2">
            <Users className="size-5 text-accent-ink" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-snug">Участники, приглашения и показатели группы</span>
            <span className="block text-xs text-ink-2">Теперь в разделе «Люди»: добавить человека, посмотреть сон и шаги всех, выйти из группы</span>
          </span>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
        </Link>
      )}

      {/* The feed under a group shows only that group's people, so friends' news don't look like family news. */}
      <Card title={group && !showCreate ? `Лента: ${group.name}` : "Лента"}>
        <FeedList items={groupFeed} meId={userId} now={now} tz={profile.timezone} />
      </Card>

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
