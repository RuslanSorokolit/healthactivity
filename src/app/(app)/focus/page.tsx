import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { loadDays } from "@/lib/data/days";
import { loadBrain } from "@/lib/brain/context";
import { hourToClock, type BrainDay, type FactorStatus, type Phase, type PhaseKey } from "@/lib/brain/day";
import { BEST_HOURS_MIN_SESSIONS, hoursLabel } from "@/lib/brain/focus";
import { BASELINE_MIN_TESTS } from "@/lib/brain/reaction";
import { MIN_LEARN_DAYS } from "@/lib/learning/patterns";
import { addDays, formatMinutes, nowMs, shortDateRu, weekdayShortRu } from "@/lib/utils/dates";
import { mean, round } from "@/lib/utils/num";
import { Card, PageHeader, PageSkeleton } from "@/components/ui";
import { InsightActions } from "../plan/plan-client";
import { FocusTimer, HabitToggles, ReactionCard } from "./focus-client";
import { WorkSection } from "./work-section";
import { loadWorkView } from "@/lib/work/server";

export const metadata: Metadata = { title: "Фокус" };

export default function FocusPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Focus />
    </Suspense>
  );
}

/** Patterns about the brain, focus and the habits that feed them. */
const BRAIN_KEYS = ["sleep_reaction", "sleep_focus_sessions", "caffeine_sleep", "light_sleep", "workout_focus", "focus_hours", "sleep_focus"];

const PHASE_COLORS: Record<PhaseKey, string> = {
  inertia: "bg-ink-3/30",
  peak: "bg-accent",
  dip: "bg-warning/70",
  second: "bg-good/70",
  wind_down: "bg-[#6a4fe2]/70",
};

const STATUS_DOT: Record<FactorStatus, string> = { good: "bg-good", ok: "bg-warning", low: "bg-critical" };
const LEVEL_STYLE = { clear: "text-good-ink", normal: "text-ink", tired: "text-critical-ink" } as const;
const LEVEL_EMOJI = { clear: "🟢", normal: "🟡", tired: "🔴" } as const;

async function Focus() {
  const { supabase, userId, profile, today } = await requireUser();
  const now = nowMs();
  const daysP = loadDays(supabase, userId, addDays(today, -14), today);
  const [days, brain, insightsRes, work] = await Promise.all([
    daysP,
    loadBrain(supabase, userId, { today, timezone: profile.timezone, days: daysP, nowMs: now }),
    supabase.from("insights").select("id, key, title, body, vote").eq("user_id", userId).eq("status", "active").in("key", BRAIN_KEYS).order("strength", { ascending: false }),
    loadWorkView(supabase, userId, { today, timezone: profile.timezone, sex: profile.sex ?? null }),
  ]);
  const { day } = brain;

  const doneSessions = brain.sessions.filter((s) => s.status === "done");
  const ratedCount = doneSessions.filter((s) => s.rating != null).length;
  const ratings14 = doneSessions.filter((s) => s.date >= addDays(today, -13) && s.rating != null).map((s) => s.rating!);
  const todayMin = brain.focusWeek.at(-1)?.minutes ?? 0;
  const weekMin = brain.focusWeek.reduce((s, d) => s + d.minutes, 0);
  const maxBar = Math.max(60, ...brain.focusWeek.map((d) => d.minutes));
  const dataDays = days.filter((d) => d.date < today && (d.sleep || d.steps != null)).length;

  const running = brain.running
    ? { id: brain.running.id, startedAt: brain.running.started_at, plannedMin: brain.running.planned_min, label: brain.running.label ?? null }
    : null;
  const tests = brain.tests.slice(0, 14).map((t) => ({ id: t.id, date: t.date, median_ms: t.median_ms, lapses: t.lapses, device: t.device }));

  return (
    <div className="space-y-4">
      <PageHeader title="Фокус" subtitle="Ясность ума, энергия и продуктивность в течение дня" />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Ясность ума сегодня">
          <div className="flex items-start gap-3">
            <span aria-hidden className="text-2xl leading-none">
              {day.level ? LEVEL_EMOJI[day.level] : "⚪"}
            </span>
            <div className="min-w-0">
              <p className={clsx("text-lg font-semibold leading-tight", day.level && LEVEL_STYLE[day.level])}>{day.title}</p>
              <p className="mt-1 text-sm">{day.advice}</p>
            </div>
          </div>
          {day.factors.length > 0 && (
            <ul className="mt-3 divide-y divide-line rounded-xl bg-surface-2">
              {day.factors.map((f) => (
                <li key={f.key} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={clsx("size-2 shrink-0 rounded-full", STATUS_DOT[f.status])} />
                    {f.label}
                  </span>
                  <span className="text-right text-ink-2">{f.text}</span>
                </li>
              ))}
            </ul>
          )}
          {!brain.reactionToday && (
            <p className="mt-3 text-xs text-ink-2">
              Пройдите тест реакции ниже — он покажет, насколько свежа голова именно сейчас, и уточнит оценку.
            </p>
          )}
        </Card>

        <Card title="Режим дня для ясной головы">
          <DayTimeline day={day} />
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-surface-2 px-3 py-1">☀️ Свет до {day.lightBy}</span>
            <span className="rounded-full bg-surface-2 px-3 py-1">☕ Кофеин до {day.caffeineCutoff}</span>
            <span className="rounded-full bg-surface-2 px-3 py-1">🌙 Отбой {day.bedSource === "usual" ? "обычно" : "около"} {day.bedtime}</span>
          </div>
          <p className="mt-2 text-xs text-ink-3">
            {day.wakeSource === "today" ? `Окна посчитаны от сегодняшнего подъёма в ${day.wake}` : day.wakeSource === "usual" ? `Окна посчитаны от вашего обычного подъёма в ${day.wake}` : "Пока нет данных о сне: окна посчитаны от подъёма в 07:00"}
            {day.personalPeak && brain.best ? `; пик — ваши лучшие часы по оценкам фокуса (${hoursLabel(brain.best)}).` : "."}
          </p>
        </Card>
      </div>

      <div id="energy" className="scroll-mt-4">
        <WorkSection today={today} {...work} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Таймер фокуса" className="scroll-mt-4" action={<span className="text-xs text-ink-2">+5 очков за 25+ мин</span>}>
          <div id="timer" />
          <FocusTimer running={running} peak={phaseLabel(day.phases.find((p) => p.key === "peak"))} nowPhase={day.now} />
          <div className="mt-4 border-t border-line pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
              <span className="whitespace-nowrap">
                Сегодня <b className="tabular">{formatMinutes(todayMin)}</b>
              </span>
              <span className="text-xs text-ink-2">
                за 7 дней {formatMinutes(weekMin)}
                {ratings14.length > 0 && ` · средняя оценка ${String(round(mean(ratings14)!, 1)).replace(".", ",")} из 5`}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1.5" aria-label="Минуты фокуса за 7 дней">
              {brain.focusWeek.map((d) => (
                <div key={d.date} className="flex flex-col items-center gap-1">
                  <div className="relative h-12 w-full">
                    <div
                      className={clsx("absolute inset-x-0 bottom-0 rounded-md", d.date === today ? "bg-accent" : "bg-accent/40")}
                      style={{ height: `${Math.max(d.minutes ? 8 : 3, (d.minutes / maxBar) * 100)}%` }}
                      title={`${shortDateRu(d.date)}: ${formatMinutes(d.minutes)}`}
                    />
                  </div>
                  <span className="text-[10px] text-ink-3">{weekdayShortRu(d.date)}</span>
                </div>
              ))}
            </div>
            {!brain.best && (
              <p className="mt-2 text-xs text-ink-3">
                Оценивайте каждую сессию: после {BEST_HOURS_MIN_SESSIONS} оценок приложение найдёт ваши лучшие часы для сложной работы
                {ratedCount > 0 ? ` (уже ${ratedCount})` : ""}.
              </p>
            )}
          </div>
        </Card>

        <ReactionCard
          tests={tests}
          baselineMs={brain.baseline?.median_ms ?? null}
          baselineMin={BASELINE_MIN_TESTS}
          todayText={brain.reactionToday ? `${brain.reactionToday.median_ms} мс — ${brain.reactionToday.text}` : null}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Привычки сегодня" action={<span className="text-xs text-ink-2">для самообучения</span>}>
          <HabitToggles initial={brain.habitsToday} cutoff={day.caffeineCutoff} />
        </Card>

        <Card title="Что влияет на ясность ума">
          {(insightsRes.data ?? []).length > 0 ? (
            <ul className="space-y-3">
              {(insightsRes.data ?? []).map((i) => (
                <li key={i.id} className="rounded-xl bg-surface-2 p-3">
                  <p className="font-medium">{i.title}</p>
                  <p className="mt-0.5 text-sm text-ink-2">{i.body}</p>
                  <div className="mt-2">
                    <InsightActions id={i.id} vote={i.vote} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-sm">
              <p>
                Приложение ищет закономерности в ваших данных: как сон влияет на реакцию и концентрацию, мешает ли сну поздний кофеин, в какие
                часы вам лучше думается.
              </p>
              <p className="mt-2 text-ink-2">
                {dataDays >= MIN_LEARN_DAYS
                  ? "Данных уже хватает. Закономерности ищутся раз в неделю, явных пока не нашлось. Чем чаще тест реакции утром, оценки сессий фокуса и отметки привычек, тем быстрее они появятся."
                  : `Нужно около ${MIN_LEARN_DAYS} дней данных (сейчас ${dataDays}). Чтобы ускорить: проходите тест реакции утром 3–4 раза в неделю, оценивайте сессии фокуса и отмечайте привычки.`}
              </p>
              <p className="mt-2 text-xs text-ink-3">
                Совет дня на экране <Link href="/" className="underline">«Сегодня»</Link> уже учитывает эти данные.
              </p>
            </div>
          )}
        </Card>
      </div>
      <p className="text-center text-xs text-ink-3">Оценка ясности ума — ориентир по вашим данным, а не медицинский показатель.</p>
    </div>
  );
}

function phaseLabel(p: Phase | undefined): string | null {
  return p ? `${hourToClock(p.from)}–${hourToClock(p.to)}` : null;
}

/** A bar from wake to bedtime with the day's windows, and the list below it. */
function DayTimeline({ day }: { day: BrainDay }) {
  const start = day.phases[0].from;
  const end = day.phases.at(-1)!.to;
  const span = end - start;
  const pos = (h: number) => `${((h - start) / span) * 100}%`;
  const hours: number[] = [];
  for (let h = Math.ceil(start / 3) * 3; h < end; h += 3) hours.push(h);
  return (
    <div>
      <div className="relative h-7 overflow-hidden rounded-lg bg-surface-2" aria-hidden>
        {day.phases.map((p) => (
          <div
            key={p.key}
            className={clsx("absolute inset-y-0", PHASE_COLORS[p.key], day.now === p.key && "ring-2 ring-inset ring-ink/40")}
            style={{ left: pos(p.from), width: `${((p.to - p.from) / span) * 100}%` }}
          />
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[10px] text-ink-3" aria-hidden>
        {hours.map((h) => (
          <span key={h} className="absolute -translate-x-1/2" style={{ left: pos(h) }}>
            {hourToClock(h)}
          </span>
        ))}
      </div>
      <ul className="mt-2 space-y-2">
        {day.phases.map((p) => (
          <li key={p.key} className={clsx("flex gap-3 rounded-xl px-2 py-1.5", day.now === p.key && "bg-accent-wash")}>
            <span aria-hidden className={clsx("mt-1.5 size-2.5 shrink-0 rounded-full", PHASE_COLORS[p.key])} />
            <div className="min-w-0 text-sm">
              <p>
                <span className="tabular font-medium">
                  {hourToClock(p.from)}–{hourToClock(p.to)}
                </span>{" "}
                <span className="font-medium">{p.title}</span>
                {day.now === p.key && <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-on-accent">сейчас</span>}
              </p>
              <p className="text-ink-2">{p.hint}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

