import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { AWARDS, TIER_NAMES, evaluateAwards, type AwardCategory } from "@/lib/game/awards";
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
import { AwardMedal, tierColor, tierName } from "@/components/game";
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
  { key: "body", title: "Вес" },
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
];

async function Awards() {
  const { supabase, userId, today } = await requireUser();
  const [stats, { data: earnedRows }, { data: points }, { data: goal }] = await Promise.all([
    loadStats(supabase, userId),
    supabase.from("achievements").select("code, tier, earned_on").eq("user_id", userId),
    supabase.from("daily_points").select("date, points, goal, facts").eq("user_id", userId).lte("date", today).order("date"),
    supabase.from("goals").select("target_value, start_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
  ]);
  if (!stats) return <GameBootstrap />;

  // Progress toward the next tier, from the same stored facts the engine uses.
  const rows = denseRows((points ?? []) as Array<{ date: string; points: number; goal: number; facts: DayFacts }>, today);
  const streak = computeStreak(rows, today);
  const progress = evaluateAwards({
    rows,
    streakRun: streak.runByDate,
    weightGoal: goal ? { target: Number(goal.target_value), start: goal.start_value != null ? Number(goal.start_value) : null } : null,
  });
  const earned = new Map<string, { tier: number; date: string }>();
  for (const e of earnedRows ?? []) {
    const cur = earned.get(e.code);
    if (!cur || e.tier > cur.tier) earned.set(e.code, { tier: e.tier, date: e.earned_on });
  }
  const totalTiers = AWARDS.reduce((s, a) => s + a.tiers.length, 0);
  const earnedTiers = (earnedRows ?? []).length;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-ink-2">Получено наград</div>
            <div className="tabular text-3xl font-semibold">
              {earnedTiers} <span className="text-lg font-normal text-ink-3">из {totalTiers}</span>
            </div>
          </div>
          <div className="flex gap-3 text-center text-xs text-ink-2">
            {TIER_NAMES.map((t, i) => (
              <div key={t} className="flex flex-col items-center gap-1">
                <span className="size-4 rounded-full" style={{ background: tierColor(i + 1, 3) }} />
                {t}
              </div>
            ))}
          </div>
        </div>
      </Card>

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
                            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(frac > 0 ? 4 : 0, frac * 100)}%` }} />
                          </div>
                          <span className="tabular shrink-0 text-[11px] text-ink-3">
                            {fmt(Math.min(p.value, next), p.def.code === "distance" || p.def.code === "weight_loss" ? 1 : 0)} / {fmt(next)}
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
            «Идеальный день» — {PERFECT_DAY}+ очков. Уровни: первый стоит {levelCost(1)} XP, каждый следующий на 150 дороже. Звания: {[1, 2, 4, 6, 9, 12, 16, 21].map((l) => levelTitle(l)).join(" → ")}.
          </p>
        </div>
      </Card>
    </div>
  );
}
