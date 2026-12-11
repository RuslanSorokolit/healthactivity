import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronRight, Hourglass, Sparkles } from "lucide-react";
import { buttonClass } from "@/components/button-class";
import { requireUser } from "@/lib/auth";
import { dailyWeights, loadActivities, loadDays, loadWeights, pageAll, type DayRecord } from "@/lib/data/days";
import { activityLoad } from "@/lib/metrics/load";
import { rollingBand } from "@/lib/metrics/baseline";
import { smoothed } from "@/lib/metrics/weight";
import { addDays, dateRange, formatMinutes, shortDateRu } from "@/lib/utils/dates";
import { fmt, mean, round } from "@/lib/utils/num";
import { photoUrl } from "@/lib/photos";
import { Card, PageHeader, PageSkeleton } from "@/components/ui";
import { ColumnChart, LineBandChart, type SeriesPoint } from "@/components/charts";
import { BeforeAfter, type ComparePhoto } from "@/components/before-after";
import { METRIC_COLORS as M } from "@/lib/metric-colors";
import type { Targets } from "@/lib/learning/targets";
import { PERIOD_KEYS, PERIOD_LABELS, aggregate, parsePeriod, periodFor, spans, valuesIn, windowLabel, type Period, type PeriodKey, type Window } from "@/lib/trends/periods";
import { change, comparisonFor, verdict, weightGoodWhenUp, type Change, type MetricKey, type Tone } from "@/lib/trends/summary";

export const metadata: Metadata = { title: "Тренды" };

export default function TrendsPage({ searchParams }: PageProps<"/trends">) {
  return (
    <>
      <PageHeader
        title="Тренды"
        subtitle="Как меняются вес, сон, пульс и активность"
        action={
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Link href="/insights" className={`${buttonClass("secondary")} min-h-10 shrink-0 px-3 text-sm`}>
              <Sparkles aria-hidden className="size-4" />
              Итоги недели
            </Link>
            <Link href="/age" className={`${buttonClass("secondary")} min-h-10 shrink-0 px-3 text-sm`}>
              <Hourglass aria-hidden className="size-4" />
              Возраст тела
            </Link>
          </div>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Trends searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const HINTS: Record<PeriodKey, string> = {
  week: "По дням. Серая полоса: ваша норма за прошлые 28 дней.",
  month: "По дням. Серая полоса: ваша норма за прошлые 28 дней.",
  quarter: "По неделям: среднее за день.",
  year: "По месяцам: среднее за день.",
};

function PeriodPicker({ value }: { value: PeriodKey }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 lg:mb-5">
      <nav aria-label="Период" className="inline-flex rounded-2xl border border-line bg-surface-2 p-1">
        {PERIOD_KEYS.map((k) => (
          <Link
            key={k}
            href={`/trends?period=${k}`}
            aria-current={k === value ? "page" : undefined}
            className={clsx(
              "whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition-colors min-[400px]:px-4",
              k === value ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink",
            )}
          >
            {PERIOD_LABELS[k]}
          </Link>
        ))}
      </nav>
      <p className="text-xs text-ink-2">{HINTS[value]}</p>
    </div>
  );
}

/** Day by day, with the personal norm band worked out from every loaded day (including the 28 before). */
function daySeries(days: DayRecord[], dates: string[], pick: (d: DayRecord) => number | null | undefined, band?: { minSd: number }): SeriesPoint[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const allDates = days.map((d) => d.date);
  const values = allDates.map((dt) => {
    const v = pick(byDate.get(dt)!);
    return v == null ? null : Number(v);
  });
  const bands = band ? rollingBand(values, 28, band.minSd) : [];
  const bandByDate = new Map(allDates.map((dt, i) => [dt, bands[i] ?? null]));
  return dates.map((date) => {
    const d = byDate.get(date);
    const v = d ? pick(d) : null;
    const b = bandByDate.get(date);
    return { date, value: v == null ? null : Number(v), low: b?.low ?? null, high: b?.high ?? null };
  });
}

const hasLine = (pts: SeriesPoint[]) => pts.some((p) => p.value != null);
const hasBars = (pts: SeriesPoint[]) => pts.some((p) => (p.value ?? 0) > 0);

function DataTable({ points, columns }: { points: SeriesPoint[]; columns: Array<{ title: string; values: Map<string, string> }> }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-ink-2">Таблица</summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <table className="tabular w-full text-left text-xs">
          <thead className="sticky top-0 bg-surface-2 text-ink-2">
            <tr>
              <th className="py-1 pr-3 font-normal">Дата</th>
              {columns.map((c) => (
                <th key={c.title} className="py-1 pr-3 font-normal">
                  {c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map((p) => (
              <tr key={p.date} className="border-t border-line">
                <td className="py-1 pr-3">{p.label ?? shortDateRu(p.date)}</td>
                {columns.map((c) => (
                  <td key={c.title} className="py-1 pr-3">
                    {c.values.get(p.date) ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function toMap(points: SeriesPoint[], f: (v: number) => string) {
  return new Map(points.filter((p) => p.value != null).map((p) => [p.date, f(p.value!)]));
}

const kg = (v: number) => `${fmt(round(v, 1), 1)} кг`;

async function Trends({ searchParams }: { searchParams: PageProps<"/trends">["searchParams"] }) {
  const { supabase, userId, today } = await requireUser();
  const sp = await searchParams;
  const key = parsePeriod(sp.period, sp.range);
  const period = periodFor(key, today);
  // Load the earlier stretch (for "compared with") and 28 days before day-by-day charts (for the norm band).
  const loadFrom = [period.prev?.from ?? period.start, period.bucket === "day" ? addDays(period.start, -28) : period.start].sort()[0];

  const [days, activities, scores, learnRes, weights, goalRes, photosRes] = await Promise.all([
    loadDays(supabase, userId, loadFrom, today),
    loadActivities(supabase, userId, loadFrom, today),
    pageAll<{ date: string; readiness: number | null }>("daily_scores", (a, b) =>
      supabase.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", loadFrom).lte("date", today).order("date").range(a, b),
    ),
    supabase.from("learning").select("targets").eq("user_id", userId).maybeSingle(),
    // Two extra months so the smoothed weight has settled by the first day shown.
    loadWeights(supabase, userId, addDays(loadFrom, -60), today),
    supabase.from("goals").select("target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
    supabase.from("body_photos").select("id, taken_on, path, weight_kg").eq("user_id", userId).order("taken_on").order("created_at").limit(200),
  ]);

  const byDate = new Map(days.map((d) => [d.date, d]));
  const scoreMap = new Map(scores.map((s) => [s.date, s.readiness]));
  const smoothAt = new Map(smoothed(dailyWeights(weights)).map((p) => [p.date, p.weight_kg]));
  const photos: ComparePhoto[] = (photosRes.data ?? []).map((p) => ({
    id: p.id,
    url: photoUrl(p.path),
    taken_on: p.taken_on,
    weight_kg: p.weight_kg != null ? Number(p.weight_kg) : null,
  }));
  const goalKg = goalRes.data ? Number(goalRes.data.target_value) : null;

  if (days.length === 0 && weights.length === 0 && photos.length < 2) {
    return (
      <>
        <PeriodPicker value={key} />
        <Card>
          <p className="text-sm text-ink-2">Данных пока нет. Подключите часы в настройках или запишите вес, и скоро здесь появятся графики.</p>
        </Card>
      </>
    );
  }

  const dates = dateRange(period.start, today);
  const periodSpans = spans(period);
  const dayValue = (pick: (d: DayRecord) => number | null | undefined) => (date: string) => {
    const d = byDate.get(date);
    const v = d ? pick(d) : null;
    return v == null ? null : Number(v);
  };
  /** Day by day for a week or a month; averages per week or month for longer periods. */
  const build = (pick: (d: DayRecord) => number | null | undefined, band?: { minSd: number }): SeriesPoint[] =>
    period.bucket === "day" ? daySeries(days, dates, pick, band) : aggregate(periodSpans, dayValue(pick));
  const buildFrom = (valueOf: (date: string) => number | null | undefined): SeriesPoint[] =>
    period.bucket === "day" ? dates.map((date) => ({ date, value: valueOf(date) ?? null })) : aggregate(periodSpans, valueOf);

  const loadByDate = new Map<string, number>();
  for (const a of activities) loadByDate.set(a.local_date, (loadByDate.get(a.local_date) ?? 0) + activityLoad(a));

  const weight = buildFrom((date) => smoothAt.get(date));
  const readiness = buildFrom((date) => scoreMap.get(date));
  const sleep = build((d) => d.sleep?.total_min);
  const rhr = build((d) => d.resting_hr, { minSd: 1.5 });
  const hrv = build((d) => d.hrv_ms, { minSd: 3 });
  const steps = build((d) => d.steps);
  // A day with tracker data and no workout is a real zero.
  const load = build((d) => Math.round(loadByDate.get(d.date) ?? 0));
  const bb = build((d) => d.body_battery_wake, { minSd: 5 });
  const stress = build((d) => d.stress_avg, { minSd: 3 });
  const workouts = activities.filter((a) => a.local_date >= period.start);

  const sleepNeed = mean(days.filter((d) => d.date >= period.start).map((d) => d.sleep?.need_min).filter((v): v is number => v != null));
  // The app's own (adaptive) step goal, the same one points and «Сегодня» use; the watch's goal otherwise.
  const stepGoal = (learnRes.data?.targets as Targets | undefined)?.steps?.value ?? byDate.get(today)?.step_goal ?? days.at(-1)?.step_goal ?? null;

  const anyChart = [weight, readiness, sleep, rhr, hrv].some(hasLine) || hasBars(steps) || hasBars(load) || photos.length >= 2;

  return (
    <>
      <PeriodPicker value={key} />
      <div className="space-y-4 lg:space-y-5">
        <Summary period={period} days={days} scoreMap={scoreMap} smoothAt={smoothAt} activities={activities} goalKg={goalKg} />

        {!anyChart && (
          <Card>
            <p className="text-sm text-ink-2">За этот период графиков пока нет. Выберите период подлиннее или загляните через пару дней.</p>
          </Card>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
          {weight.filter((p) => p.value != null).length >= 2 && (
            <Card title={<ChartTitle color={M.weight}>{"Вес, кг"}</ChartTitle>} action={<MoreLink href="/body">Записать</MoreLink>}>
              <LineBandChart
                color={M.weight}
                data={weight}
                kind="decimal"
                unit="кг"
                minSpan={3}
                label="Вес, сглаженный тренд"
                reference={goalKg}
                referenceLabel={goalKg != null ? `цель ${kg(goalKg)}` : undefined}
              />
              <p className="mt-2 text-xs text-ink-2">Линия сглажена: дневные колебания воды до 1–2 кг на ней не видны.</p>
            </Card>
          )}

          {photos.length >= 2 && (
            <Card title={<ChartTitle color={M.weight}>{"Фото «до и после»"}</ChartTitle>} action={<MoreLink href="/body">Все фото</MoreLink>}>
              <BeforeAfter before={photos[0]} after={photos.at(-1)!} />
            </Card>
          )}

          {hasBars(sleep) && (
            <Card title={<ChartTitle color={M.sleep}>{"Сон за ночь, часы"}</ChartTitle>}>
              <ColumnChart
                color={M.sleep}
                data={sleep}
                kind="minutes"
                scale={60}
                reference={sleepNeed != null ? Math.round(sleepNeed) : null}
                referenceLabel={sleepNeed != null ? `нужно ${formatMinutes(sleepNeed)}` : undefined}
                label="Продолжительность сна"
              />
              <DataTable points={sleep} columns={[{ title: "Сон", values: toMap(sleep, (v) => formatMinutes(v)) }]} />
            </Card>
          )}

          {hasLine(rhr) && (
            <Card title={<ChartTitle color={M.heart}>{"Пульс покоя, уд/мин"}</ChartTitle>}>
              <LineBandChart color={M.heart} data={rhr} unit="уд/мин" minSpan={6} label="Пульс покоя" />
              <DataTable points={rhr} columns={[{ title: "Пульс покоя", values: toMap(rhr, (v) => fmt(v)) }]} />
            </Card>
          )}

          {hasLine(hrv) && (
            <Card title={<ChartTitle color={M.hrv}>{"Вариабельность пульса (HRV) за ночь, мс"}</ChartTitle>}>
              <LineBandChart color={M.hrv} data={hrv} unit="мс" minSpan={10} label="HRV по ночам" />
              <DataTable points={hrv} columns={[{ title: "HRV, мс", values: toMap(hrv, (v) => fmt(v)) }]} />
            </Card>
          )}

          {hasLine(readiness) && (
            <Card title={<ChartTitle color={M.readiness}>{"Готовность, баллы"}</ChartTitle>}>
              <LineBandChart color={M.readiness} data={readiness} domain={[0, 100]} label="Готовность" />
              <DataTable points={readiness} columns={[{ title: "Готовность", values: toMap(readiness, (v) => fmt(v)) }]} />
            </Card>
          )}

          {hasBars(steps) && (
            <Card title={<ChartTitle color={M.steps}>{"Шаги за день"}</ChartTitle>}>
              <ColumnChart color={M.steps} data={steps} reference={stepGoal} referenceLabel={stepGoal ? `цель ${fmt(stepGoal)}` : undefined} label="Шаги" />
              <DataTable points={steps} columns={[{ title: "Шаги", values: toMap(steps, (v) => fmt(v)) }]} />
            </Card>
          )}

          {hasBars(load) && (
            <Card title={<ChartTitle color={M.train}>{"Тренировочная нагрузка за день"}</ChartTitle>}>
              <ColumnChart color={M.train} data={load} label="Нагрузка тренировок" />
              <p className="mt-2 text-xs text-ink-2">Нагрузка Garmin (EPOC), а если её нет, то по пульсовым зонам и длительности.</p>
              <DataTable
                points={load}
                columns={[
                  { title: "Нагрузка", values: toMap(load.filter((p) => (p.value ?? 0) > 0), (v) => fmt(v)) },
                  ...(period.bucket === "day"
                    ? [
                        {
                          title: "Тренировки",
                          values: new Map(
                            dates.map((d) => [
                              d,
                              workouts
                                .filter((a) => a.local_date === d)
                                .map((a) => a.name ?? a.type)
                                .join(", ") || "—",
                            ]),
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
          )}

          {hasLine(bb) && (
            <Card title={<ChartTitle color={M.battery}>{"Body Battery утром"}</ChartTitle>}>
              <LineBandChart color={M.battery} data={bb} domain={[0, 100]} label="Body Battery утром" />
              <DataTable points={bb} columns={[{ title: "Body Battery", values: toMap(bb, (v) => fmt(v)) }]} />
            </Card>
          )}

          {hasLine(stress) && (
            <Card title={<ChartTitle color={M.stress}>{"Средний стресс за день"}</ChartTitle>}>
              <LineBandChart color={M.stress} data={stress} domain={[0, 100]} label="Средний стресс" />
              <DataTable points={stress} columns={[{ title: "Стресс", values: toMap(stress, (v) => fmt(v)) }]} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

const EYEBROW: Record<PeriodKey, string> = { week: "Итог недели", month: "Итог месяца", quarter: "Итог 3 месяцев", year: "Итог года" };

/** "This week against last week": the main numbers, how they moved, and one sentence about it. */
function Summary({
  period,
  days,
  scoreMap,
  smoothAt,
  activities,
  goalKg,
}: {
  period: Period;
  days: DayRecord[];
  scoreMap: Map<string, number | null>;
  smoothAt: Map<string, number>;
  activities: Array<{ local_date: string }>;
  goalKg: number | null;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const hasData = (d: DayRecord | undefined) => Boolean(d && (d.steps != null || d.resting_hr != null || d.sleep?.total_min != null || d.hrv_ms != null));
  const firstData = days.find((d) => d.date >= period.start && hasData(d))?.date ?? null;
  const cmp = comparisonFor(period, firstData);
  const covered = (w: Window) => valuesIn(w, (date) => (hasData(byDate.get(date)) ? 1 : null)).length >= cmp.minDays;
  const fair = cmp.prev != null && covered(cmp.now) && covered(cmp.prev);

  const pick = (f: (d: DayRecord) => number | null | undefined) => (date: string) => {
    const d = byDate.get(date);
    return d ? f(d) : null;
  };
  const avg = (w: Window | null, valueOf: (date: string) => number | null | undefined) => (w ? mean(valuesIn(w, valueOf)) : null);
  const both = (key: MetricKey, valueOf: (date: string) => number | null | undefined) => change(key, avg(cmp.now, valueOf), fair ? avg(cmp.prev, valueOf) : null);
  const count = (w: Window | null) => (w ? activities.filter((a) => a.local_date >= w.from && a.local_date <= w.to).length : null);
  const lastWeight = (w: Window | null) => {
    if (!w) return null;
    let v: number | null = null;
    for (const [date, kgv] of smoothAt) if (date >= w.from && date <= w.to) v = kgv;
    return v;
  };

  const nowWeight = lastWeight(cmp.now);
  const nowWorkouts = count(cmp.now) ?? 0;
  const rows: Array<{ key: MetricKey; label: string; color: string; change: Change; value: (v: number) => string; diff: (d: number) => string }> = [
    {
      key: "weight",
      label: "Вес",
      color: M.weight,
      change: change("weight", nowWeight, lastWeight(cmp.prev), weightGoodWhenUp(goalKg, nowWeight)),
      value: kg,
      diff: (d) => `${fmt(Math.abs(round(d, 1)), 1)} кг`,
    },
    { key: "sleep", label: "Сон", color: M.sleep, change: both("sleep", pick((d) => d.sleep?.total_min)), value: (v) => formatMinutes(v), diff: (d) => formatMinutes(Math.abs(d)) },
    { key: "rhr", label: "Пульс покоя", color: M.heart, change: both("rhr", pick((d) => d.resting_hr)), value: (v) => `${fmt(v)} уд/мин`, diff: (d) => fmt(Math.abs(d), 1) },
    { key: "hrv", label: "HRV", color: M.hrv, change: both("hrv", pick((d) => d.hrv_ms)), value: (v) => `${fmt(v)} мс`, diff: (d) => `${fmt(Math.abs(d))} мс` },
    { key: "readiness", label: "Готовность", color: M.readiness, change: both("readiness", (date) => scoreMap.get(date)), value: (v) => fmt(v), diff: (d) => fmt(Math.abs(d)) },
    { key: "steps", label: "Шаги в день", color: M.steps, change: both("steps", pick((d) => d.steps)), value: (v) => fmt(v), diff: (d) => fmt(Math.abs(d)) },
    {
      key: "workouts",
      label: "Тренировки",
      color: M.train,
      // Zero workouts only means something when the tracker was on.
      change: change("workouts", nowWorkouts > 0 || covered(cmp.now) ? nowWorkouts : null, fair ? count(cmp.prev) : null),
      value: (v) => fmt(v),
      diff: (d) => fmt(Math.abs(d)),
    },
  ];
  const shown = rows.filter((r) => r.change.now != null);
  if (shown.length === 0) return null;

  return (
    <Card eyebrow={EYEBROW[period.key]}>
      <p className="text-[17px] font-semibold leading-snug">{verdict(shown.map((r) => r.change), fair ? cmp : { ...cmp, prev: null }, period.key)}</p>
      <p className="mt-1 text-xs text-ink-2">
        {period.key === "year" ? "Последние 30 дней" : windowLabel(cmp.now)}
        {fair && cmp.prev ? ` в сравнении с ${period.key === "year" ? `первыми 30 днями (${windowLabel(cmp.prev)})` : windowLabel(cmp.prev)}` : ""}
      </p>
      {/* A compact list on phones, tiles from tablets up. */}
      <ul className="mt-2 divide-y divide-line sm:mt-3 sm:grid sm:grid-cols-3 sm:gap-2 sm:divide-y-0 lg:grid-cols-4 xl:grid-cols-7">
        {shown.map((r) => (
          <li key={r.key} className="flex min-w-0 items-center justify-between gap-3 py-2.5 sm:block sm:rounded-2xl sm:border sm:border-line sm:bg-surface-2 sm:px-3 sm:py-2.5">
            <div className="flex items-start gap-1.5 text-sm font-medium leading-snug text-ink-2 sm:text-xs">
              <span aria-hidden className="mt-[6px] size-1.5 shrink-0 rounded-full sm:mt-[5px]" style={{ background: r.color }} />
              <span className="min-w-0 break-words">{r.label}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:block">
              <div className="tabular text-[15px] font-bold leading-tight tracking-tight sm:mt-1 sm:text-lg">{r.value(r.change.now!)}</div>
              <ChangeChip change={r.change} text={r.change.diff != null ? r.diff(r.change.diff) : ""} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const TONE_CLASS: Record<Tone, string> = {
  good: "bg-good/15 text-good-ink",
  bad: "bg-critical/15 text-critical-ink",
  same: "bg-white/[0.06] text-ink-2",
  neutral: "bg-white/[0.06] text-ink",
};

function ChangeChip({ change: c, text }: { change: Change; text: string }) {
  if (c.tone == null || c.diff == null) return <div className="hidden min-h-5 sm:mt-1 sm:block" />;
  const label = c.tone === "same" ? "как было" : `${c.diff > 0 ? "▲" : "▼"} ${text}`;
  const sr = c.tone === "good" ? "лучше" : c.tone === "bad" ? "хуже" : c.tone === "same" ? "без изменений" : "изменилось";
  return (
    <div className="sm:mt-1 sm:min-h-5">
      <span className={clsx("tabular inline-block whitespace-nowrap rounded-full px-1.5 py-[3px] text-[11px] font-semibold leading-none", TONE_CLASS[c.tone])}>
        {label}
        <span className="sr-only"> ({sr})</span>
      </span>
    </div>
  );
}

function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-0.5 whitespace-nowrap pt-0.5 text-xs font-semibold text-accent-ink hover:underline">
      {children}
      <ChevronRight aria-hidden className="size-3.5" />
    </Link>
  );
}

function ChartTitle({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: color, boxShadow: `0 0 10px ${color}` }} />
      {children}
    </span>
  );
}
