import type { Metadata } from "next";
import { isPhotoAvatar } from "@/lib/photos";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronRight, Snowflake } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { awardDef } from "@/lib/game/engine";
import { levelFor } from "@/lib/game/levels";
import { dayPoints, DAY_NORM, PART_MAX, pointsTips } from "@/lib/game/points";
import { computeStreak } from "@/lib/game/streaks";
import { SEASON_TIERS, seasonOf, tierProgress, tierThresholds } from "@/lib/game/seasons";
import { emptyFacts } from "@/lib/game/types";
import { loadBoard, loadGroups, loadPointsDays, loadStats } from "@/lib/game/queries";
import { addDays, formatDayRu, weekStart, weekdayIndex } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, PageSkeleton } from "@/components/ui";
import { Avatar, AwardMedal, Bubbles, Flame, GAME_GRADIENT, PointsBars, PointsRing, StatPill, daysWord, pointsWord, tierName } from "@/components/game";
import { GameBootstrap, RecalcButton } from "./game-client";

export const metadata: Metadata = { title: "Прогресс" };

export default function GamePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview />
    </Suspense>
  );
}

const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

async function Overview() {
  const { supabase, userId, today, profile } = await requireUser();
  const monday = weekStart(today);
  const [stats, recent, streakRows, groups, awardsRes, { count: awardsCount }] = await Promise.all([
    loadStats(supabase, userId),
    loadPointsDays(supabase, userId, addDays(monday, -7), today),
    supabase.from("daily_points").select("date, points, goal").eq("user_id", userId).gte("date", addDays(today, -119)).lte("date", today).order("date"),
    loadGroups(supabase, userId),
    supabase.from("achievements").select("code, tier, earned_on").eq("user_id", userId).order("earned_on", { ascending: false }).order("created_at", { ascending: false }).limit(6),
    supabase.from("achievements").select("code", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  if (!stats) return <GameBootstrap />;

  const byDate = new Map(recent.map((d) => [d.date, d]));
  const todayRow = byDate.get(today);
  const todayPts = todayRow ? { points: todayRow.points, goal: todayRow.goal, parts: todayRow.parts } : dayPoints(emptyFacts(today));
  const done = todayPts.points >= todayPts.goal;
  const tips = pointsTips({ date: today, ...todayPts });

  const streak = computeStreak((streakRows.data ?? []) as Array<{ date: string; points: number; goal: number }>, today);
  const freezeSet = new Set(streak.freezes);
  const level = levelFor(stats.xp);

  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const lastWeek = week.map((d) => addDays(d, -7));
  const thisVals = week.map((d) => (d <= today ? (byDate.get(d)?.points ?? 0) : 0));
  const lastVals = lastWeek.map((d) => byDate.get(d)?.points ?? 0);
  const idx = weekdayIndex(today);
  const thisTotal = thisVals.slice(0, idx + 1).reduce((a, b) => a + b, 0);
  const lastToSameDay = lastVals.slice(0, idx + 1).reduce((a, b) => a + b, 0);
  const diff = thisTotal - lastToSameDay;
  const hadLastWeek = lastVals.some((v) => v > 0);

  // This month's season: points so far and the tier.
  const season = seasonOf(today);
  const seasonPoints = ((streakRows.data ?? []) as Array<{ date: string; points: number }>).filter((r) => r.date >= season.start).reduce((s, r) => s + Number(r.points), 0);
  const seasonProg = tierProgress(seasonPoints, tierThresholds(season, profile.created_at?.slice(0, 10) ?? null));
  const seasonTier = SEASON_TIERS[seasonProg.tier - 1] ?? null;

  const group = groups[0] ?? null;
  const board = group ? (await loadBoard(supabase, group.id, monday, addDays(monday, 6)).catch(() => [])) : [];
  const myRank = board.findIndex((r) => r.is_me) + 1;

  return (
    <div className="space-y-4">
      {/* Player card */}
      <section className="relative overflow-hidden rounded-3xl p-5 text-white shadow-lg shadow-accent/20" style={{ background: GAME_GRADIENT }}>
        <Bubbles />
        <div className="relative">
          <div className="flex items-center gap-3">
            <Avatar id={userId} name={profile.display_name} avatar={profile.avatar} size={68} level={level.level} eager />
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-semibold leading-tight">{profile.display_name}</div>
              <div className="text-sm text-white/85">
                Уровень {level.level} · {level.title}
              </div>
              {!isPhotoAvatar(profile.avatar) && (
                <Link href="/settings#photo" className="mt-1.5 inline-flex rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
                  📸 Добавить своё фото
                </Link>
              )}
            </div>
            <div className="text-right">
              <div className="tabular text-2xl font-bold leading-none">{fmt(stats.xp)}</div>
              <div className="mt-1 text-[11px] uppercase tracking-wide text-white/75">XP</div>
            </div>
          </div>
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/20" role="img" aria-label={`До ${level.level + 1}-го уровня ${fmt(level.next - stats.xp)} XP`}>
            <div className="animate-grow-x h-full rounded-full bg-white" style={{ width: `${Math.max(3, level.progress * 100)}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between text-xs text-white/80">
            <span>уровень {level.level}</span>
            <span>
              ещё {fmt(level.next - stats.xp)} XP до уровня {level.level + 1}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <StatPill emoji="🔥" value={streak.current} label={`${daysWord(streak.current)} подряд`} />
            <StatPill emoji="🏅" value={awardsCount ?? 0} label="наград" />
            {group && myRank > 0 ? (
              <StatPill emoji={["🥇", "🥈", "🥉"][myRank - 1] ?? "🏆"} value={`${myRank}-е`} label={`место · ${group.name}`} />
            ) : (
              <StatPill emoji="🏆" value={fmt(stats.streak_best)} label="лучшая серия" />
            )}
          </div>
        </div>
      </section>

      {/* This month's season */}
      <Link href="/game/season" className="card flex items-center gap-3 rounded-2xl p-4 transition-colors hover:bg-surface-2">
        <span aria-hidden className={clsx("flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-2xl", !seasonTier && "grayscale-[0.3]")}>
          {seasonTier?.emoji ?? "🌱"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-snug">
            Сезон «{season.name}»: {seasonTier ? seasonTier.name.toLowerCase() : "пока без ранга"}
          </span>
          <span className="block text-xs text-ink-2">
            {fmt(seasonPoints)} {pointsWord(seasonPoints)}
            {seasonProg.next ? ` · до ранга «${seasonProg.next.name}» ещё ${fmt(seasonProg.toNext)}` : " · высший ранг"}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
      </Link>

      {/* Today and the streak */}
      <Card>
        <div className="flex items-center gap-5">
          <PointsRing points={todayPts.points} goal={todayPts.goal} />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-ink-2">Очки сегодня</div>
            <div className="mt-0.5 text-lg font-semibold leading-snug">
              {done ? "Норма дня выполнена 🎉" : `Ещё ${todayPts.goal - todayPts.points} ${pointsWord(todayPts.goal - todayPts.points)} до нормы`}
            </div>
            <p className="mt-1 text-xs text-ink-2">
              {todayPts.goal < DAY_NORM ? `По плану день отдыха: норма ${todayPts.goal} очков.` : `Норма дня ${DAY_NORM} очков, максимум 200.`} Шаги и сон добавляются после синхронизации часов.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl">
              <Flame days={streak.current} active={streak.current > 0} />
              <span className="ml-1.5 text-sm font-normal text-ink-2">{daysWord(streak.current)} подряд</span>
            </span>
            <span className="text-xs text-ink-2">рекорд: {streak.best}</span>
          </div>
          <ol className="mt-2 grid grid-cols-7 gap-1" aria-label="Дни этой недели">
            {week.map((d, i) => {
              const pts = byDate.get(d);
              const reached = pts != null && pts.points >= pts.goal;
              const state = d > today ? "future" : reached ? "done" : freezeSet.has(d) ? "freeze" : d === today ? "today" : "miss";
              return (
                <li key={d} className="flex flex-col items-center gap-1">
                  <span
                    className={clsx(
                      "flex size-9 items-center justify-center rounded-full text-sm font-semibold",
                      state === "done" && "bg-gradient-to-b from-[#ff9a3c] to-flame text-white shadow-sm shadow-flame/40",
                      state === "freeze" && "bg-accent-wash text-accent-ink",
                      state === "today" && "border-2 border-dashed border-flame text-flame",
                      state === "miss" && "bg-surface-2 text-ink-3",
                      state === "future" && "border border-line text-ink-3",
                    )}
                    title={state === "freeze" ? "Пропуск закрыт заморозкой" : undefined}
                  >
                    {state === "done" ? "🔥" : state === "freeze" ? <Snowflake className="size-4" /> : state === "miss" ? "–" : state === "today" ? (pts?.points ?? 0) : ""}
                  </span>
                  <span className={clsx("text-[11px]", d === today ? "font-semibold text-ink" : "text-ink-3")}>{WD[i]}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-xs text-ink-2">
            {streak.todayDone ? "Сегодняшний день засчитан. " : "Наберите норму, чтобы засчитать сегодня. "}
            {streak.freezeAvailable ? "❄️ На этой неделе есть заморозка: один пропуск серию не сломает." : "❄️ Заморозка этой недели уже использована."}
          </p>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Points breakdown */}
        <Card title="Из чего сложились очки сегодня">
          <ul className="space-y-2.5">
            {todayPts.parts.map((p) => (
              <li key={p.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>
                    {p.label} <span className="text-xs text-ink-2">· {p.detail}</span>
                  </span>
                  <span className={clsx("tabular shrink-0 font-semibold", p.points === 0 && "text-ink-3")}>
                    {p.points}
                    <span className="font-normal text-ink-3">/{PART_MAX[p.key]}</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-accent-wash">
                  <div className="animate-grow-x h-full rounded-full bg-accent" style={{ width: `${(p.points / p.max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {tips.length > 0 && (
            <div className="mt-4 rounded-xl bg-surface-2 p-3">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">Как добрать очки</h3>
              <ul className="space-y-1.5">
                {tips.slice(0, 4).map((t) => (
                  <li key={t.key} className="flex items-start justify-between gap-3 text-sm">
                    <span>{t.text}</span>
                    <span className="shrink-0 rounded-full bg-good/15 px-2 py-0.5 text-xs font-semibold text-good-ink">+{t.gain}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          {/* This week against the last one */}
          <Card title="Вы против себя прошлой недели">
            <div className="mb-3 flex items-baseline gap-3">
              <span className="tabular text-2xl font-semibold">{fmt(thisTotal)}</span>
              <span className="text-sm text-ink-2">{pointsWord(thisTotal)} за неделю</span>
            </div>
            <PointsBars values={thisVals} ghost={lastVals} highlight={idx} height={64} />
            <div className="mt-1 grid grid-cols-7 text-center text-[11px] text-ink-3">
              {WD.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <p className="mt-3 text-sm">
              {!hadLastWeek ? (
                <span className="text-ink-2">Серые столбики покажут прошлую неделю: со следующего понедельника вы соревнуетесь сами с собой.</span>
              ) : diff >= 0 ? (
                <>
                  Опережаете прошлую неделю на <b className="text-good-ink">{fmt(diff)}</b> {pointsWord(diff)} 💪
                </>
              ) : (
                <>
                  Отстаёте от прошлой недели на <b className="text-critical-ink">{fmt(-diff)}</b> {pointsWord(-diff)}. Ещё можно догнать!
                </>
              )}
            </p>
          </Card>

          {/* League preview */}
          <Card
            title={group ? `${group.emoji} ${group.name}: неделя` : "Соревнуйтесь с близкими"}
            action={
              <Link href={group ? "/game/league" : "/people/group?new=1"} className="inline-flex items-center text-sm text-accent-ink">
                {group ? "Весь рейтинг" : "Создать группу"}
                <ChevronRight className="size-4" />
              </Link>
            }
          >
            {group && board.length > 0 ? (
              <ol className="space-y-2">
                {board.slice(0, 3).map((r, i) => (
                  <li key={r.user_id} className={clsx("flex items-center gap-3 rounded-xl px-2 py-1.5", r.is_me && "bg-accent-wash")}>
                    <span className="w-6 text-center text-lg">{["🥇", "🥈", "🥉"][i]}</span>
                    <Avatar id={r.user_id} name={r.display_name} avatar={r.avatar} size={36} level={r.level} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.is_me ? "Вы" : r.display_name}</span>
                    <Flame days={r.streak} active={r.streak_today} className="text-sm" />
                    <span className="tabular w-14 text-right font-semibold">{fmt(r.points)}</span>
                  </li>
                ))}
                {myRank > 3 && <li className="px-2 text-sm text-ink-2">Вы на {myRank}-м месте</li>}
                {board.length === 1 && (
                  <li className="px-2 text-sm text-ink-2">
                    Пока вы одни:{" "}
                    <Link href={`/people/group?id=${group.id}#add`} className="text-accent-ink">
                      добавьте близких
                    </Link>
                    .
                  </li>
                )}
              </ol>
            ) : (
              <p className="text-sm text-ink-2">
                Создайте группу «Семья» или «Друзья» и отправьте ссылку. Сравниваются очки усилий: каждый идёт к своим целям, поэтому новичок может обойти атлета.
              </p>
            )}
          </Card>

          {/* Recent awards */}
          <Card
            title="Последние награды"
            action={
              <Link href="/game/awards" className="inline-flex items-center text-sm text-accent-ink">
                Все награды
                <ChevronRight className="size-4" />
              </Link>
            }
          >
            {(awardsRes.data ?? []).length ? (
              <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6 lg:grid-cols-3">
                {(awardsRes.data ?? []).map((a) => {
                  const def = awardDef(a.code);
                  if (!def) return null;
                  const tn = tierName(a.tier, def.tiers.length);
                  return (
                    <li key={`${a.code}${a.tier}`} className="flex flex-col items-center text-center">
                      <AwardMedal def={def} tier={a.tier} size={52} />
                      <span className="mt-2 text-xs font-medium leading-tight">{def.title}</span>
                      <span className="text-[11px] text-ink-3">{tn ?? formatDayRu(a.earned_on)}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">Первая награда «Старт» придёт с первыми данными. Дальше: серии, шаги, сон, тренировки, дневник еды.</p>
            )}
          </Card>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 px-1 text-xs text-ink-3">
        <Link href="/game/awards#rules" className="underline">
          Как начисляются очки
        </Link>
        <RecalcButton />
      </div>
    </div>
  );
}
