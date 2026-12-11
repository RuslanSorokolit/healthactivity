import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Brain, ChevronRight, Footprints, Pencil, Salad, Scale, Sparkles, Target } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { hasAiKey } from "@/lib/ai/client";
import { dailyWeights, loadWeights } from "@/lib/data/days";
import { GENERATING_STALE_MS } from "@/lib/plan/generate";
import { PLAN_COLUMNS, toSession, type PlanRow } from "@/lib/plan/load";
import { effectiveNutrition } from "@/lib/plan/nutrition";
import { adherence, calendarWeek, sessionOutcome, weekOf } from "@/lib/plan/sessions";
import { GOAL_LABELS, KIND_LABELS, SESSION_COLUMNS, type PlanSession } from "@/lib/plan/types";
import { MIN_LEARN_DAYS } from "@/lib/learning/patterns";
import type { Targets } from "@/lib/learning/targets";
import { projectedDate, weeklyTrend } from "@/lib/metrics/weight";
import { addDays, formatDayRu, localDate, nowMs, plural, weekdayShortRu } from "@/lib/utils/dates";
import { fmt, round } from "@/lib/utils/num";
import { Card, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Spinner } from "@/components/submit-button";
import { AdviceFeedback } from "@/components/feedback";
import { AutoRefresh } from "../today-client";
import { ArchivePlanButton, InsightActions, RetryPlanButton, WeekView, type WeekDay } from "./plan-client";

export const metadata: Metadata = { title: "План" };
// "Попробовать ещё раз" runs Claude in the background of this request.
export const maxDuration = 300;

export default function PlanPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Plan />
    </Suspense>
  );
}

function QuickLink({ href, icon, title, text }: { href: string; icon: React.ReactNode; title: string; text: string }) {
  return (
    <Link href={href} className="card flex items-center gap-3 rounded-2xl p-4 transition active:scale-[0.99]">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-accent">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-ink-2">{text}</span>
      </span>
      <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3" />
    </Link>
  );
}

const kg = (v: number) => `${round(v, 1).toString().replace(".", ",")} кг`;

async function Plan() {
  const { supabase, userId, today, profile } = await requireUser();
  const { data: plans } = await supabase.from("plans").select(PLAN_COLUMNS).eq("user_id", userId).in("status", ["active", "generating", "failed"]).order("created_at", { ascending: false }).limit(3);
  const all = (plans ?? []) as PlanRow[];
  const active = all.find((p) => p.status === "active") ?? null;
  const generating = all.find((p) => p.status === "generating" && nowMs() - Date.parse(p.created_at) < GENERATING_STALE_MS) ?? null;
  const failed = !generating ? (all.find((p) => p.status === "failed" && (!active || p.created_at > active.created_at)) ?? null) : null;

  const header = (
    <PageHeader
      title="План"
      subtitle={active ? `${GOAL_LABELS[active.goal].emoji} ${GOAL_LABELS[active.goal].title} · неделя ${Math.max(1, weekOf(active.starts_on, today))}` : "Тренировки и питание под вашу цель"}
      action={
        active && !generating ? (
          <Link href="/plan/new" className={`${buttonClass("secondary")} min-h-10 px-3 text-sm`}>
            <Pencil aria-hidden className="size-4" />
            Изменить
          </Link>
        ) : undefined
      }
    />
  );

  const status = (
    <>
      {generating && (
        <Card>
          <AutoRefresh seconds={6} maxMinutes={6} />
          <div className="flex items-start gap-3">
            <span className="mt-1 text-accent">
              <Spinner />
            </span>
            <div>
              <p className="font-semibold">Claude составляет ваш план…</p>
              <p className="mt-1 text-sm text-ink-2">
                Обычно 1–3 минуты: подбирает тренировки на 4 недели, меню и нормы под вашу цель. Страница обновится сама, её можно закрыть и вернуться позже.
              </p>
            </div>
          </div>
        </Card>
      )}
      {failed && (
        <Card>
          <Notice tone="error">Не получилось составить план: {failed.error ?? "неизвестная ошибка"}</Notice>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <RetryPlanButton />
            <Link href="/plan/new" className="text-sm text-accent-ink underline">
              Изменить ответы
            </Link>
          </div>
        </Card>
      )}
    </>
  );

  if (!active) {
    return (
      <div className="space-y-4 lg:max-w-3xl">
        {header}
        {status}
        {!generating && <PlanIntro aiReady={hasAiKey()} />}
        {/* On phones these pages have no tab of their own: without a plan this is the way to them. */}
        <div className="grid gap-3 sm:grid-cols-2 lg:hidden">
          <QuickLink href="/body" icon={<Scale aria-hidden className="size-5" />} title="Вес и фото «до и после»" text="Записать вес, цель, динамика" />
          <QuickLink href="/focus" icon={<Brain aria-hidden className="size-5" />} title="Фокус и ясность ума" text="Таймер, тест реакции, окна дня" />
        </div>
      </div>
    );
  }

  const [sessionsRes, actsRes, learnRes, insightsRes, weeklyRes, fbRes, weightsRaw] = await Promise.all([
    supabase.from("plan_sessions").select(SESSION_COLUMNS).eq("plan_id", active.id).order("date"),
    supabase.from("activities").select("local_date, type, duration_s, name").eq("user_id", userId).gte("local_date", addDays(active.starts_on, -7)).lte("local_date", today),
    supabase.from("learning").select("week_of, stats, targets").eq("user_id", userId).maybeSingle(),
    supabase.from("insights").select("id, title, body, vote").eq("user_id", userId).eq("status", "active").order("strength", { ascending: false }).limit(6),
    supabase.from("recommendations").select("date, content").eq("user_id", userId).eq("kind", "weekly").order("date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("advice_feedback").select("date, section, vote, reason").eq("user_id", userId).in("section", ["weekly", "plan"]).gte("date", addDays(today, -14)),
    loadWeights(supabase, userId, addDays(today, -60), today),
  ]);
  const sessions = (sessionsRes.data ?? []).map((r) => toSession(r as Record<string, unknown>));
  const acts = (actsRes.data ?? []).map((a) => ({ ...a, duration_s: a.duration_s != null ? Number(a.duration_s) : null }));
  const byDate = new Map(sessions.map((s) => [s.date, s]));
  const targets = (learnRes.data?.targets ?? {}) as Targets;
  const learnStats = (learnRes.data?.stats ?? {}) as { data_days?: number; adherence_last_week?: { planned: number; done: number; partial: number } | null };
  const nutrition = effectiveNutrition(active.targets.nutrition, targets.kcal?.value);
  const content = active.content;

  const weekDays = (dates: string[]): WeekDay[] =>
    dates.map((date) => {
      const s = byDate.get(date) ?? null;
      const o = s ? sessionOutcome(s, acts, today) : null;
      return {
        date,
        dayNum: Number(date.slice(8)),
        wd: weekdayShortRu(date),
        isToday: date === today,
        session: s,
        state: o?.state ?? null,
        recorded: o?.activity ? `${o.activity.name || "тренировка"}, ${Math.round((o.activity.duration_s ?? 0) / 60)} мин` : null,
      };
    });
  // Before the plan starts (it was made in the evening) show its first week.
  const anchor = today < active.starts_on ? active.starts_on : today;
  const thisWeek = calendarWeek(anchor);
  const nextWeek = calendarWeek(addDays(thisWeek[0], 7));
  const weeks = [
    { label: today < active.starts_on ? "Первая неделя" : "Эта неделя", days: weekDays(thisWeek) },
    ...(sessions.some((s) => nextWeek.includes(s.date)) ? [{ label: "Следующая", days: weekDays(nextWeek) }] : []),
  ];
  const weekAdh = adherence(sessions, acts, today, thisWeek[0], thisWeek[6]);
  const weekPlanned = sessions.filter((s) => thisWeek.includes(s.date) && s.kind !== "rest").length;

  // Weight goal progress.
  const weights = dailyWeights(weightsRaw);
  const latest = weights.at(-1) ?? null;
  const trend = weeklyTrend(weights, today);
  const start = active.params.weight_kg;
  const target = active.params.target_weight_kg;
  const progress = target != null && latest && start !== target ? Math.max(0, Math.min(1, (start - latest.weight_kg) / (start - target))) : null;
  const forecast = target != null && latest ? projectedDate(latest.weight_kg, target, trend, today) : null;

  const weekly = weeklyRes.data;
  const weeklyContent = weekly?.content as { headline: string; summary: string; wins: string[]; focus: string[]; changes: string[] } | undefined;
  const fb = new Map((fbRes.data ?? []).map((f) => [`${f.section}:${f.date}`, { vote: f.vote, reason: f.reason }]));
  const dataDays = learnStats.data_days ?? 0;

  return (
    <div className="space-y-4 lg:space-y-5">
      {header}
      {status}

      {/* Laptops: cards flow into two balanced columns. */}
      <div className="space-y-4 lg:columns-2 lg:gap-5 lg:space-y-0 lg:[&>*]:mb-5 [&>*]:break-inside-avoid">
      {/* The plan at a glance */}
      <Card>
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">Ваш план</p>
        <h2 className="mt-1 text-xl font-bold leading-snug tracking-tight">{content?.title ?? GOAL_LABELS[active.goal].title}</h2>
        {content?.summary && <p className="mt-2 text-[15px] leading-relaxed">{content.summary}</p>}

        <div className="mt-4 grid grid-cols-3 gap-2">
          <Fact icon={<Target className="size-4" />} value={`${weekPlanned}`} label={`${plural(weekPlanned, ["тренировка", "тренировки", "тренировок"])} на неделе`} />
          <Fact icon={<Footprints className="size-4" />} value={fmt(targets.steps?.value ?? active.targets.steps_target ?? null)} label="шагов в день" />
          <Fact icon={<Salad className="size-4" />} value={fmt(nutrition?.kcal)} label="ккал в день" />
        </div>

        {target != null && latest && (
          <Link href="/body" className="mt-3 block rounded-xl bg-surface-2 p-3 transition active:scale-[0.99]">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Scale aria-hidden className="size-4" />
                {kg(latest.weight_kg)} → {kg(target)}
              </span>
              <span className="inline-flex items-center gap-1 text-ink-2">
                {forecast ? `прогноз ${formatDayRu(forecast)}` : "вес и фото"}
                <ChevronRight aria-hidden className="size-4" />
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-good transition-[width] duration-700" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-ink-2">
              {progress != null && progress > 0 ? `Пройдено ${Math.round(progress * 100)}% пути` : "Старт"} · начало {kg(start)}
              {trend != null ? ` · темп ${trend > 0 ? "+" : "−"}${Math.abs(round(trend, 2)).toString().replace(".", ",")} кг в неделю` : ""}
            </p>
          </Link>
        )}
        {target == null && (
          <Link href="/body" className="mt-3 flex items-center justify-between rounded-xl bg-surface-2 p-3 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <Scale aria-hidden className="size-4" />
              Вес и фото «до и после»
            </span>
            <ChevronRight aria-hidden className="size-4 text-ink-3" />
          </Link>
        )}

        {content?.safety && content.safety.length > 0 && (
          <div className="mt-3 space-y-2">
            {content.safety.map((w, i) => (
              <Notice key={i} tone="warn">
                {w}
              </Notice>
            ))}
          </div>
        )}
      </Card>

      {/* This week */}
      <Card
        title="Тренировки"
        action={
          weekAdh.planned > 0 ? (
            <span className="text-sm text-ink-2">
              выполнено {weekAdh.done + (weekAdh.partial ? 0.5 * weekAdh.partial : 0)} из {weekAdh.planned}
            </span>
          ) : undefined
        }
      >
        <WeekView weeks={weeks} />
      </Card>

      {/* Weekly review */}
      {weeklyContent && weekly && (
        <Card
          title={`Итоги недели · ${formatDayRu(weekly.date)}`}
          action={
            <Link href="/insights" className="shrink-0 pt-0.5 text-sm font-semibold text-accent-ink">
              Подробнее →
            </Link>
          }
        >
          <p className="font-medium">{weeklyContent.headline}</p>
          <p className="mt-1 text-[15px] leading-relaxed">{weeklyContent.summary}</p>
          <ListBlock title="Получилось" items={weeklyContent.wins} mark="✓" />
          <ListBlock title="Что изменено в плане" items={weeklyContent.changes} mark="↻" />
          <ListBlock title="Фокус на неделю" items={weeklyContent.focus} mark="→" />
          <AdviceFeedback date={weekly.date} section="weekly" initial={fb.get(`weekly:${weekly.date}`) ?? null} label="Итоги точные?" className="mt-3" />
        </Card>
      )}

      {/* Nutrition */}
      {nutrition && content?.nutrition && <NutritionCard nutrition={nutrition} plan={content.nutrition} adaptedReason={targets.kcal?.reason ?? null} />}

      {/* Learning */}
      <Card title="Как план подстраивается под вас">
        {dataDays < MIN_LEARN_DAYS && (
          <div className="mb-4">
            <div className="flex items-center justify-between text-sm">
              <span>Изучаю ваши данные</span>
              <span className="tabular text-ink-2">
                {dataDays} из {MIN_LEARN_DAYS} дней
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (dataDays / MIN_LEARN_DAYS) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-ink-2">
              Через {MIN_LEARN_DAYS - dataDays} {plural(MIN_LEARN_DAYS - dataDays, ["день", "дня", "дней"])} приложение начнёт находить личные закономерности: что улучшает ваш сон, готовность и энергию.
            </p>
          </div>
        )}
        <ul className="space-y-3 text-sm">
          <LearnRow emoji="👣" title={`Цель по шагам: ${fmt(targets.steps?.value ?? active.targets.steps_target ?? 8000)}`} text={targets.steps?.note ?? targets.steps?.reason ?? "Каждый понедельник цель подстраивается под то, сколько вы реально проходите."} />
          <LearnRow
            emoji="🍽️"
            title={`Калории: ${fmt(nutrition?.kcal)} ккал`}
            text={targets.kcal?.reason ?? "Через 2–3 недели дневника питания и взвешиваний приложение уточнит ваш реальный расход энергии и подправит цель."}
          />
          <LearnRow
            emoji="🗓️"
            title="План на неделю"
            text={
              learnStats.adherence_last_week?.planned
                ? `Прошлая неделя: ${learnStats.adherence_last_week.done} из ${learnStats.adherence_last_week.planned} тренировок. Каждый понедельник Claude подстраивает план под выполненное и ваше восстановление.`
                : "Каждый понедельник Claude подводит итоги и подстраивает тренировки под выполненное, восстановление и ваши оценки."
            }
          />
          <LearnRow emoji="👍" title="Ваши оценки" text="Отмечайте 👍 или 👎 под советом на «Сегодня»: Claude учитывает их каждое утро." />
        </ul>

        {(insightsRes.data ?? []).length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles aria-hidden className="size-4 text-accent" />
              Что приложение узнало о вас
            </h3>
            <ul className="space-y-3">
              {(insightsRes.data ?? []).map((i) => (
                <li key={i.id} className="rounded-xl bg-surface-2 p-3">
                  <p className="text-sm font-medium">{i.title}</p>
                  <p className="mt-0.5 text-sm text-ink-2">{i.body}</p>
                  <div className="mt-2">
                    <InsightActions id={i.id} vote={i.vote} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {/* The whole plan */}
      <Card title="Весь план">
        {content?.principles && content.principles.length > 0 && (
          <ul className="mb-3 space-y-1.5 text-sm">
            {content.principles.map((p, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden className="text-accent">
                  •
                </span>
                {p}
              </li>
            ))}
          </ul>
        )}
        <div className="divide-y divide-line">
          {groupWeeks(sessions, active.starts_on).map(([week, list]) => {
            const focus = content?.weeks?.find((w) => w.week === ((week - 1) % 4) + 1)?.focus;
            return (
              <details key={week} className="group py-2" open={list.some((s) => s.date === today)}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1">
                  <span>
                    <span className="font-medium">Неделя {week}</span>
                    {focus && <span className="text-sm text-ink-2"> · {focus}</span>}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3 transition group-open:rotate-90" />
                </summary>
                <ul className="mt-1 space-y-1">
                  {list.map((s) => (
                    <li key={s.date} className={`flex items-baseline gap-2 text-sm ${s.kind === "rest" ? "text-ink-3" : ""}`}>
                      <span className="tabular w-14 shrink-0 text-ink-2">
                        {weekdayShortRu(s.date)} {Number(s.date.slice(8))}
                      </span>
                      <span aria-hidden>{KIND_LABELS[s.kind].emoji}</span>
                      <span className="min-w-0 flex-1">{s.title}</span>
                      {s.duration_min > 0 && <span className="tabular shrink-0 text-ink-2">{s.duration_min} мин</span>}
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
        <AdviceFeedback date={today} section="plan" initial={fb.get(`plan:${today}`) ?? null} label="План вам подходит?" className="mt-3" />
      </Card>

      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-2 text-xs text-ink-3">
        <span>
          Составлен {formatDayRu(localDate(profile.timezone, new Date(active.created_at)))} · не медицинская консультация
        </span>
        <ArchivePlanButton />
      </div>
    </div>
  );
}

function groupWeeks(sessions: PlanSession[], startsOn: string): Array<[number, PlanSession[]]> {
  const map = new Map<number, PlanSession[]>();
  for (const s of sessions) {
    const w = weekOf(startsOn, s.date);
    if (!map.has(w)) map.set(w, []);
    map.get(w)!.push(s);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

function Fact({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-accent-ink">{icon}</div>
      <div className="tabular mt-1 text-lg font-semibold leading-tight">{value}</div>
      <div className="text-xs leading-tight text-ink-2">{label}</div>
    </div>
  );
}

function ListBlock({ title, items, mark }: { title: string; items: string[]; mark: string }) {
  if (!items?.length) return null;
  return (
    <div className="mt-3">
      <h3 className="text-xs font-medium uppercase tracking-wide text-ink-2">{title}</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className="w-3 shrink-0 text-accent">
              {mark}
            </span>
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LearnRow({ emoji, title, text }: { emoji: string; title: string; text: string }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="text-lg leading-6">
        {emoji}
      </span>
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="text-ink-2">{text}</p>
      </div>
    </li>
  );
}

type PlanNutrition = NonNullable<PlanRow["content"]>["nutrition"];

function NutritionCard({
  nutrition,
  plan,
  adaptedReason,
}: {
  nutrition: NonNullable<ReturnType<typeof effectiveNutrition>>;
  plan: PlanNutrition;
  adaptedReason: string | null;
}) {
  const kcalP = nutrition.protein_g * 4;
  const kcalF = nutrition.fat_g * 9;
  const kcalC = nutrition.carbs_g * 4;
  const total = kcalP + kcalF + kcalC || 1;
  const macros = [
    { label: "Белок", g: nutrition.protein_g, share: kcalP / total, color: "var(--accent)" },
    { label: "Жиры", g: nutrition.fat_g, share: kcalF / total, color: "var(--warning)" },
    { label: "Углеводы", g: nutrition.carbs_g, share: kcalC / total, color: "var(--good)" },
  ];
  return (
    <Card
      title="Питание"
      action={
        <Link href="/food" className="text-sm text-accent-ink">
          Дневник →
        </Link>
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="tabular text-3xl font-semibold">{fmt(nutrition.kcal)}</span>
        <span className="text-ink-2">ккал в день</span>
      </div>
      {nutrition.adapted && adaptedReason && <p className="mt-1 text-xs text-accent-ink">{adaptedReason}</p>}
      <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={macros.map((m) => `${m.label} ${m.g} г`).join(", ")}>
        {macros.map((m) => (
          <div key={m.label} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${m.share * 100}%`, background: m.color }} />
        ))}
      </div>
      <ul className="mt-2 grid grid-cols-3 gap-2 text-sm">
        {macros.map((m) => (
          <li key={m.label}>
            <span className="flex items-center gap-1.5 text-xs text-ink-2">
              <span aria-hidden className="size-2 rounded-full" style={{ background: m.color }} />
              {m.label}
            </span>
            <span className="tabular font-semibold">{m.g} г</span>
          </li>
        ))}
      </ul>
      {plan.summary && <p className="mt-3 text-sm leading-relaxed">{plan.summary}</p>}

      {plan.meals.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl bg-surface-2">
          {mealsInDayOrder(plan.meals).map((m, i) => (
            <li key={i} className="px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">
                  {m.time && <span className="tabular mr-2 text-ink-2">{m.time}</span>}
                  {m.name}
                </span>
                <span className="tabular shrink-0 text-sm text-ink-2">
                  {fmt(m.kcal)} ккал · {m.protein_g} г белка
                </span>
              </div>
              {m.ideas && <p className="mt-0.5 text-sm text-ink-2">{m.ideas}</p>}
            </li>
          ))}
        </ul>
      )}

      {plan.sample_days.length > 0 && (
        <div className="mt-3 space-y-2">
          {plan.sample_days.map((d, i) => (
            <details key={i} className="group rounded-xl border border-line">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium">
                {d.title || `Пример меню ${i + 1}`}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3 transition group-open:rotate-90" />
              </summary>
              <ul className="space-y-2 px-3 pb-3 text-sm">
                {d.items.map((it, j) => (
                  <li key={j}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium uppercase tracking-wide text-ink-2">{it.meal}</span>
                      <span className="tabular text-xs text-ink-2">
                        {fmt(it.kcal)} ккал · {it.protein_g} г белка
                      </span>
                    </div>
                    <p>{it.text}</p>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}

      {plan.rules.length > 0 && <ListBlock title="Правила" items={plan.rules} mark="•" />}
      {plan.swaps.length > 0 && (
        <div className="mt-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-ink-2">Полезные замены</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {plan.swaps.map((s, i) => (
              <li key={i}>
                <span className="text-ink-2">{s.from}</span> → <span className="font-medium">{s.to}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function PlanIntro({ aiReady }: { aiReady: boolean }) {
  return (
    <Card>
      <p className="text-3xl" aria-hidden>
        🎯
      </p>
      <h2 className="mt-2 text-lg font-semibold">Персональный план под вашу цель</h2>
      <p className="mt-1 text-[15px] leading-relaxed text-ink-2">
        Ответьте на несколько вопросов — Claude составит план тренировок на 4 недели и питание с меню, а приложение будет подстраивать его каждую неделю по вашим часам, весу и оценкам.
      </p>
      <ul className="mt-3 space-y-1.5 text-sm">
        <li>🏋️ Тренировки на ваши дни, место и время, с упражнениями и пульсом</li>
        <li>🍽️ Калории, белки, жиры и углеводы, рассчитанные под цель, и примеры меню</li>
        <li>📈 Каждый понедельник — итоги недели и подстройка плана</li>
        <li>🧠 Личные закономерности из ваших данных</li>
      </ul>
      {aiReady ? (
        <Link href="/plan/new" className={`${buttonClass("primary")} mt-4 w-full`}>
          Составить план
        </Link>
      ) : (
        <div className="mt-4">
          <Notice tone="warn">Claude пока не подключён: нужен ANTHROPIC_API_KEY в настройках Vercel.</Notice>
        </div>
      )}
    </Card>
  );
}

/** Meals in the order of the day, when every meal has a clock time ("8:00", "13.30"). */
function mealsInDayOrder<T extends { time: string }>(meals: T[]): T[] {
  const minutes = (t: string) => {
    const m = /(\d{1,2})[:.](\d{2})/.exec(t);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  if (meals.some((m) => minutes(m.time) == null)) return meals;
  return [...meals].sort((a, b) => minutes(a.time)! - minutes(b.time)!);
}
