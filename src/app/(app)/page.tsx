import type { Metadata } from "next";
import clsx from "clsx";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Wine, Activity, BatteryMedium, BedDouble, Brain, ChevronRight, Dumbbell, Footprints, Heart, Moon, RefreshCw, Salad, Settings, Sparkles, Target, Timer, TriangleAlert, Zap } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadDays, type SleepRecord } from "@/lib/data/days";
import { hasAiKey } from "@/lib/ai/client";
import { AI_MODELS, isAiModel } from "@/lib/ai/models";
import type { Recommendation } from "@/lib/ai/recommendation";
import type { ReadinessComponent } from "@/lib/metrics/readiness";
import { addDays, formatDayRu, formatMinutes, formatTimeIn, localHour, nowMs, plural, weekStart, weekdayIndex } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { BalancedColumns, Card, IconChip, Notice, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Spinner } from "@/components/submit-button";
import { SHORTCUT_RUN_URL } from "@/lib/sources/apple/shortcut";
import { pendingActions } from "@/lib/challenges/server";
import { portions, portionsWord, recoveryTips } from "@/lib/alcohol/rules";
import { ReadinessHero, type Vital } from "@/components/readiness";
import { Avatar, Flame, PointsChip, PointsRing, daysWord, pointsWord } from "@/components/game";
import { PART_MAX } from "@/lib/game/points";
import { levelFor } from "@/lib/game/levels";
import { GameBootstrap } from "./game/game-client";
import { AutoRefresh, RecommendButton, SyncButton, TaskList } from "./today-client";
import { DayCheckin } from "./focus/work-client";
import { EVENING_HOUR, eveningBlock, isCheckedIn, type CheckinRow } from "@/lib/work/rules";
import { balanceColumns, type ColumnCard } from "@/lib/layout/balance";
import { ADVICE_EMPTY, WAIST_CARD, PLAN_LINK, PROGRESS_STRIP, SEX_CARD, WEEKLY_LINK, adviceHeight, bodyAgeHeight, checkinHeight, cycleHeight, foodHeight, goalsHeight, hangoverHeight, nightHeight, tasksHeight } from "@/lib/layout/today-heights";
import { customNow, loadGoals, type GoalRow } from "@/lib/goals/server";
import { KIND_EMOJI, VERDICT, perText, valueText } from "@/lib/goals/texts";
import { MealCapture } from "./food/food-client";
import { WaterQuick } from "./food/water-client";
import { loadWaterView } from "@/lib/water/server";
import { paceHint } from "@/lib/water/rules";
import { effectiveStatus } from "@/lib/food/rules";
import { AdviceFeedback } from "@/components/feedback";
import type { FeedbackSection } from "@/lib/learning/stats";
import type { Targets } from "@/lib/learning/targets";
import { KIND_LABELS, type SessionKind } from "@/lib/plan/types";
import { loadCycle } from "@/lib/cycle/server";
import { PHASES } from "@/lib/cycle/rules";
import { PeriodButtons, SexButtons, SymptomChips } from "./cycle/cycle-client";
import { readBodyAgeCache, type BodyAgeCache } from "@/lib/body-age/cache";
import { LEVER_EMOJI, YEARS, deltaText, leverTitle, shownAge, yearsWord } from "@/lib/body-age/texts";
import { ageTone } from "@/components/body-age";
import { DismissAboutButton } from "./settings/about/about-form";
import { aboutGaps, gapsText } from "@/lib/profile/about";
import { garminProblemText } from "@/lib/sources/garmin/problems";
import { BB_LAG_MS } from "@/lib/sources/garmin/freshness";
import { loadWaist, waistDue } from "@/lib/body/waist";
import { WaistForm } from "./body/body-client";

export const metadata: Metadata = { title: "Сегодня" };
// Server actions on this page sync the tracker and call Claude.
export const maxDuration = 300;

export default function TodayPage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Today searchParams={searchParams} />
    </Suspense>
  );
}

const DAY_TYPE: Record<Recommendation["day_type"], string> = {
  hard: "Тяжёлый день",
  moderate: "Умеренный день",
  easy: "Лёгкий день",
  rest: "День отдыха",
};

async function Today({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { supabase, userId, profile, today } = await requireUser();
  const aboutSaved = (await searchParams).about === "saved";
  const [connRes, runRes, scoreRes, recRes, days, mealsRes, checkinRes, statsRes, pointsRes, sessionRes, planRes, fbRes, learnRes, focusRes, pushRes, waiting, drinksRes] = await Promise.all([
    supabase.from("source_connections").select("source, status, last_success_at, last_error, key_expires_on").eq("user_id", userId),
    supabase.from("sync_runs").select("status, trigger, started_at").eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("daily_scores").select("readiness, calibrating, components, load").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("recommendations").select("content, task_state, model, created_at").eq("user_id", userId).eq("date", today).eq("kind", "daily").maybeSingle(),
    loadDays(supabase, userId, addDays(today, -1), today),
    supabase.from("meals").select("id, title, kcal, protein_g, status, updated_at, eaten_at").eq("user_id", userId).eq("local_date", today).order("eaten_at"),
    supabase
      .from("checkins")
      .select("date, energy, mood, focus, drive, productivity, note, goal, goal_status, updated_at")
      .eq("user_id", userId)
      .in("date", [addDays(today, -1), today, addDays(today, 1)]),
    supabase.from("player_stats").select("xp, level, streak_current, streak_today").eq("user_id", userId).maybeSingle(),
    supabase.from("daily_points").select("points, goal").eq("user_id", userId).eq("date", today).maybeSingle(),
    supabase.from("plan_sessions").select("title, kind, duration_min, intensity, mark, plans!inner(status)").eq("user_id", userId).eq("date", today).eq("plans.status", "active").maybeSingle(),
    supabase.from("plans").select("id, status").eq("user_id", userId).in("status", ["active", "generating"]).limit(1),
    supabase.from("advice_feedback").select("section, vote, reason").eq("user_id", userId).eq("date", today),
    supabase.from("learning").select("targets, stats").eq("user_id", userId).maybeSingle(),
    supabase.from("focus_sessions").select("id").eq("user_id", userId).eq("status", "running").maybeSingle(),
    supabase.from("sync_runs").select("stats").eq("user_id", userId).eq("source", "apple_health").eq("trigger", "push").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    pendingActions(supabase, userId).catch(() => ({ invites: 0, reviews: 0 })),
    supabase.from("alcohol_drinks").select("std_drinks, kcal, created_at").eq("user_id", userId).eq("date", addDays(today, -1)),
  ]);
  const [cycle, weeklyRes, water, anyWeightRes, weekGoalRes, goals, waistPoints] = await Promise.all([
    loadCycle(supabase, userId, today, { sex: profile.sex ?? null }).catch(() => null),
    weekdayIndex(today) <= 2
      ? supabase.from("recommendations").select("content").eq("user_id", userId).eq("kind", "weekly").eq("date", weekStart(today)).maybeSingle()
      : Promise.resolve({ data: null }),
    loadWaterView(supabase, userId, profile, today).catch(() => null),
    // Only needed while the questionnaire hasn't been answered.
    profile.onboarded_at
      ? Promise.resolve({ data: [{ id: "" }] })
      : supabase.from("body_measurements").select("id").eq("user_id", userId).not("weight_kg", "is", null).limit(1),
    supabase.from("week_goals").select("text, status").eq("user_id", userId).eq("week_of", weekStart(today)).maybeSingle(),
    loadGoals(supabase, userId).catch(() => [] as GoalRow[]),
    loadWaist(supabase, userId, addDays(today, -40), today).catch(() => []),
  ]);
  // Weekly waist reminder: only for people who measure it, a week after the last time (gives up after 4 weeks).
  const waistReminder = waistDue(waistPoints, today);
  const checkins = (checkinRes.data ?? []) as CheckinRow[];
  const checkinToday = checkins.find((c) => c.date === today) ?? null;
  const weekly = (weeklyRes.data?.content ?? null) as { headline?: string; summary?: string } | null;
  // Cycle: on by default for women's accounts (turned off only in «Цикл»).
  const cycleCard = cycle?.settings.enabled ? cycle : null;
  // The questionnaire («Анкета»): asked once, until answered or dismissed, while gaps remain.
  const aboutGapsList = profile.onboarded_at ? [] : aboutGaps(profile, { hasWeight: (anyWeightRes.data ?? []).length > 0 });
  const askAbout = aboutGapsList.length > 0;
  // Sex drives heart-rate zones, calories and the cycle: if the questionnaire left it empty, ask in one tap.
  const askSex = !profile.sex && !askAbout;
  const cycleToday = cycleCard?.days.find((d) => d.date === today) ?? null;
  // The morning after: practical recovery tips (private; shown from 06:00).
  const lastNight = (drinksRes.data ?? []).reduce(
    (acc, d) => ({ std: acc.std + Number(d.std_drinks), kcal: acc.kcal + Number(d.kcal), at: d.created_at > acc.at ? d.created_at : acc.at }),
    { std: 0, kcal: 0, at: "" },
  );
  const hangoverTips = localHour(profile.timezone) >= 6 ? recoveryTips(lastNight.std) : [];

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
  const missing = ((score?.components as { missing?: string[] } | null)?.missing ?? []) as string[];
  const nowTs = nowMs();
  const hour = localHour(profile.timezone);
  const mealsToday = (mealsRes.data ?? []).map((m) => ({ ...m, status: effectiveStatus(m.status, m.updated_at, nowTs) }));
  const meals = mealsToday.filter((m) => m.status === "ready");
  const eaten = { kcal: meals.reduce((s, m) => s + Number(m.kcal), 0) + (water?.day.kcal ?? 0), protein: meals.reduce((s, m) => s + Number(m.protein_g), 0) };
  const aiReady = hasAiKey();
  const connected = Boolean(conn || apple || android);
  // Apple Watch through the free shortcut: "Обновить" runs it on the iPhone, which sends fresh data.
  const viaShortcut = Boolean(apple && !conn && !android && (pushRes.data?.stats as { format?: string } | null)?.format === "shortcut");
  const keyExpiresSoon = conn?.key_expires_on && conn.key_expires_on <= addDays(today, 7);
  const planSession = sessionRes.data as { title: string; kind: SessionKind; duration_min: number; intensity: string; mark: string | null } | null;
  const hasPlan = (planRes.data ?? []).length > 0;
  const fb = new Map((fbRes.data ?? []).map((f) => [f.section, { vote: f.vote, reason: f.reason }]));
  const stepGoal = (learnRes.data?.targets as Targets | undefined)?.steps?.value ?? t?.step_goal ?? null;
  const bodyAge = readBodyAgeCache(learnRes.data?.stats);
  const feedback = (section: FeedbackSection) => <AdviceFeedback date={today} section={section} initial={fb.get(section) ?? null} className="mt-2" />;

  const comp = (key: string) => components.find((c) => c.key === key);
  const trendOf = (key: string): Pick<Vital, "trend" | "trendTone"> => {
    const c = comp(key);
    if (!c) return {};
    // A value left out of the score (Apple's resting pulse before the day is over) gets no colour.
    if (c.weight === 0 && c.key !== "load") return { trend: c.note.split(":")[0], trendTone: null };
    return { trend: c.note.split(":")[0], trendTone: c.score >= 70 ? "good" : c.score >= 50 ? "ok" : "low" };
  };
  // The night hasn't arrived though the watch usually sends one: the score is preliminary.
  const waitSleep = score?.readiness != null && missing.includes("sleep") && !t?.sleep;
  const sleepMorning = hour < 14;
  const preliminary = waitSleep ? (sleepMorning ? "Ждём сон с часов" : "Оценка без сна") : null;
  const sleepWaitNote = !waitSleep
    ? undefined
    : !sleepMorning
      ? "Сна за прошлую ночь нет: часы были сняты или сон ещё не отправлен. Готовность посчитана только по пульсу, поэтому она неточная."
      : viaShortcut
        ? "Сон за эту ночь ещё не пришёл, поэтому готовность пока посчитана только по пульсу. Часы передают сон на iPhone не сразу после пробуждения: через 15–30 минут нажмите «Обновить»."
        : conn
          ? "Сон за эту ночь ещё не пришёл, поэтому готовность пока посчитана только по пульсу. Синхронизируйте часы в Garmin Connect и нажмите кнопку обновления вверху."
          : "Сон за эту ночь ещё не пришёл, поэтому готовность пока посчитана только по пульсу. Синхронизируйте часы с телефоном: данные придут сами.";
  // Garmin knows only what the watch has uploaded through the phone app; show up to when.
  const watchUntil = conn && t?.data_until ? t.data_until : null;
  // Garmin works Body Battery out a few minutes after the upload: until then its value is older
  // than the rest of the numbers, and the tile says from when.
  const bbUploadAt = t?.upload_at ?? t?.data_until ?? null;
  const bbLagNote =
    conn && t?.body_battery_now_at && bbUploadAt && Date.parse(bbUploadAt) - Date.parse(t.body_battery_now_at) > BB_LAG_MS
      ? `значение на ${formatTimeIn(profile.timezone, t.body_battery_now_at)}`
      : null;
  const sleepMin = t?.sleep?.total_min ?? null;
  const vitals: Vital[] = t
    ? [
        {
          key: "sleep",
          label: "Сон",
          value: sleepMin != null ? `${Math.floor(sleepMin / 60)}:${String(Math.round(sleepMin % 60)).padStart(2, "0")}` : "—",
          unit: sleepMin != null ? "ч" : undefined,
          color: "var(--m-sleep)",
          icon: Moon,
          ...(comp("sleep") ? trendOf("sleep") : { trend: t.sleep?.score != null ? `оценка ${t.sleep.score}` : waitSleep ? (sleepMorning ? "ещё не пришёл" : "нет за ночь") : null }),
        },
        { key: "hrv", label: "HRV", value: t.hrv_ms != null ? Math.round(t.hrv_ms) : "—", unit: t.hrv_ms != null ? "мс" : undefined, color: "var(--m-hrv)", icon: Activity, ...(comp("hrv") ? trendOf("hrv") : { trend: hrvStatus(t.hrv_status) }) },
        { key: "rhr", label: "Пульс покоя", value: t.resting_hr ?? y?.resting_hr ?? "—", unit: "уд/мин", color: "var(--m-heart)", icon: Heart, ...trendOf("rhr") },
        t.body_battery_wake != null
          ? {
              // The big number is what the watch showed at its last upload; the morning value drives readiness.
              key: "bb",
              label: "Body Battery",
              value: t.body_battery_now ?? t.body_battery_wake,
              color: "var(--m-battery)",
              icon: BatteryMedium,
              ...trendOf("body_battery"),
              trend: `утром ${t.body_battery_wake}`,
              note: bbLagNote,
            }
          : { key: "steps", label: "Шаги", value: fmt(t.steps), color: "var(--m-steps)", icon: Footprints, trend: stepGoal ? `цель ${fmt(stepGoal)}` : null },
      ]
    : [];
  const heroNote = score?.calibrating
    ? "Калибровка: личная норма считается по 28 дням, точность растёт с каждым днём."
    : sleepWaitNote
      ? sleepWaitNote
      : !score && connected
      ? conn
        ? "Сегодняшних данных пока нет: синхронизируйте часы с Garmin Connect и нажмите «Обновить»."
        : "Сегодняшних данных пока нет: отправьте данные с iPhone и нажмите «Обновить»."
      : !connected
        ? "Подключите часы в настройках, и здесь появится готовность к нагрузке."
        : undefined;
  const tasksDone = content ? content.tasks.length > 0 && content.tasks.every((task) => (rec?.task_state as Record<string, boolean> | null)?.[task.id]) : false;
  const dateLine = formatDayRu(today, { weekday: true });

  // Cards below the hero, in phone order. On laptops each goes to the column that keeps both columns
  // about level (see lib/layout/balance.ts); the heights are rough estimates for that choice only.
  const weeklyNode = weekly?.headline ? (
    <Link href="/insights" className="block rounded-3xl transition active:scale-[0.99]">
      <section className="flex items-center gap-3.5 rounded-3xl border border-accent/25 bg-accent-wash p-4 sm:p-5">
        <IconChip color="var(--accent)" size="lg">
          <Sparkles />
        </IconChip>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">Итоги недели</p>
          <p className="mt-0.5 text-[15px] font-bold leading-snug">{weekly.headline}</p>
        </div>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
      </section>
    </Link>
  ) : null;
  const hangoverNode = hangoverTips.length > 0 ? (
    <Card
      title="После вчерашнего вечера"
      eyebrow={
        <span className="text-m-train">
          <Wine aria-hidden className="inline size-3.5" /> Восстановление
        </span>
      }
      action={
        <span className="tabular shrink-0 text-sm text-ink-2">
          {portions(lastNight.std)} {portionsWord(lastNight.std)} · {fmt(lastNight.kcal)} ккал
        </span>
      }
    >
      <ul className="space-y-1.5 text-sm">
        {hangoverTips.slice(0, 5).map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden className="text-m-train">•</span>
            <span>{t}</span>
          </li>
        ))}
      </ul>
      {rec?.created_at && lastNight.at > rec.created_at && (
        <p className="mt-2 text-xs text-ink-3">Совет ниже составлен до этой записи. Нажмите в нём «Составить заново», чтобы он учёл вчерашний вечер.</p>
      )}
    </Card>
  ) : null;
  const adviceNode = content ? (
    <section className="card rounded-3xl p-4 sm:p-5 lg:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">
          <Sparkles aria-hidden className="size-4" />
          Совет на сегодня
        </div>
        {aiReady && <RecommendButton label="Составить заново" variant="ghost" />}
      </div>
      <h2 className="mt-1.5 text-[21px] font-bold leading-snug tracking-tight lg:text-2xl">{content.headline}</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{content.summary}</p>

      {content.warnings.length > 0 && (
        <div className="mt-3 space-y-2">
          {content.warnings.map((w, i) => (
            <Notice key={i} tone="warn">
              {w}
            </Notice>
          ))}
        </div>
      )}

      <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:gap-3">
        <Section icon={<Dumbbell />} color="var(--m-train)" label="Тренировка" footer={feedback("training")}>
          {planSession && planSession.kind !== "rest" && (
            <p className={`mb-1 text-xs font-semibold ${content.plan_note ? "text-ink-2" : "text-accent-ink"}`}>
              {content.plan_note ? `↻ Изменено: по плану было «${planSession.title}»` : `${KIND_LABELS[planSession.kind].emoji} По вашему плану`}
            </p>
          )}
          <p className="text-[17px] font-bold leading-snug tracking-tight">{content.training.title}</p>
          <p className="mt-0.5 text-sm text-ink-2">
            {content.training.duration_min > 0 && <>{content.training.duration_min} мин · </>}
            {content.training.intensity}
            {content.training.hr_low && content.training.hr_high && (
              <>
                {" "}
                · пульс {content.training.hr_low}–{content.training.hr_high}
              </>
            )}
          </p>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink/90">{content.training.details}</p>
          {content.plan_note && <p className="mt-1.5 text-sm text-ink-2">Почему: {content.plan_note}</p>}
        </Section>
        <Section icon={<Salad />} color="var(--m-food)" label="Питание" footer={feedback("nutrition")}>
          <p className="text-[17px] font-bold leading-snug tracking-tight">
            {fmt(content.nutrition.kcal_target)} ккал · белок {content.nutrition.protein_g} г
          </p>
          <p className="mt-0.5 text-sm text-ink-2">
            Съедено {fmt(eaten.kcal)} ккал, белок {fmt(eaten.protein)} г ·{" "}
            <Link href="/food" className="font-semibold text-accent-ink">
              дневник
            </Link>
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
            <div className="h-full rounded-full bg-m-food" style={{ width: `${Math.min(100, content.nutrition.kcal_target ? (eaten.kcal / content.nutrition.kcal_target) * 100 : 0)}%` }} />
          </div>
          <p className="mt-2 text-sm leading-relaxed text-ink/90">{content.nutrition.advice}</p>
        </Section>
        <Section icon={<BedDouble />} color="var(--m-sleep)" label="Сон" footer={feedback("sleep")}>
          <p className="text-[17px] font-bold leading-snug tracking-tight">Отбой в {content.sleep.bedtime}</p>
          <p className="mt-1 text-sm leading-relaxed text-ink/90">{content.sleep.advice}</p>
        </Section>
        <Section icon={<Brain />} color="var(--m-focus)" label="Фокус" footer={feedback("focus")}>
          <p className="text-[17px] font-bold leading-snug tracking-tight">Лучшее окно {content.focus.best_window}</p>
          <p className="mt-1 text-sm leading-relaxed text-ink/90">{content.focus.advice}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Link href="/focus#timer" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-3 text-[13px] font-semibold">
              <Timer aria-hidden className="size-3.5" />
              {focusRes.data ? "Идёт фокус" : "Таймер"}
            </Link>
            <Link href="/focus?test=1" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-3 text-[13px] font-semibold">
              <Zap aria-hidden className="size-3.5" />
              Тест реакции
            </Link>
            <Link href="/focus" className="inline-flex h-8 items-center px-1.5 text-[13px] font-semibold text-accent-ink">
              Ясность ума →
            </Link>
          </div>
        </Section>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <p className="text-xs text-ink-3">
          {rec?.model && isAiModel(rec.model) ? AI_MODELS[rec.model].label : rec?.model} · {formatTimeIn(profile.timezone, rec!.created_at)} · не медицинская консультация ·{" "}
          <Link href="/insights" className="font-semibold text-accent-ink">
            как советы учатся
          </Link>
        </p>
        <AdviceFeedback date={today} section="overall" initial={fb.get("overall") ?? null} label="Совет полезен?" />
      </div>
    </section>
  ) : (
    <Card title="Совет на сегодня" eyebrow={<Sparkles aria-hidden className="size-4" />}>
      {!aiReady ? (
        <Notice tone="warn">Claude пока не подключён: нужен ANTHROPIC_API_KEY в настройках Vercel.</Notice>
      ) : !connected || !t ? (
        <p className="text-sm text-ink-2">Совет появится, когда придут данные с часов. Обычно он готов к 7:00 по вашему времени.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            {t.sleep ? "Данные за ночь есть, можно составить план на день." : "Сна за эту ночь ещё нет: синхронизируйте часы или составьте план по тому, что есть."}
          </p>
          <RecommendButton label="Составить совет на сегодня" />
        </div>
      )}
    </Card>
  );
  const planNode = !hasPlan && connected ? (
    <Link href="/plan" className="block rounded-3xl transition active:scale-[0.99]">
      <section className="flex items-center gap-3.5 rounded-3xl border border-accent/25 bg-[linear-gradient(120deg,color-mix(in_srgb,var(--accent)_14%,transparent),color-mix(in_srgb,var(--m-hrv)_8%,transparent))] p-4 sm:p-5">
        <IconChip color="var(--accent)" size="lg">
          <Target />
        </IconChip>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold">Составить план под вашу цель</p>
          <p className="text-sm text-ink-2">Тренировки на 4 недели, калории и меню. Подстраивается каждую неделю.</p>
        </div>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
      </section>
    </Link>
  ) : null;
  const tasksNode = content && content.tasks.length > 0 ? (
    <Card title="Задачи на сегодня" action={<PointsChip value={PART_MAX.tasks} prefix="до" done={tasksDone} />}>
      <TaskList date={today} tasks={content.tasks} state={(rec?.task_state as Record<string, boolean>) ?? {}} />
    </Card>
  ) : null;
  const cycleNode = cycleCard ? (
    <Card
      title={cycleCard.today ? `${PHASES[cycleCard.today.phase].emoji} День ${cycleCard.today.day} · ${PHASES[cycleCard.today.phase].label.toLowerCase()}` : "Цикл"}
      action={
        <Link href="/cycle" className="shrink-0 pt-0.5 text-sm font-semibold text-accent-ink">
          Календарь →
        </Link>
      }
    >
      {cycleCard.today ? (
        <>
          <p className="text-sm text-ink-2">{PHASES[cycleCard.today.phase].short}</p>
          {!cycleCard.today.in_period && (
            <p className="mt-1.5 text-sm">
              {cycleCard.today.days_to_next < 0
                ? `Задержка ${-cycleCard.today.days_to_next} ${plural(-cycleCard.today.days_to_next, ["день", "дня", "дней"])}`
                : cycleCard.today.days_to_next === 0
                  ? "Месячные ожидаются примерно сегодня"
                  : `Месячные примерно через ${cycleCard.today.days_to_next} ${plural(cycleCard.today.days_to_next, ["день", "дня", "дней"])}`}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-ink-2">Отметьте, когда начнутся месячные: с этого дня советы будут учитывать фазу цикла.</p>
      )}
      <div className="mt-3">
        <PeriodButtons inPeriod={Boolean(cycleCard.today?.in_period)} compact />
      </div>
      <p className="mb-1.5 mt-3 text-xs font-semibold text-ink-2">Как вы сегодня?</p>
      <SymptomChips date={today} selected={cycleToday?.symptoms ?? []} only={["cramps", "headache", "fatigue", "bloating", "mood", "high_energy"]} />
    </Card>
  ) : null;
  const sexNode = askSex ? (
    <Card title="Укажите ваш пол">
      <p className="text-sm text-ink-2">От этого зависят пульсовые зоны, калории и советы. Для женщин приложение учитывает цикл (это видно только вам).</p>
      <div className="mt-3">
        <SexButtons />
      </div>
    </Card>
  ) : null;
  const foodNode = (
    <Card
      title="Еда и вода сегодня"
      action={
        <Link href="/food" className="pt-0.5 text-sm font-semibold text-accent-ink">
          Дневник →
        </Link>
      }
    >
      <p className="tabular mb-3 text-sm text-ink-2">
        <span className="text-[17px] font-bold text-ink">{fmt(eaten.kcal)}</span>
        {content?.nutrition.kcal_target ? <> из {fmt(content.nutrition.kcal_target)} ккал</> : " ккал"} · белок {fmt(eaten.protein)}
        {content?.nutrition.protein_g ? <> из {content.nutrition.protein_g}</> : null} г
      </p>
      {mealsToday.length > 0 && (
        <ul className="mb-3 space-y-1.5 text-sm">
          {mealsToday.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">{m.title ?? (m.status === "analyzing" ? "Новый приём пищи" : "Без названия")}</span>
              <span className="tabular flex shrink-0 items-center gap-1.5 text-ink-2">
                {m.status === "analyzing" ? (
                  <>
                    <Spinner /> считаю
                  </>
                ) : m.status === "ready" ? (
                  `${fmt(m.kcal)} ккал`
                ) : (
                  <Link href="/food" className="text-warning">
                    проверить
                  </Link>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <MealCapture date={today} compact />
      {water && (
        <div className="mt-4 border-t border-line pt-4">
          <WaterQuick ml={water.day.ml} target={water.target.ml} hint={paceHint(water.day.ml, water.target.ml, localHour(profile.timezone))} />
        </div>
      )}
    </Card>
  );
  const nightNode = t ? (
    <Card
      title="Ночь и день"
      action={t.sleep?.bedtime_local && t.sleep.wake_local ? <span className="tabular pt-0.5 text-[13px] font-medium text-ink-2">{t.sleep.bedtime_local} – {t.sleep.wake_local}</span> : undefined}
    >
      {t.sleep && <SleepSummary sleep={t.sleep} />}
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Stat label="Шаги" value={fmt(t.steps)} hint={stepGoal ? `цель ${fmt(stepGoal)}` : undefined} color="var(--m-steps)" />
        <Stat label="Стресс" value={y?.stress_avg ?? "—"} hint={y?.stress_avg != null ? `${stressLabel(y.stress_avg)} вчера` : "вчера"} color="var(--m-stress)" />
        <Stat label="Калории" value={fmt(y?.active_kcal)} hint="активные вчера" color="var(--m-train)" />
      </div>
    </Card>
  ) : null;
  const checkinNode = (
    <Card title="Самочувствие и дела" action={<PointsChip value={PART_MAX.checkin} done={isCheckedIn(checkinToday)} />}>
      {weekGoalRes.data && (
        <Link href="/focus#energy" className="mb-3 flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
          <span aria-hidden>{weekGoalRes.data.status === "done" ? "✅" : "🗓"}</span>
          <span className="min-w-0 flex-1">
            <span className="text-ink-2">Цель недели: </span>
            <span className="font-semibold">{weekGoalRes.data.text}</span>
          </span>
        </Link>
      )}
      <DayCheckin
        today={checkinToday}
        yesterday={checkins.find((c) => c.date === addDays(today, -1)) ?? null}
        tomorrowGoal={checkins.find((c) => c.date === addDays(today, 1))?.goal ?? null}
        hour={hour}
      />
      <p className="mt-3 text-xs text-ink-3">
        Совет дня учитывает ваши отметки и главное дело, если они сделаны до того, как совет составлен. Главное дело удобно задать с вечера.{" "}
        <Link href="/focus#energy" className="font-semibold text-accent-ink">
          {weekGoalRes.data ? "Что влияет на продуктивность →" : "Цель недели и что влияет на продуктивность →"}
        </Link>
      </p>
    </Card>
  );
  const waistNode = waistReminder?.remind ? (
    <Card
      title="Пора измерить талию"
      action={
        <Link href="/body#waist" className="pt-0.5 text-sm font-semibold text-accent-ink">
          Динамика →
        </Link>
      }
    >
      <p className="mb-3 text-sm leading-snug text-ink-2">
        Прошлый замер — {fmt(waistReminder.last.value, 1)} см, {formatDayRu(waistReminder.last.date)}. Талия раз в неделю лучше всего показывает, уходит ли висцеральный жир.
      </p>
      <WaistForm placeholder={fmt(waistReminder.last.value, 1)} />
    </Card>
  ) : null;
  const bodyAgeNode = bodyAge || connected ? <BodyAgeCard cache={bodyAge} /> : null;
  const goalsNode = goals.length ? <GoalsCard goals={goals} today={today} /> : null;
  const progressNode = <ProgressStrip stats={statsRes.data} today={pointsRes.data} me={{ id: userId, name: profile.display_name, avatar: profile.avatar ?? null }} />;

  // Laptop columns: the advice stays in the wide one, tasks and the cycle in the side one, the rest go
  // where both columns come out about level. Phones stack everything in the order below.
  const yesterdayRow = (checkins.find((c) => c.date === addDays(today, -1)) ?? null) as (CheckinRow & { updated_at?: string }) | null;
  let checkinBlock = eveningBlock(hour, yesterdayRow);
  // The card keeps yesterday's question on screen after it is answered (until the page is opened again): count it till then.
  if (checkinBlock.kind === "later" && yesterdayRow?.productivity != null && yesterdayRow.updated_at && nowTs - Date.parse(yesterdayRow.updated_at) < 15 * 60_000) {
    checkinBlock = { kind: "yesterday", goal: yesterdayRow.goal ?? null };
  }
  const morningFolded = hour >= EVENING_HOUR && checkinToday?.energy != null && checkinToday.mood != null && checkinToday.drive != null;
  const sleepStages = Boolean(t?.sleep && STAGES.some((s) => (t.sleep?.[s.key] ?? 0) > 0));
  const cards: Array<ColumnCard & { node: ReactNode }> = [];
  const add = (node: ReactNode, card: ColumnCard) => {
    if (node) cards.push({ ...card, node });
  };
  add(weeklyNode, { key: "weekly", height: WEEKLY_LINK, pin: "main" });
  add(hangoverNode, { key: "hangover", height: hangoverHeight(hangoverTips.slice(0, 5), Boolean(rec?.created_at && lastNight.at > rec.created_at)), pin: "main" });
  add(adviceNode, { key: "advice", height: content ? adviceHeight(content, { planLine: Boolean(planSession && planSession.kind !== "rest") }) : ADVICE_EMPTY, pin: "main" });
  add(planNode, { key: "plan", height: PLAN_LINK, pin: "main" });
  add(tasksNode, { key: "tasks", height: tasksHeight(content?.tasks.map((task) => task.title) ?? []), pin: "side" });
  add(cycleNode, { key: "cycle", height: cycleHeight(Boolean(cycleCard?.today)), pin: "side" });
  add(sexNode, { key: "sex", height: SEX_CARD, pin: "side" });
  const foodH = foodHeight(Boolean(water));
  add(foodNode, { key: "food", height: foodH, mainHeight: foodH - 16, prefer: "side" });
  const nightH = nightHeight(t?.sleep ? { stages: sleepStages } : null);
  add(nightNode, { key: "night", height: nightH, mainHeight: nightH - 20, prefer: "main" });
  const checkinH = checkinHeight({
    weekGoal: Boolean(weekGoalRes.data),
    folded: morningFolded,
    block: checkinBlock.kind,
    goalQuestion: checkinBlock.kind === "today" ? Boolean(checkinToday?.goal) : checkinBlock.kind === "yesterday" && Boolean(checkinBlock.goal),
  });
  add(checkinNode, { key: "checkin", height: checkinH, mainHeight: checkinH - 16, prefer: "side" });
  add(waistNode, { key: "waist", height: WAIST_CARD, prefer: "side" });
  const bodyAgeH = bodyAgeHeight({ cache: Boolean(bodyAge), lever: Boolean(bodyAge?.levers[0]) });
  add(bodyAgeNode, { key: "body-age", height: bodyAgeH, mainHeight: bodyAgeH - 20, prefer: "main" });
  add(goalsNode, { key: "goals", height: goalsHeight(goals.length), prefer: "side" });
  add(progressNode, { key: "progress", height: PROGRESS_STRIP, prefer: "side" });
  const columnOf = balanceColumns(cards);

  return (
    <div className="space-y-4 lg:space-y-5">
      {(syncing || mealsToday.some((m) => m.status === "analyzing")) && <AutoRefresh seconds={syncing ? 8 : 5} />}
      <PageHeader
        eyebrow={
          <>
            {dateLine.charAt(0).toUpperCase() + dateLine.slice(1)}
            {(watchUntil || lastData) && (
              <>
                <span className="hidden sm:inline"> · </span>
                <span className="block sm:inline">
                  {watchUntil
                    ? `данные с часов на ${formatTimeIn(profile.timezone, watchUntil)}`
                    : `обновлено в ${formatTimeIn(profile.timezone, lastData!)}`}
                </span>
              </>
            )}
          </>
        }
        title={`${greeting(profile.timezone)}, ${profile.display_name}`}
        action={
          <div className="flex items-start gap-2">
            {viaShortcut ? (
              <a href={SHORTCUT_RUN_URL} aria-label="Обновить данные с часов" className={`${buttonClass("secondary")} min-h-10 px-3 text-sm`}>
                <RefreshCw aria-hidden className="size-4" />
                <span className="hidden sm:inline">Обновить</span>
              </a>
            ) : (
              connected && <SyncButton />
            )}
            <Link href="/settings" aria-label="Настройки" className="flex size-10 items-center justify-center rounded-2xl border border-line-2 bg-surface-2 text-ink-2 lg:hidden">
              <Settings className="size-5" />
            </Link>
          </div>
        }
      />

      {aboutSaved && <Notice tone="ok">Спасибо! Ответы сохранены. Поменять их можно в Настройках → «Анкета».</Notice>}
      {askAbout && (
        <section className="hero-card relative overflow-hidden rounded-3xl p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span aria-hidden className="text-3xl">
              📝
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-bold tracking-tight">Расскажите о себе: это займёт минуту</h2>
              <p className="mt-1 text-sm text-ink-2">
                Приложению не хватает: {gapsText(aboutGapsList)}. С ответами калории, пульсовые зоны и советы будут точнее.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Link href="/settings/about" className={`${buttonClass("primary")} min-h-10 px-4 text-sm`}>
                  Ответить на вопросы
                </Link>
                <DismissAboutButton />
              </div>
            </div>
          </div>
        </section>
      )}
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
      {conn?.status === "error" && conn.last_error && <Notice tone="warn">Последняя синхронизация не удалась: {garminProblemText(conn.last_error)}</Notice>}
      {keyExpiresSoon && conn?.status === "active" && (
        <Notice tone="warn">Ключ Garmin истекает {formatDayRu(conn.key_expires_on!)}. Заранее создайте новый и вставьте его в настройках.</Notice>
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
      {(waiting.invites > 0 || waiting.reviews > 0) && (
        <Link href="/people" className="flex items-center gap-3 rounded-2xl border border-accent/40 bg-accent-wash px-4 py-3">
          <span aria-hidden className="text-2xl">
            {waiting.invites > 0 ? "⚔️" : "👀"}
          </span>
          <span className="min-w-0 flex-1 text-sm">
            {waiting.invites > 0 && (
              <b>
                {waiting.invites === 1 ? "Вам бросили вызов" : `Вам бросили ${waiting.invites} ${plural(waiting.invites, ["вызов", "вызова", "вызовов"])}`}
              </b>
            )}
            {waiting.invites > 0 && waiting.reviews > 0 && " · "}
            {waiting.reviews > 0 && <>{waiting.reviews === 1 ? "Нужно оценить доказательство" : `Нужно оценить ${waiting.reviews} ${plural(waiting.reviews, ["доказательство", "доказательства", "доказательств"])}`}</>}
          </span>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
        </Link>
      )}

      <ReadinessHero
        score={score?.readiness ?? null}
        components={components}
        dayType={content ? DAY_TYPE[content.day_type] : null}
        note={heroNote}
        vitals={vitals}
        preliminary={preliminary}
        action={
          waitSleep && viaShortcut ? (
            <a href={SHORTCUT_RUN_URL} className={`${buttonClass("secondary")} min-h-10 px-4 text-sm`}>
              <RefreshCw aria-hidden className="size-4" />
              Обновить
            </a>
          ) : null
        }
      />

      <BalancedColumns items={cards.map((c) => ({ key: c.key, node: c.node, column: columnOf[c.key] }))} />
    </div>
  );
}

function greeting(timezone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(nowMs()));
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  if (hour >= 18 && hour < 23) return "Добрый вечер";
  return "Доброй ночи";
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
    <Link href="/game" className="block rounded-3xl transition active:scale-[0.99]" aria-label="Прогресс: очки, серия и уровень">
      <section className="card flex items-center gap-3.5 rounded-3xl p-4 transition-colors hover:bg-surface-2 sm:p-5">
        <PointsRing points={points} goal={goal} size={56}>
          <span className="tabular text-base font-semibold leading-none">{points}</span>
        </PointsRing>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold">{done ? "Норма дня выполнена" : `Ещё ${goal - points} ${pointsWord(goal - points)} до нормы дня`}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
            {stats.streak_current > 0 && (
              <>
                <Flame days={stats.streak_current} active className="font-normal" />
                <span>{daysWord(stats.streak_current)} подряд</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span>уровень {lvl.level}</span>
          </p>
        </div>
        <Avatar id={me.id} name={me.name} avatar={me.avatar} size={40} level={lvl.level} badge={false} />
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
      </section>
    </Link>
  );
}

function Section({ icon, color, label, children, footer }: { icon: React.ReactNode; color: string; label: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl border border-line bg-surface-2/80 p-3.5 sm:p-4">
      <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.07em] text-ink-2">
        <IconChip color={color} size="sm">
          {icon}
        </IconChip>
        {label}
      </div>
      <div className="flex-1">{children}</div>
      {footer}
    </div>
  );
}

const STAGES = [
  { key: "deep_min", label: "Глубокий", color: "#6c6cff" },
  { key: "rem_min", label: "REM", color: "#a78bfa" },
  { key: "light_min", label: "Лёгкий", color: "#38bdf8" },
  { key: "awake_min", label: "Пробуждения", color: "#f59e0b" },
] as const;

function SleepSummary({ sleep }: { sleep: SleepRecord }) {
  const parts = STAGES.map((s) => ({ ...s, value: sleep[s.key] ?? 0 })).filter((p) => p.value > 0);
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="tabular text-[28px] font-bold leading-none tracking-tight">{formatMinutes(sleep.total_min)}</span>
        <span className="text-[13px] font-medium text-ink-2">
          {[sleep.score != null ? `оценка ${sleep.score}` : null, sleep.need_min != null ? `нужно ${formatMinutes(sleep.need_min)}` : null].filter(Boolean).join(" · ")}
        </span>
      </div>
      {total > 0 && (
        <>
          <div className="mt-3 flex h-2.5 gap-[3px]" role="img" aria-label={parts.map((p) => `${p.label} ${formatMinutes(p.value)}`).join(", ")}>
            {parts.map((p) => (
              <div key={p.key} className="h-full rounded-full" style={{ flexGrow: p.value, flexBasis: 0, background: p.color }} />
            ))}
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
            {parts.map((p) => (
              <li key={p.key} className="flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full" style={{ background: p.color }} />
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

/** «Возраст тела» in short: the number, the gap to the passport and the strongest lever. */
function BodyAgeCard({ cache }: { cache: BodyAgeCache | null }) {
  if (!cache) {
    return (
      <Link href="/age" className="block rounded-3xl transition active:scale-[0.99]">
        <section className="card flex items-center gap-3.5 rounded-3xl p-4 sm:p-5">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-wash text-xl">
            ⏳
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-bold">Возраст тела</p>
            <p className="text-sm text-ink-2">Какому возрасту соответствует ваше тело и что сделает его моложе</p>
          </div>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
        </section>
      </Link>
    );
  }
  const tone = ageTone(cache.delta);
  const lever = cache.levers[0];
  return (
    <Link href="/age" className="block rounded-3xl transition active:scale-[0.99]">
      <section className="card rounded-3xl p-4 sm:p-5">
        <div className="flex items-center gap-3.5">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">
              Возраст тела{cache.preliminary && <span className="ml-1.5 font-semibold normal-case tracking-normal text-ink-3">· предварительно</span>}
            </p>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="tabular text-[34px] font-bold leading-none tracking-tight" style={{ color: tone.color }}>
                {fmt(shownAge(cache.age, cache.delta))}
              </span>
              <span className="text-sm text-ink-2">{YEARS(shownAge(cache.age, cache.delta))}</span>
            </p>
            <p className="mt-1 text-sm text-ink-2">
              {deltaText(cache.delta)}
              {cache.change28 != null && Math.abs(cache.change28) >= 0.1 && (
                <span className={cache.change28 < 0 ? "text-good-ink" : "text-warning"}>
                  {" "}· за 4 недели {cache.change28 < 0 ? "−" : "+"}
                  {fmt(Math.abs(cache.change28), 1)}
                </span>
              )}
            </p>
          </div>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
        </div>
        {lever && (
          <p className="mt-3 border-t border-line pt-3 text-sm">
            <span aria-hidden>{LEVER_EMOJI[lever.key]}</span> Больше всего поможет: {leverTitle(lever).toLowerCase()}{" "}
            <span className="tabular font-semibold text-accent-ink">−{fmt(lever.gain, 1)} {yearsWord(lever.gain)}</span>
          </p>
        )}
      </section>
    </Link>
  );
}

/** «Цели»: the person's own goals with today's value, the target and the next milestone. */
function GoalsCard({ goals, today }: { goals: GoalRow[]; today: string }) {
  const shown = goals.slice(0, 3);
  return (
    <Card
      title="Цели"
      action={
        <Link href="/goals" className="pt-0.5 text-sm font-semibold text-accent-ink">
          {goals.length > 3 ? `Все ${goals.length} →` : "Подробнее →"}
        </Link>
      }
    >
      <ul className="space-y-3.5">
        {shown.map((g) => {
          const last = g.params.last;
          const now = g.kind === "custom" ? customNow(g) : (last?.now ?? null);
          const unit = g.params.unit ?? null;
          const start = g.kind === "custom" ? (g.params.log?.[0]?.v ?? null) : g.start_value;
          const share = start != null && now != null && g.target_value != null && start !== g.target_value ? Math.min(1, Math.max(0, (now - start) / (g.target_value - start))) : null;
          const verdict = last?.verdict ?? null;
          const next = last?.next && last.next.d > today ? last.next : null;
          return (
            <li key={g.id}>
              <Link href="/goals" className="block">
                <div className="flex items-center gap-2">
                  <span aria-hidden className="text-base">
                    {KIND_EMOJI[g.kind]}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{g.title}</span>
                  {verdict && verdict !== "unknown" && (
                    <span
                      className={clsx(
                        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold",
                        VERDICT[verdict].tone === "good" ? "bg-accent-wash text-good-ink" : VERDICT[verdict].tone === "accent" ? "bg-surface-2 text-[var(--m-hrv)]" : VERDICT[verdict].tone === "muted" ? "bg-surface-2 text-ink-2" : "bg-surface-2 text-warning",
                      )}
                    >
                      {VERDICT[verdict].label}
                    </span>
                  )}
                </div>
                <p className="tabular mt-1 text-sm text-ink-2">
                  {now != null ? valueText(g.kind, now, unit) : "—"} → <b className="text-accent-ink">{g.target_value != null ? `${valueText(g.kind, g.target_value, unit)}${perText(g.kind)}` : "—"}</b>
                  {next && (
                    <>
                      {" "}· {next.v === g.target_value ? `цель к ${formatDayRu(next.d)}` : `к ${formatDayRu(next.d)} — ${valueText(g.kind, next.v, unit)}`}
                    </>
                  )}
                </p>
                {share != null && share >= 0.01 && (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
                  </div>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
