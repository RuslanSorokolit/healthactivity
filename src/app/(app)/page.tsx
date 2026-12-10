import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BedDouble, Brain, ChevronRight, Dumbbell, Salad, Settings, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadDays, type SleepRecord } from "@/lib/data/days";
import { hasAiKey } from "@/lib/ai/client";
import { AI_MODELS, isAiModel } from "@/lib/ai/models";
import type { Recommendation } from "@/lib/ai/recommendation";
import type { ReadinessComponent } from "@/lib/metrics/readiness";
import { addDays, formatDayRu, formatMinutes, formatTimeIn, nowMs } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, Notice, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { ReadinessBadge, ReadinessComponents, ReadinessRing } from "@/components/readiness";
import { Bubbles, Flame, GAME_GRADIENT, PointsChip, PointsRing, daysWord, pointsWord } from "@/components/game";
import { PART_MAX } from "@/lib/game/points";
import { levelFor } from "@/lib/game/levels";
import { GameBootstrap } from "./game/game-client";
import { AutoRefresh, CheckinForm, RecommendButton, SyncButton, TaskList } from "./today-client";

export const metadata: Metadata = { title: "Сегодня" };
// Server actions on this page sync the tracker and call Claude.
export const maxDuration = 300;

export default function TodayPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Today />
    </Suspense>
  );
}

const DAY_TYPE: Record<Recommendation["day_type"], string> = {
  hard: "Тяжёлый день",
  moderate: "Умеренный день",
  easy: "Лёгкий день",
  rest: "День отдыха",
};

async function Today() {
  const { supabase, userId, profile, today } = await requireUser();
  const [connRes, runRes, scoreRes, recRes, days, mealsRes, checkinRes, statsRes, pointsRes] = await Promise.all([
    supabase.from("source_connections").select("source, status, last_success_at, last_error, key_expires_on").eq("user_id", userId),
    supabase.from("sync_runs").select("status, trigger, started_at").eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("daily_scores").select("readiness, calibrating, components, load").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("recommendations").select("content, task_state, model, created_at").eq("user_id", userId).eq("date", today).eq("kind", "daily").maybeSingle(),
    loadDays(supabase, userId, addDays(today, -1), today),
    supabase.from("meals").select("kcal, protein_g, status").eq("user_id", userId).eq("local_date", today),
    supabase.from("checkins").select("energy, mood, focus, note").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("player_stats").select("xp, level, streak_current, streak_today").eq("user_id", userId).maybeSingle(),
    supabase.from("daily_points").select("points, goal").eq("user_id", userId).eq("date", today).maybeSingle(),
  ]);

  const conns = connRes.data ?? [];
  const conn = conns.find((c) => c.source === "garmin" && c.status !== "disconnected") ?? null;
  const apple = conns.find((c) => c.source === "apple_health" && c.status !== "disconnected") ?? null;
  const lastData = [conn?.last_success_at, apple?.last_success_at].filter(Boolean).sort().at(-1) ?? null;
  const run = runRes.data;
  const syncing = run?.status === "running" && nowMs() - Date.parse(run.started_at) < 6 * 60_000;
  const score = scoreRes.data;
  const rec = recRes.data;
  const content = rec?.content as Recommendation | undefined;
  const t = days.find((d) => d.date === today);
  const y = days.find((d) => d.date === addDays(today, -1));
  const components = ((score?.components as { list?: ReadinessComponent[] } | null)?.list ?? []) as ReadinessComponent[];
  const meals = (mealsRes.data ?? []).filter((m) => m.status === "ready");
  const eaten = { kcal: meals.reduce((s, m) => s + Number(m.kcal), 0), protein: meals.reduce((s, m) => s + Number(m.protein_g), 0) };
  const aiReady = hasAiKey();
  const connected = Boolean(conn || apple);
  const keyExpiresSoon = conn?.key_expires_on && conn.key_expires_on <= addDays(today, 7);

  return (
    <div className="space-y-4">
      {syncing && <AutoRefresh />}
      <PageHeader
        title="Сегодня"
        subtitle={
          <>
            {formatDayRu(today, { weekday: true })}
            {lastData && <> · обновлено в {formatTimeIn(profile.timezone, lastData)}</>}
          </>
        }
        action={
          <div className="flex items-start gap-2">
            {connected && <SyncButton />}
            <Link href="/settings" aria-label="Настройки" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface text-ink-2 lg:hidden">
              <Settings className="size-5" />
            </Link>
          </div>
        }
      />

      <GameStrip stats={statsRes.data} today={pointsRes.data} />

      {!connected && (
        <Notice tone="info">
          Подключите часы, чтобы появились данные: <Link href="/settings#apple" className="font-medium text-accent-ink underline">Apple Watch</Link> или{" "}
          <Link href="/settings#garmin" className="font-medium text-accent-ink underline">Garmin</Link> в настройках.
        </Notice>
      )}
      {conn?.status === "expired" && (
        <Notice tone="error">
          Ключ Garmin больше не действует. Создайте новый и вставьте его в <Link href="/settings#garmin" className="font-medium underline">настройках</Link>.
        </Notice>
      )}
      {conn?.status === "error" && conn.last_error && <Notice tone="warn">Последняя синхронизация с ошибкой: {conn.last_error}</Notice>}
      {keyExpiresSoon && conn?.status === "active" && (
        <Notice tone="warn">Ключ Garmin истекает {formatDayRu(conn.key_expires_on!)}. Заранее создайте новый и вставьте в настройках.</Notice>
      )}
      {apple && !apple.last_success_at && (
        <Notice tone="info">
          Ссылка для Apple Watch готова, но данных ещё не было. Закончите настройку Health Auto Export по шагам в{" "}
          <Link href="/settings#apple" className="font-medium text-accent-ink underline">
            настройках
          </Link>
          .
        </Notice>
      )}
      {syncing && <Notice tone="info">Загружаю данные с часов… Страница обновится сама.</Notice>}

      {/* Readiness */}
      <Card>
        <div className="flex items-center gap-5">
          <ReadinessRing score={score?.readiness ?? null} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="text-sm text-ink-2">Готовность</div>
            <ReadinessBadge score={score?.readiness ?? null} />
            {content && <p className="text-sm text-ink-2">{DAY_TYPE[content.day_type]}</p>}
            {score?.calibrating && (
              <p className="text-xs text-ink-2">Калибровка: личная норма считается по 28 дням, точность растёт с каждым днём.</p>
            )}
            {!score && connected && (
              <p className="text-sm text-ink-2">
                {conn
                  ? "Сегодняшних данных пока нет: синхронизируйте часы с Garmin Connect и нажмите «Обновить»."
                  : "Сегодняшних данных пока нет: откройте Health Auto Export на iPhone и нажмите «Run Now» в обеих автоматизациях."}
              </p>
            )}
          </div>
        </div>
        {components.length > 0 && (
          <details className="group mt-3">
            <summary className="cursor-pointer list-none text-sm font-medium text-accent-ink">
              <span className="group-open:hidden">Из чего складывается</span>
              <span className="hidden group-open:inline">Скрыть</span>
            </summary>
            <div className="mt-2">
              <ReadinessComponents components={components} />
            </div>
          </details>
        )}
      </Card>

      {/* Recommendation */}
      {content ? (
        <Card
          title={content.headline}
          action={aiReady ? <RecommendButton label="Пересоставить" variant="ghost" /> : undefined}
        >
          <p className="text-[15px] leading-relaxed">{content.summary}</p>

          {content.warnings.length > 0 && (
            <div className="mt-3 space-y-2">
              {content.warnings.map((w, i) => (
                <Notice key={i} tone="warn">
                  {w}
                </Notice>
              ))}
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Section icon={<Dumbbell className="size-4" />} title="Тренировка">
              <p className="font-medium">{content.training.title}</p>
              <p className="text-sm text-ink-2">
                {content.training.duration_min > 0 && <>{content.training.duration_min} мин · </>}
                {content.training.intensity}
                {content.training.hr_low && content.training.hr_high && (
                  <>
                    {" "}
                    · пульс {content.training.hr_low}–{content.training.hr_high}
                  </>
                )}
              </p>
              <p className="mt-1 text-sm">{content.training.details}</p>
            </Section>
            <Section icon={<Salad className="size-4" />} title="Питание">
              <p className="font-medium">
                {fmt(content.nutrition.kcal_target)} ккал · белок {content.nutrition.protein_g} г
              </p>
              <p className="text-sm text-ink-2">
                Съедено: {fmt(eaten.kcal)} ккал, белок {fmt(eaten.protein)} г ·{" "}
                <Link href="/food" className="text-accent-ink underline">
                  дневник
                </Link>
              </p>
              <p className="mt-1 text-sm">{content.nutrition.advice}</p>
            </Section>
            <Section icon={<BedDouble className="size-4" />} title={`Сон: отбой в ${content.sleep.bedtime}`}>
              <p className="text-sm">{content.sleep.advice}</p>
            </Section>
            <Section icon={<Brain className="size-4" />} title={`Фокус: ${content.focus.best_window}`}>
              <p className="text-sm">{content.focus.advice}</p>
            </Section>
          </div>

          <div className="mb-1 mt-4 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Задачи на сегодня</h3>
            <PointsChip value={PART_MAX.tasks} prefix="до" done={content.tasks.length > 0 && content.tasks.every((task) => (rec?.task_state as Record<string, boolean> | null)?.[task.id])} />
          </div>
          <TaskList date={today} tasks={content.tasks} state={(rec?.task_state as Record<string, boolean>) ?? {}} />
          <p className="mt-3 text-xs text-ink-3">
            {rec?.model && isAiModel(rec.model) ? AI_MODELS[rec.model].label : rec?.model} · {formatTimeIn(profile.timezone, rec!.created_at)} · не медицинская консультация
          </p>
        </Card>
      ) : (
        <Card title="Совет на сегодня">
          {!aiReady ? (
            <Notice tone="warn">Claude пока не подключён: нужен ANTHROPIC_API_KEY в настройках Vercel.</Notice>
          ) : !connected || !t ? (
            <p className="text-sm text-ink-2">Совет появится, когда придут данные с часов. Обычно он готов к 7:00 по вашему времени.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-ink-2">
                {t.sleep ? "Данные за ночь есть, можно составить план на день." : "Сна за эту ночь ещё нет: синхронизируйте часы, или составьте план по тому, что есть."}
              </p>
              <RecommendButton label="Составить совет на сегодня" />
            </div>
          )}
        </Card>
      )}

      {/* Last night and today in numbers */}
      {t && (
        <Card title="Ночь и утро">
          {t.sleep && <SleepSummary sleep={t.sleep} />}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="HRV за ночь" value={t.hrv_ms != null ? Math.round(t.hrv_ms) : "—"} unit={t.hrv_ms != null ? "мс" : undefined} hint={hrvStatus(t.hrv_status)} />
            <Stat label="Пульс покоя" value={t.resting_hr ?? y?.resting_hr ?? "—"} unit="уд/мин" />
            <Stat label="Body Battery утром" value={t.body_battery_wake ?? "—"} />
            <Stat label="Шаги сегодня" value={fmt(t.steps)} hint={t.step_goal ? `цель ${fmt(t.step_goal)}` : undefined} />
            <Stat label="Стресс вчера" value={y?.stress_avg ?? "—"} hint={stressLabel(y?.stress_avg)} />
            <Stat label="Активные ккал вчера" value={fmt(y?.active_kcal)} />
          </div>
        </Card>
      )}

      <Card title="Самочувствие" action={<PointsChip value={PART_MAX.checkin} done={!!checkinRes.data} />}>
        <CheckinForm initial={checkinRes.data} />
        <p className="mt-2 text-xs text-ink-2">Claude учитывает это в совете, если отметить до его составления.</p>
      </Card>
    </div>
  );
}

function GameStrip({ stats, today }: { stats: { xp: number; level: number; streak_current: number; streak_today: boolean } | null; today: { points: number; goal: number } | null }) {
  if (!stats) {
    return (
      <Card>
        <GameBootstrap compact />
      </Card>
    );
  }
  const points = today?.points ?? 0;
  const goal = today?.goal ?? 100;
  const done = points >= goal;
  const lvl = levelFor(stats.xp);
  return (
    <Link href="/game" className="block rounded-3xl transition active:scale-[0.99]" aria-label="Игра: очки, серия и уровень">
      <section className="relative overflow-hidden rounded-3xl p-4 text-white shadow-lg shadow-accent/20" style={{ background: GAME_GRADIENT }}>
        <Bubbles />
        <div className="relative flex items-center gap-4">
          <PointsRing points={points} goal={goal} size={76} light>
            <span className="tabular text-xl font-bold leading-none">{points}</span>
            <span className="mt-0.5 text-[10px] text-white/75">из {goal}</span>
          </PointsRing>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-sm">
                <Flame days={stats.streak_current} active={stats.streak_current > 0} />
                <span className="text-white/85">{daysWord(stats.streak_current)}</span>
              </span>
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-sm font-semibold">
                ⭐ ур. {lvl.level} · {lvl.title}
              </span>
            </div>
            <p className="mt-1.5 truncate text-sm font-medium">{done ? "Норма дня выполнена 🎉" : `Ещё ${goal - points} ${pointsWord(goal - points)} до нормы дня`}</p>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/20" aria-hidden>
              <div className="animate-grow-x h-full rounded-full bg-white" style={{ width: `${Math.max(3, lvl.progress * 100)}%` }} />
            </div>
          </div>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-white/80" />
        </div>
      </section>
    </Link>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-2 p-3">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-2">
        {icon}
        {title}
      </div>
      {children}
    </div>
  );
}

const STAGES = [
  { key: "deep_min", label: "Глубокий", color: "#257de0", dark: "#338ced" },
  { key: "rem_min", label: "REM", color: "#f47230", dark: "#e76624" },
  { key: "light_min", label: "Лёгкий", color: "#00b894", dark: "#00a888" },
  { key: "awake_min", label: "Пробуждения", color: "#f2a600", dark: "#d28e05" },
] as const;

function SleepSummary({ sleep }: { sleep: SleepRecord }) {
  const parts = STAGES.map((s) => ({ ...s, value: sleep[s.key] ?? 0 })).filter((p) => p.value > 0);
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-2xl font-semibold">{formatMinutes(sleep.total_min)}</span>
        {sleep.score != null && <span className="text-sm text-ink-2">оценка сна {sleep.score}</span>}
        {sleep.bedtime_local && sleep.wake_local && (
          <span className="text-sm text-ink-2">
            {sleep.bedtime_local}–{sleep.wake_local}
          </span>
        )}
        {sleep.need_min != null && <span className="text-sm text-ink-2">нужно {formatMinutes(sleep.need_min)}</span>}
      </div>
      {total > 0 && (
        <>
          <div className="sleep-bar mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.label} ${formatMinutes(p.value)}`).join(", ")}>
            {parts.map((p) => (
              <div key={p.key} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.value / total) * 100}%`, background: `light-dark(${p.color}, ${p.dark})` }} />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
            {parts.map((p) => (
              <li key={p.key} className="flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full" style={{ background: `light-dark(${p.color}, ${p.dark})` }} />
                {p.label} {formatMinutes(p.value)}
              </li>
            ))}
          </ul>
        </>
      )}
      {(sleep.lowest_spo2 ?? 100) < 90 && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-2">
          <TriangleAlert aria-hidden className="size-3.5 text-serious" /> Минимальный SpO2 за ночь {sleep.lowest_spo2}%.
        </p>
      )}
    </div>
  );
}

function hrvStatus(s: string | null): string | undefined {
  if (!s) return undefined;
  const map: Record<string, string> = { BALANCED: "в норме", UNBALANCED: "не в балансе", LOW: "низкий", POOR: "низкий", NONE: undefined as unknown as string };
  return map[s.toUpperCase()] ?? undefined;
}

function stressLabel(v: number | null | undefined): string | undefined {
  if (v == null) return undefined;
  if (v <= 25) return "низкий";
  if (v <= 50) return "средний";
  if (v <= 75) return "высокий";
  return "очень высокий";
}
