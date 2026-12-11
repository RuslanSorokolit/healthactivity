import type { Metadata } from "next";
import { Suspense } from "react";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { daysLeft, rankSeason, seasonOf, SEASON_TIERS, tierFor, tierProgress, tierThresholds } from "@/lib/game/seasons";
import { settleSeason } from "@/lib/game/season-server";
import { nowMs, plural } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, PageSkeleton, Split } from "@/components/ui";
import { Avatar, Bubbles, GAME_GRADIENT, pointsWord } from "@/components/game";

export const metadata: Metadata = { title: "Сезон" };

export default function SeasonPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SeasonScreen />
    </Suspense>
  );
}

interface Row {
  user_id: string;
  display_name: string;
  avatar: string | null;
  is_me: boolean;
  points: number;
  level: number;
  joined_on: string;
}

const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

async function SeasonScreen() {
  const { supabase, userId, today, profile } = await requireUser();
  const season = seasonOf(today);
  // Last month's results are written by the first visit or sync after it ends.
  if (hasAdminKey()) await settleSeason(createAdminClient(), nowMs()).catch(() => false);

  const [board, history] = await Promise.all([
    supabase.rpc("people_directory", { p_from: season.start, p_to: season.end }),
    supabase.from("season_results").select("season, points, tier, rank, players").eq("user_id", userId).order("season", { ascending: false }).limit(12),
  ]);
  const rows = ((board.data ?? []) as Row[]).map((r) => ({
    ...r,
    tier: tierFor(r.points, tierThresholds(season, r.joined_on)),
  }));
  const ranked = rankSeason(rows);
  const me = ranked.find((r) => r.is_me);
  const myPoints = me?.points ?? 0;
  const thresholds = tierThresholds(season, profile.created_at?.slice(0, 10) ?? me?.joined_on ?? null);
  const prog = tierProgress(myPoints, thresholds);
  const myTier = SEASON_TIERS[prog.tier - 1] ?? null;
  const left = daysLeft(season, today);
  const active = ranked.filter((r) => r.points > 0).length;
  const endDay = Number(season.end.slice(8, 10));

  return (
    <div className="space-y-4 lg:space-y-5">
      <section className="relative overflow-hidden rounded-3xl p-5 text-white shadow-lg shadow-accent/20 lg:p-6" style={{ background: GAME_GRADIENT }}>
        <Bubbles />
        <div className="relative">
          <div className="text-xs font-bold uppercase tracking-[0.1em] text-white/80">Сезон</div>
          <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-[26px] font-bold leading-tight tracking-tight">{season.name}</h2>
            <span className="text-sm text-white/85">
              {left > 0 ? `ещё ${left} ${plural(left, ["день", "дня", "дней"])}, до ${endDay} ${MONTHS_GEN[Number(season.id.slice(5, 7)) - 1]}` : "подводим итоги"}
            </span>
          </div>

          <div className="mt-4 flex items-center gap-4">
            <span
              aria-hidden
              className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-4xl backdrop-blur-sm"
              style={myTier ? { boxShadow: `0 0 0 2px ${myTier.color}, 0 0 24px ${myTier.color}66` } : undefined}
            >
              {myTier?.emoji ?? "🌱"}
            </span>
            <div className="min-w-0">
              <div className="text-lg font-semibold leading-tight">{myTier ? myTier.name : "Пока без ранга"}</div>
              <div className="text-sm text-white/85">
                <b className="tabular">{fmt(myPoints)}</b> {pointsWord(myPoints)} за сезон
                {me?.rank ? ` · ${me.rank}-е место из ${active}` : ""}
              </div>
            </div>
          </div>

          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/20" role="img" aria-label={prog.next ? `До ранга «${prog.next.name}» ${fmt(prog.toNext)} очков` : "Высший ранг сезона"}>
            <div className="animate-grow-x h-full rounded-full bg-white" style={{ width: `${Math.max(3, prog.progress * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-white/85">
            {prog.next
              ? `До ранга «${prog.next.name}» ещё ${fmt(prog.toNext)} ${pointsWord(prog.toNext)}: это около ${fmt(Math.ceil(prog.toNext / Math.max(1, left)))} в день.`
              : "Высший ранг сезона! Дальше только удерживать темп."}
          </p>

          <ol className="mt-4 grid grid-cols-4 gap-2" aria-label="Ранги сезона">
            {SEASON_TIERS.map((t, i) => {
              const reached = prog.tier >= t.level;
              return (
                <li key={t.level} className={clsx("rounded-2xl px-1.5 py-2 text-center", reached ? "bg-white/25" : "bg-white/10")}>
                  <div className={clsx("text-xl leading-none", !reached && "opacity-50 grayscale")} aria-hidden>
                    {t.emoji}
                  </div>
                  <div className="mt-1 text-[11px] font-semibold leading-tight">{t.name}</div>
                  <div className="tabular text-[10.5px] text-white/75">{fmt(thresholds[i])}</div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <Split
        aside={
          <>
            <Card title="Как устроен сезон">
              <ul className="space-y-2 text-sm text-ink-2">
                <li>📅 Сезон длится месяц. Первого числа все начинают с нуля.</li>
                <li>⭐ Считаются обычные очки усилий: шаги к своей цели, активность, сон, задачи дня. Каждый идёт к своим целям, поэтому честно для всех.</li>
                <li>🏅 Ранг зависит только от вас: в среднем 30 очков в день дают бронзу, 60 серебро, 90 золото, 120 алмаз. Если вы пришли посреди месяца, считаются только ваши дни.</li>
                <li>🏆 Итоги подводятся 2-го числа. Тройка лидеров и все, кто взял золото или алмаз, попадают в ленту групп.</li>
              </ul>
            </Card>
            <Card title="Ваши прошлые сезоны">
              {(history.data ?? []).length === 0 ? (
                <p className="text-sm text-ink-2">Здесь появятся итоги: ранг и место за каждый месяц.</p>
              ) : (
                <ul className="-my-1 divide-y divide-line">
                  {(history.data ?? []).map((h) => {
                    const s = seasonOf(`${h.season}-01`);
                    const t = SEASON_TIERS[h.tier - 1];
                    return (
                      <li key={h.season} className="flex items-center gap-3 py-2.5">
                        <span aria-hidden className={clsx("text-2xl", !t && "opacity-40 grayscale")}>
                          {t?.emoji ?? "🌱"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{s.fullName}</span>
                          <span className="block text-xs text-ink-2">
                            {t ? t.name : "без ранга"}
                            {h.rank ? ` · ${h.rank}-е место из ${h.players}` : ""}
                          </span>
                        </span>
                        <span className="tabular text-sm font-semibold">{fmt(h.points)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </>
        }
      >
        <Card title="Таблица сезона" eyebrow="Все в приложении">
          {ranked.length === 0 ? (
            <p className="text-sm text-ink-2">Таблица появится, когда начнут приходить очки.</p>
          ) : (
            <ol className="-my-1 divide-y divide-line">
              {ranked.map((r) => {
                const t = SEASON_TIERS[r.tier - 1];
                return (
                  <li key={r.user_id} className={clsx("-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5", r.is_me && "bg-accent-wash")}>
                    <span className="tabular w-7 shrink-0 text-center text-base font-semibold text-ink-2">
                      {r.rank && r.rank <= 3 ? ["🥇", "🥈", "🥉"][r.rank - 1] : (r.rank ?? "–")}
                    </span>
                    <Avatar id={r.user_id} name={r.display_name} avatar={r.avatar} size={38} level={r.level} badge={false} />
                    <span className="min-w-0 flex-1">
                      <span className={clsx("block truncate text-sm", r.is_me ? "font-bold" : "font-medium")}>{r.is_me ? "Вы" : r.display_name}</span>
                      <span className="block text-xs text-ink-2">{t ? `${t.emoji} ${t.name}` : "пока без ранга"}</span>
                    </span>
                    <span className="tabular shrink-0 text-right font-semibold">{fmt(r.points)}</span>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="mt-3 text-xs text-ink-3">Видны все, кто не скрыл себя в настройках. Очки обновляются после синхронизации часов.</p>
        </Card>
      </Split>
    </div>
  );
}
