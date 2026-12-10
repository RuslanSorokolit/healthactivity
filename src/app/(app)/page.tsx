import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BedDouble, Brain, ChevronRight, Dumbbell, RefreshCw, Salad, Settings, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadDays, type SleepRecord } from "@/lib/data/days";
import { hasAiKey } from "@/lib/ai/client";
import { AI_MODELS, isAiModel } from "@/lib/ai/models";
import type { Recommendation } from "@/lib/ai/recommendation";
import type { ReadinessComponent } from "@/lib/metrics/readiness";
import { addDays, formatDayRu, formatMinutes, formatTimeIn, nowMs } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, Notice, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { SHORTCUT_RUN_URL } from "@/lib/sources/apple/shortcut";
import { ReadinessBadge, ReadinessComponents, ReadinessRing } from "@/components/readiness";
import { Avatar, Flame, PointsChip, PointsRing, daysWord, pointsWord } from "@/components/game";
import { PART_MAX } from "@/lib/game/points";
import { levelFor } from "@/lib/game/levels";
import { GameBootstrap } from "./game/game-client";
import { AutoRefresh, CheckinForm, RecommendButton, SyncButton, TaskList } from "./today-client";
import { AdviceFeedback } from "@/components/feedback";
import type { FeedbackSection } from "@/lib/learning/stats";
import type { Targets } from "@/lib/learning/targets";
import { KIND_LABELS, type SessionKind } from "@/lib/plan/types";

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
  const [connRes, runRes, scoreRes, recRes, days, mealsRes, checkinRes, statsRes, pointsRes, sessionRes, planRes, fbRes, learnRes, focusRes, pushRes] = await Promise.all([
    supabase.from("source_connections").select("source, status, last_success_at, last_error, key_expires_on").eq("user_id", userId),
    supabase.from("sync_runs").select("status, trigger, started_at").eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("daily_scores").select("readiness, calibrating, components, load").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("recommendations").select("content, task_state, model, created_at").eq("user_id", userId).eq("date", today).eq("kind", "daily").maybeSingle(),
    loadDays(supabase, userId, addDays(today, -1), today),
    supabase.from("meals").select("kcal, protein_g, status").eq("user_id", userId).eq("local_date", today),
    supabase.from("checkins").select("energy, mood, focus, note").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("player_stats").select("xp, level, streak_current, streak_today").eq("user_id", userId).maybeSingle(),
    supabase.from("daily_points").select("points, goal").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("plan_sessions").select("title, kind, duration_min, intensity, mark, plans!inner(status)").eq("user_id", userId).eq("date", today).eq("plans.status", "active").maybeSingle(),
    supabase.from("plans").select("id, status").eq("user_id", userId).in("status", ["active", "generating"]).limit(1),
    supabase.from("advice_feedback").select("section, vote, reason").eq("user_id", userId).eq("date", today),
    supabase.from("learning").select("targets").eq("user_id", userId).maybeSingle(),
    supabase.from("focus_sessions").select("id").eq("user_id", userId).eq("status", "running").maybeSingle(),
    supabase.from("sync_runs").select("stats").eq("user_id", userId).eq("source", "apple_health").eq("trigger", "push").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  const conns = connRes.data ?? [];
  const conn = conns.find((c) => c.source === "garmin" && c.status !== "disconnected") ?? null;
  const apple = conns.find((c) => c.source === "apple_health" && c.status !== "disconnected") ?? null;
  const android = conns.find((c) => c.source === "health_connect" && c.status !== "disconnected") ?? null;
  const lastData = [conn?.last_success_at, apple?.last_success_at, android?.last_success_at].filter(Boolean).sort().at(-1) ?? null;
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
  const connected = Boolean(conn || apple || android);
  // Apple Watch through the free shortcut: "Обновить" runs it on the iPhone, which sends fresh data.
  const viaShortcut = Boolean(apple && !conn && !android && (pushRes.data?.stats as { format?: string } | null)?.format === "shortcut");
  const keyExpiresSoon = conn?.key_expires_on && conn.key_expires_on <= addDays(today, 7);
  const planSession = sessionRes.data as { title: string; kind: SessionKind; duration_min: number; intensity: string; mark: string | null } | null;
  const hasPlan = (planRes.data ?? []).length > 0;
  const fb = new Map((fbRes.data ?? []).map((f) => [f.section, { vote: f.vote, reason: f.reason }]));
  const stepGoal = (learnRes.data?.targets as Targets | undefined)?.steps?.value ?? t?.step_goal ?? null;
  const feedback = (section: FeedbackSection) => <AdviceFeedback date={today} section={section} initial={fb.get(section) ?? null} className="mt-2" />;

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
            {viaShortcut ? (
              <a href={SHORTCUT_RUN_URL} className={`${buttonClass("secondary")} min-h-10 px-3 text-sm`}>
                <RefreshCw aria-hidden className="size-4" />
                Обновить
              </a>
            ) : (
              connected && <SyncButton />
            )}
            <Link href="/settings" aria-label="Настройки" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface text-ink-2 lg:hidden">
              <Settings className="size-5" />
            </Link>
          </div>
        }
      />

      {!connected && (
        <Notice tone="info">
          Подключите часы, чтобы появились данные: <Link href="/settings#apple" className="font-medium text-accent-ink underline">Apple Watch</Link>,{" "}
          <Link href="/settings#garmin" className="font-medium text-accent-ink underline">Garmin</Link> или{" "}
          <Link href="/settings#android" className="font-medium text-accent-ink underline">часы на Android</Link> в настройках.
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
          Ссылка для Apple Watch готова, но данных ещё не было. Закончите настройку по шагам в{" "}
          <Link href="/settings#apple" className="font-medium text-accent-ink underline">
            настройках
          </Link>
          .
        </Notice>
      )}
      {android && !android.last_success_at && (
        <Notice tone="info">
          Ссылка для Android-часов готова, но данных ещё не было. Закончите настройку HC Webhook по шагам в{" "}
          <Link href="/settings#android" className="font-medium text-accent-ink underline">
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
            <Section icon={<Dumbbell className="size-4" />} title="Тренировка" footer={feedback("training")}>
              {planSession && planSession.kind !== "rest" && (
                <p className={`mb-1 text-xs font-medium ${content.plan_note ? "text-ink-2" : "text-accent-ink"}`}>
                  {content.plan_note ? `↻ Изменено: по плану было «${planSession.title}»` : `${KIND_LABELS[planSession.kind].emoji} По вашему плану`}
                </p>
              )}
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
              <p className="mt-1 whitespace-pre-line text-sm">{content.training.details}</p>
              {content.plan_note && <p className="mt-1.5 text-sm text-ink-2">Почему: {content.plan_note}</p>}
            </Section>
            <Section icon={<Salad className="size-4" />} title="Питание" footer={feedback("nutrition")}>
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
            <Section icon={<BedDouble className="size-4" />} title={`Сон: отбой в ${content.sleep.bedtime}`} footer={feedback("sleep")}>
              <p className="text-sm">{content.sleep.advice}</p>
            </Section>
            <Section icon={<Brain className="size-4" />} title={`Фокус: ${content.focus.best_window}`} footer={feedback("focus")}>
              <p className="text-sm">{content.focus.advice}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link href="/focus#timer" className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium">
                  {focusRes.data ? "⏱ Идёт фокус" : "⏱ Таймер фокуса"}
                </Link>
                <Link href="/focus?test=1" className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium">
                  ⚡ Тест реакции
                </Link>
                <Link href="/focus" className="rounded-full px-2 py-1.5 text-sm text-accent-ink">
                  Голова сегодня →
                </Link>
              </div>
            </Section>
          </div>

          <div className="mb-1 mt-4 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Задачи на сегодня</h3>
            <PointsChip value={PART_MAX.tasks} prefix="до" done={content.tasks.length > 0 && content.tasks.every((task) => (rec?.task_state as Record<string, boolean> | null)?.[task.id])} />
          </div>
          <TaskList date={today} tasks={content.tasks} state={(rec?.task_state as Record<string, boolean>) ?? {}} />
          <div className="mt-3 flex flex-wrap items-start justify-between gap-2 border-t border-line pt-2">
            <p className="pt-2 text-xs text-ink-3">
              {rec?.model && isAiModel(rec.model) ? AI_MODELS[rec.model].label : rec?.model} · {formatTimeIn(profile.timezone, rec!.created_at)} · не медицинская консультация
            </p>
            <AdviceFeedback date={today} section="overall" initial={fb.get("overall") ?? null} label="Совет полезен?" />
          </div>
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

      {!hasPlan && connected && (
        <Link href="/plan" className="block rounded-2xl transition active:scale-[0.99]">
          <section className="flex items-center gap-3 rounded-2xl border border-accent/30 bg-accent-wash p-3.5 sm:p-4">
            <span aria-hidden className="text-2xl">
              🎯
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">Составить план под вашу цель</p>
              <p className="text-sm text-ink-2">Тренировки на 4 недели, калории и меню. Подстраивается каждую неделю.</p>
            </div>
            <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
          </section>
        </Link>
      )}

      {/* Last night and today in numbers */}
      {t && (
        <Card title="Ночь и утро">
          {t.sleep && <SleepSummary sleep={t.sleep} />}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="HRV за ночь" value={t.hrv_ms != null ? Math.round(t.hrv_ms) : "—"} unit={t.hrv_ms != null ? "мс" : undefined} hint={hrvStatus(t.hrv_status)} />
            <Stat label="Пульс покоя" value={t.resting_hr ?? y?.resting_hr ?? "—"} unit="уд/мин" />
            <Stat label="Body Battery утром" value={t.body_battery_wake ?? "—"} />
            <Stat label="Шаги сегодня" value={fmt(t.steps)} hint={stepGoal ? `цель ${fmt(stepGoal)}` : undefined} />
            <Stat label="Стресс вчера" value={y?.stress_avg ?? "—"} hint={stressLabel(y?.stress_avg)} />
            <Stat label="Активные ккал вчера" value={fmt(y?.active_kcal)} />
          </div>
        </Card>
      )}

      <Card title="Самочувствие" action={<PointsChip value={PART_MAX.checkin} done={!!checkinRes.data} />}>
        <CheckinForm initial={checkinRes.data} />
        <p className="mt-2 text-xs text-ink-2">Claude учитывает это в совете, если отметить до его составления.</p>
      </Card>

      <ProgressStrip stats={statsRes.data} today={pointsRes.data} me={{ id: userId, name: profile.display_name, avatar: profile.avatar ?? null }} />
    </div>
  );
}

/** A calm summary of the day's progress (points, streak, level) at the bottom of Today. */
function ProgressStrip({
  stats,
  today,
  me,
}: {
  stats: { xp: number; level: number; streak_current: number; streak_today: boolean } | null;
  today: { points: number; goal: number } | null;
  me: { id: string; name: string; avatar: string | null };
}) {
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
    <Link href="/game" className="block rounded-2xl transition active:scale-[0.99]" aria-label="Прогресс: очки, серия и уровень">
      <section className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
        <PointsRing points={points} goal={goal} size={56}>
          <span className="tabular text-base font-semibold leading-none">{points}</span>
        </PointsRing>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{done ? "Норма дня выполнена" : `Ещё ${goal - points} ${pointsWord(goal - points)} до нормы дня`}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
            <Flame days={stats.streak_current} active={stats.streak_current > 0} className="font-normal" />
            <span>{daysWord(stats.streak_current)} подряд</span>
            <span aria-hidden>·</span>
            <span>уровень {lvl.level}</span>
          </p>
        </div>
        <Avatar id={me.id} name={me.name} avatar={me.avatar} size={40} level={lvl.level} badge={false} />
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
      </section>
    </Link>
  );
}

function Section({ icon, title, children, footer }: { icon: React.ReactNode; title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex flex-col rounded-xl bg-surface-2 p-3">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-2">
        {icon}
        {title}
      </div>
      <div className="flex-1">{children}</div>
      {footer}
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
