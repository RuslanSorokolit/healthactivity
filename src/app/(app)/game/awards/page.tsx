import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { readBodyAgeCache } from "@/lib/body-age/cache";
import { AWARD_BY_CODE, AWARDS, TIER_NAMES, evaluateAwards, type AwardCategory, type AwardDef } from "@/lib/game/awards";
import { loadChallengeOutcomes } from "@/lib/challenges/outcomes";
import { CHALLENGE_XP } from "@/lib/game/challenge-rewards";
import { denseRows } from "@/lib/game/engine";
import { computeStreak } from "@/lib/game/streaks";
import type { DayFacts } from "@/lib/game/types";
import { formatRecord } from "@/lib/game/labels";
import { levelCost, levelTitle } from "@/lib/game/levels";
import { DAY_NORM, PART_MAX, PERFECT_DAY, REST_DAY_NORM } from "@/lib/game/points";
import { loadStats } from "@/lib/game/queries";
import { formatDayRu } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, PageSkeleton } from "@/components/ui";
import { AwardMedal, Bubbles, GAME_GRADIENT, tierColor, tierName } from "@/components/game";
import { GameBootstrap } from "../game-client";

export const metadata: Metadata = { title: "Награды" };

export default function AwardsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Awards />
    </Suspense>
  );
}

const CATEGORIES: Array<{ key: AwardCategory; title: string }> = [
  { key: "general", title: "Постоянство" },
  { key: "steps", title: "Шаги" },
  { key: "workouts", title: "Тренировки" },
  { key: "sleep", title: "Сон" },
  { key: "food", title: "Питание" },
  { key: "body", title: "Вес и возраст тела" },
  { key: "brain", title: "Ясность ума и фокус" },
  { key: "challenges", title: "Вызовы" },
];

const RULES: Array<[string, string]> = [
  ["Шаги", `30 очков за свою дневную цель по шагам, до ${PART_MAX.steps} при перевыполнении в полтора раза`],
  ["Активные минуты", `1 очко за минуту (интенсивные считаются вдвое), до ${PART_MAX.active}`],
  ["Тренировка от 10 минут", `15 очков, вторая за день ещё 10`],
  ["Сон", `${PART_MAX.sleep} очков за 7+ часов, от 5 до 7 часов пропорционально`],
  ["Задачи дня из совета", `5 очков за задачу и 5 за все задачи сразу`],
  ["Дневник еды", `5 очков за приём пищи, до ${PART_MAX.food}`],
  ["Белок по плану", `${PART_MAX.protein} очков, если съели 90% белка из совета`],
  ["Самочувствие", `${PART_MAX.checkin} очков за отметку`],
  ["Взвешивание", `${PART_MAX.weight} очков за запись веса`],
  ["Фокус и мозг", `5 очков за сессию фокуса от 25 минут и 5 за тест реакции`],
];

async function Awards() {
  const { supabase, userId, today, profile } = await requireUser();
  const [stats, { data: earnedRows }, { data: points }, { data: goal }, challenges, { data: learning }] = await Promise.all([
    loadStats(supabase, userId),
    supabase.from("achievements").select("code, tier, earned_on").eq("user_id", userId),
    supabase.from("daily_points").select("date, points, goal, facts").eq("user_id", userId).lte("date", today).order("date"),
    supabase.from("goals").select("target_value, start_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
    loadChallengeOutcomes(supabase, userId, profile.timezone).catch(() => []),
    supabase.from("learning").select("stats").eq("user_id", userId).maybeSingle(),
  ]);
  if (!stats) return <GameBootstrap />;

  // Progress toward the next tier, from the same stored facts the engine uses.
  const rows = denseRows((points ?? []) as Array<{ date: string; points: number; goal: number; facts: DayFacts }>, today);
  const streak = computeStreak(rows, today);
  const progress = evaluateAwards({
    rows,
    streakRun: streak.runByDate,
    weightGoal: goal ? { target: Number(goal.target_value), start: goal.start_value != null ? Number(goal.start_value) : null } : null,
    challenges,
    bodyAge: readBodyAgeCache((learning as { stats?: unknown } | null)?.stats),
  });
  const earned = new Map<string, { tier: number; date: string }>();
  for (const e of earnedRows ?? []) {
    const cur = earned.get(e.code);
    if (!cur || e.tier > cur.tier) earned.set(e.code, { tier: e.tier, date: e.earned_on });
  }
  const totalTiers = AWARDS.reduce((s, a) => s + a.tiers.length, 0);
  const earnedTiers = (earnedRows ?? []).length;
  const tierCounts = [0, 0, 0];
  const shelf: Array<{ code: string; tier: number; date: string; def: AwardDef }> = [];
  for (const e of earnedRows ?? []) {
    const def = AWARD_BY_CODE.get(e.code);
    if (!def) continue;
    tierCounts[def.tiers.length === 1 ? 2 : Math.max(0, Math.min(2, e.tier - 1))] += 1;
    shelf.push({ code: e.code, tier: e.tier, date: e.earned_on, def });
  }
  shelf.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.tier - a.tier));
  shelf.splice(8);

  // The unfinished award closest to its next tier, as a nudge.
  let closest: { def: AwardDef; frac: number; hint: string } | null = null;
  for (const p of progress) {
    const tier = earned.get(p.def.code)?.tier ?? 0;
    const next = p.def.tiers[tier];
    if (next == null || p.value >= next) continue;
    const prev = tier > 0 ? p.def.tiers[tier - 1] : 0;
    const frac = Math.max(0, Math.min(0.999, (p.value - prev) / (next - prev)));
    if (frac > 0 && (!closest || frac > closest.frac)) closest = { def: p.def, frac, hint: `Пройдено ${Math.floor(frac * 100)}%: ${p.def.what(next)}.` };
  }

  return (
    <div className="space-y-4">
      {/* Trophy shelf */}
      <section className="relative overflow-hidden rounded-3xl p-5 text-white shadow-lg shadow-accent/20" style={{ background: GAME_GRADIENT }}>
        <Bubbles />
        <div className="relative">
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-sm text-white/85">Коллекция наград</div>
              <div className="tabular text-4xl font-bold leading-tight">
                {earnedTiers} <span className="text-lg font-medium text-white/75">из {totalTiers}</span>
              </div>
            </div>
            <div className="flex gap-2">
              {TIER_NAMES.map((t, i) => (
                <div key={t} className="flex min-w-12 flex-col items-center rounded-2xl bg-white/15 px-2 py-1.5">
                  <span className="size-4 rounded-full ring-2 ring-white/60" style={{ background: tierColor(i + 1, 3) }} />
                  <span className="tabular mt-1 text-base font-bold leading-none">{tierCounts[i]}</span>
                  <span className="mt-0.5 text-[10px] text-white/80">{t}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/20" aria-hidden>
            <div className="animate-grow-x h-full rounded-full bg-white" style={{ width: `${Math.max(3, (earnedTiers / totalTiers) * 100)}%` }} />
          </div>
          {shelf.length > 0 && (
            <ul className="mt-4 flex gap-3 overflow-x-auto rounded-2xl bg-white/10 p-3" aria-label="Последние награды">
              {shelf.map((a, i) => (
                <li key={`${a.code}${a.tier}`} className="animate-pop-in shrink-0" style={{ animationDelay: `${i * 70}ms` }} title={a.def.title}>
                  <AwardMedal def={a.def} tier={a.tier} size={48} />
                </li>
              ))}
            </ul>
          )}
          {closest && (
            <p className="mt-3 text-sm text-white/90">
              🎯 Ближе всего: <b>{closest.def.title}</b>. {closest.hint}
            </p>
          )}
        </div>
      </section>

      {CATEGORIES.map((cat) => {
        const list = progress.filter((p) => p.def.category === cat.key);
        if (!list.length) return null;
        return (
          <Card key={cat.key} title={cat.title}>
            <ul className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
              {list.map((p) => {
                const got = earned.get(p.def.code);
                const tier = Math.max(got?.tier ?? 0, 0);
                const next = p.def.tiers[tier] ?? null;
                const prevThreshold = tier > 0 ? p.def.tiers[tier - 1] : 0;
                const frac = next ? Math.max(0, Math.min(1, (p.value - prevThreshold) / (next - prevThreshold))) : 1;
                const tn = tierName(tier, p.def.tiers.length);
                return (
                  <li key={p.def.code} className="flex gap-3">
                    <AwardMedal def={p.def} tier={tier} size={56} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium">{p.def.title}</span>
                        {tn && <span className="text-xs" style={{ color: tierColor(tier, p.def.tiers.length) }}>{tn}</span>}
                      </div>
                      <p className="text-xs text-ink-2">
                        {next ? <>Следующая ступень: {p.def.what(next)}</> : <>Все ступени пройдены · {p.def.what(p.def.tiers.at(-1)!)}</>}
                      </p>
                      {next && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                            <div className="h-full rounded-full" style={{ width: `${Math.max(frac > 0 ? 4 : 0, frac * 100)}%`, background: tierColor(tier + 1, p.def.tiers.length) }} />
                          </div>
                          <span className="tabular shrink-0 text-[11px] text-ink-3">
                            {fmt(Math.min(p.value, next), p.def.code === "distance" || p.def.code === "weight_loss" || p.def.code === "deep_work" || p.def.code === "body_younger" || p.def.code === "body_gain" ? 1 : 0)} / {fmt(next)}
                          </span>
                        </div>
                      )}
                      {got && <p className="mt-1 text-[11px] text-ink-3">получено {formatDayRu(got.date)}</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}

      <Card title="Личные рекорды">
        {stats.records.length ? (
          <ul className="divide-y divide-line">
            {stats.records.map((r) => (
              <li key={r.key} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span>{r.label}</span>
                <span className="shrink-0 text-right">
                  <b className="tabular">{formatRecord(r.value, r.format)}</b>
                  <span className="ml-2 text-xs text-ink-3">{r.key === "points_week" ? `неделя с ${formatDayRu(r.date)}` : formatDayRu(r.date)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">Рекорды появятся с первыми данными.</p>
        )}
        <p className="mt-2 text-xs text-ink-3">О новом рекорде узнают участники ваших групп (кроме HRV и готовности: они видны только вам).</p>
      </Card>

      <Card title="Как начисляются очки">
        <div id="rules" className="scroll-mt-4" />
        <ul className="divide-y divide-line text-sm">
          {RULES.map(([k, v]) => (
            <li key={k} className="flex justify-between gap-4 py-2">
              <span className="shrink-0 font-medium">{k}</span>
              <span className="text-right text-ink-2">{v}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1.5 text-sm text-ink-2">
          <p>
            Норма дня {DAY_NORM} очков ({REST_DAY_NORM} в день отдыха по плану), максимум 200. День с нормой продлевает серию 🔥. Один пропуск в неделю закрывает заморозка ❄️.
          </p>
          <p>
            Вызовы дают опыт сверху (вызов засчитывается, если в нём было хотя бы 2 участника): {CHALLENGE_XP.played} XP за участие до конца, за победу ещё {CHALLENGE_XP.win} XP (+{CHALLENGE_XP.perExtraOpponent} за каждого соперника сверх одного, до {CHALLENGE_XP.winMax}), за достигнутую цель, победу команды или выполненное задание ещё по {CHALLENGE_XP.target} XP. На норму дня и серию это не влияет.
          </p>
          <p>
            «Идеальный день» — {PERFECT_DAY}+ очков. Уровни: первый стоит {levelCost(1)} XP, каждый следующий на 150 дороже. Звания: {[1, 2, 4, 6, 9, 12, 16, 21].map((l) => levelTitle(l)).join(" → ")}.
          </p>
        </div>
      </Card>
    </div>
  );
}
