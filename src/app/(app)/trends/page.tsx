import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { loadActivities, loadDays, type DayRecord } from "@/lib/data/days";
import { activityLoad } from "@/lib/metrics/load";
import { rollingBand } from "@/lib/metrics/baseline";
import { addDays, dateRange, formatMinutes, shortDateRu } from "@/lib/utils/dates";
import { fmt, mean, round } from "@/lib/utils/num";
import { Card, PageHeader, PageSkeleton } from "@/components/ui";
import { ColumnChart, LineBandChart, type SeriesPoint } from "@/components/charts";
import { METRIC_COLORS as M } from "@/lib/metric-colors";
import type { Targets } from "@/lib/learning/targets";

export const metadata: Metadata = { title: "Тренды" };

const RANGES = [7, 28, 90] as const;
type Range = (typeof RANGES)[number];

export default function TrendsPage({ searchParams }: PageProps<"/trends">) {
  return (
    <>
      <PageHeader title="Тренды" subtitle="Полоса на графиках: ваша норма за предыдущие 28 дней" />
      <Suspense fallback={<PageSkeleton />}>
        <Trends searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function RangePicker({ value }: { value: Range }) {
  return (
    <nav aria-label="Период" className="mb-4 inline-flex rounded-2xl border border-line bg-surface-2 p-1 lg:mb-5">
      {RANGES.map((r) => (
        <Link
          key={r}
          href={`/trends?range=${r}`}
          aria-current={r === value ? "page" : undefined}
          className={clsx("rounded-xl px-4 py-2 text-sm font-semibold transition-colors", r === value ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink")}
        >
          {r} дней
        </Link>
      ))}
    </nav>
  );
}

function series(days: DayRecord[], dates: string[], pick: (d: DayRecord) => number | null | undefined, band?: { minSd: number }): SeriesPoint[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  // Bands use every day loaded (including the 28 days before the range).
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

function avgOf(points: SeriesPoint[]) {
  return mean(points.map((p) => p.value).filter((v): v is number => v != null));
}

function Delta({ now, prev, goodWhenUp, unit = "", digits = 0 }: { now: number | null; prev: number | null; goodWhenUp: boolean; unit?: string; digits?: number }) {
  if (now == null || prev == null) return null;
  const diff = round(now - prev, digits);
  if (diff === 0) return <span className="text-xs text-ink-2">как и раньше</span>;
  const good = diff > 0 === goodWhenUp;
  return (
    <span className={clsx("text-xs", good ? "text-good-ink" : "text-critical-ink")}>
      {diff > 0 ? "▲" : "▼"} {Math.abs(diff)}
      {unit} к прошлому периоду
    </span>
  );
}

function DataTable({ rows, columns }: { rows: string[]; columns: Array<{ title: string; values: Map<string, string> }> }) {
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
            {[...rows].reverse().map((r) => (
              <tr key={r} className="border-t border-line">
                <td className="py-1 pr-3">{shortDateRu(r)}</td>
                {columns.map((c) => (
                  <td key={c.title} className="py-1 pr-3">
                    {c.values.get(r) ?? "—"}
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

async function Trends({ searchParams }: { searchParams: PageProps<"/trends">["searchParams"] }) {
  const { supabase, userId, today } = await requireUser();
  const sp = await searchParams;
  const range: Range = RANGES.includes(Number(sp.range) as Range) ? (Number(sp.range) as Range) : 28;
  const start = addDays(today, -(range - 1));
  const prevStart = addDays(start, -range);
  const historyStart = addDays(start, -28);
  const loadFrom = prevStart < historyStart ? prevStart : historyStart;

  const [days, activities, scoresRes, learnRes] = await Promise.all([
    loadDays(supabase, userId, loadFrom, today),
    loadActivities(supabase, userId, loadFrom, today),
    supabase.from("daily_scores").select("date, readiness").eq("user_id", userId).gte("date", prevStart).lte("date", today),
    supabase.from("learning").select("targets").eq("user_id", userId).maybeSingle(),
  ]);

  const dates = dateRange(start, today);
  const prevDates = dateRange(prevStart, addDays(start, -1));
  if (days.length === 0) {
    return (
      <>
        <RangePicker value={range} />
        <Card>
          <p className="text-sm text-ink-2">Данных пока нет. Подключите часы (Apple Watch или Garmin) в настройках, и скоро здесь появятся графики.</p>
        </Card>
      </>
    );
  }

  const scoreMap = new Map((scoresRes.data ?? []).map((s) => [s.date as string, s.readiness as number | null]));
  const readiness: SeriesPoint[] = dates.map((date) => ({ date, value: scoreMap.get(date) ?? null }));
  const prevReadiness = prevDates.map((date) => ({ date, value: scoreMap.get(date) ?? null }));

  const hrv = series(days, dates, (d) => d.hrv_ms, { minSd: 3 });
  const rhr = series(days, dates, (d) => d.resting_hr, { minSd: 1.5 });
  const sleep = series(days, dates, (d) => d.sleep?.total_min);
  const steps = series(days, dates, (d) => d.steps);
  const stress = series(days, dates, (d) => d.stress_avg, { minSd: 3 });
  const bb = series(days, dates, (d) => d.body_battery_wake, { minSd: 5 });
  const prev = {
    hrv: avgOf(series(days, prevDates, (d) => d.hrv_ms)),
    rhr: avgOf(series(days, prevDates, (d) => d.resting_hr)),
    sleep: avgOf(series(days, prevDates, (d) => d.sleep?.total_min)),
    steps: avgOf(series(days, prevDates, (d) => d.steps)),
    readiness: avgOf(prevReadiness),
  };

  const loadByDate = new Map<string, number>();
  for (const a of activities) loadByDate.set(a.local_date, (loadByDate.get(a.local_date) ?? 0) + activityLoad(a));
  const load: SeriesPoint[] = dates.map((date) => ({ date, value: loadByDate.has(date) ? Math.round(loadByDate.get(date)!) : 0 }));
  const workouts = activities.filter((a) => a.local_date >= start);
  const prevWorkouts = activities.filter((a) => a.local_date >= prevStart && a.local_date < start);

  const sleepNeed = mean(days.filter((d) => d.date >= start).map((d) => d.sleep?.need_min).filter((v): v is number => v != null));
  // The app's own (adaptive) step goal, the same one points and «Сегодня» use; the watch's goal otherwise.
  const stepGoal = (learnRes.data?.targets as Targets | undefined)?.steps?.value ?? days.find((d) => d.date === today)?.step_goal ?? days.at(-1)?.step_goal ?? null;

  const avg = {
    readiness: avgOf(readiness),
    hrv: avgOf(hrv),
    rhr: avgOf(rhr),
    sleep: avgOf(sleep),
    steps: avgOf(steps),
  };

  return (
    <>
      <RangePicker value={range} />
      <div className="space-y-4 lg:space-y-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 lg:gap-3">
          <Tile color={M.readiness} label="Готовность, среднее" value={fmt(avg.readiness)} delta={<Delta now={avg.readiness} prev={prev.readiness} goodWhenUp />} />
          <Tile color={M.sleep} label="Сон, среднее" value={formatMinutes(avg.sleep)} delta={<Delta now={avg.sleep} prev={prev.sleep} goodWhenUp unit=" мин" />} />
          <Tile color={M.hrv} label="HRV, среднее" value={avg.hrv != null ? `${fmt(avg.hrv)} мс` : "—"} delta={<Delta now={avg.hrv} prev={prev.hrv} goodWhenUp unit=" мс" />} />
          <Tile color={M.heart} label="Пульс покоя, среднее" value={avg.rhr != null ? `${fmt(avg.rhr)} уд/мин` : "—"} delta={<Delta now={avg.rhr} prev={prev.rhr} goodWhenUp={false} />} />
          <Tile color={M.steps} label="Шаги в день" value={fmt(avg.steps)} delta={<Delta now={avg.steps} prev={prev.steps} goodWhenUp />} />
          <Tile color={M.train} label="Тренировок" value={String(workouts.length)} delta={<Delta now={workouts.length} prev={prevWorkouts.length} goodWhenUp />} />
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card title={<ChartTitle color={M.readiness}>{"Готовность, баллы"}</ChartTitle>}>
          <LineBandChart color={M.readiness} data={readiness} domain={[0, 100]} label="Готовность по дням" />
          <DataTable rows={dates} columns={[{ title: "Готовность", values: toMap(readiness, (v) => String(v)) }]} />
        </Card>

        <Card title={<ChartTitle color={M.hrv}>{"Вариабельность пульса (HRV) за ночь, мс"}</ChartTitle>}>
          <LineBandChart color={M.hrv} data={hrv} unit="мс" label="HRV по ночам" />
          <DataTable rows={dates} columns={[{ title: "HRV, мс", values: toMap(hrv, (v) => String(Math.round(v))) }]} />
        </Card>

        <Card title={<ChartTitle color={M.heart}>{"Пульс покоя, уд/мин"}</ChartTitle>}>
          <LineBandChart color={M.heart} data={rhr} unit="уд/мин" label="Пульс покоя по дням" />
          <DataTable rows={dates} columns={[{ title: "Пульс покоя", values: toMap(rhr, (v) => String(v)) }]} />
        </Card>

        <Card title={<ChartTitle color={M.sleep}>{"Сон за ночь, часы"}</ChartTitle>}>
          <ColumnChart
            color={M.sleep}
            data={sleep}
            kind="minutes"
            scale={60}
            reference={sleepNeed != null ? Math.round(sleepNeed) : null}
            referenceLabel={sleepNeed != null ? `нужно ${formatMinutes(sleepNeed)}` : undefined}
            label="Продолжительность сна по ночам"
          />
          <DataTable rows={dates} columns={[{ title: "Сон", values: toMap(sleep, (v) => formatMinutes(v)) }]} />
        </Card>

        <Card title={<ChartTitle color={M.steps}>{"Шаги за день"}</ChartTitle>}>
          <ColumnChart color={M.steps} data={steps} reference={stepGoal} referenceLabel={stepGoal ? `цель ${fmt(stepGoal)}` : undefined} label="Шаги по дням" />
          <DataTable rows={dates} columns={[{ title: "Шаги", values: toMap(steps, (v) => fmt(v)) }]} />
        </Card>

        <Card title={<ChartTitle color={M.train}>{"Тренировочная нагрузка за день"}</ChartTitle>}>
          <ColumnChart color={M.train} data={load} label="Нагрузка тренировок по дням" />
          <p className="mt-2 text-xs text-ink-2">Нагрузка Garmin (EPOC), а если её нет, то по пульсовым зонам и длительности.</p>
          <DataTable
            rows={dates}
            columns={[
              { title: "Нагрузка", values: toMap(load.filter((p) => (p.value ?? 0) > 0), (v) => String(v)) },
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
            ]}
          />
        </Card>

        <Card title={<ChartTitle color={M.battery}>{"Body Battery утром"}</ChartTitle>}>
          <LineBandChart color={M.battery} data={bb} domain={[0, 100]} label="Body Battery утром по дням" />
          <DataTable rows={dates} columns={[{ title: "Body Battery", values: toMap(bb, (v) => String(v)) }]} />
        </Card>

        <Card title={<ChartTitle color={M.stress}>{"Средний стресс за день"}</ChartTitle>}>
          <LineBandChart color={M.stress} data={stress} domain={[0, 100]} label="Средний стресс по дням" />
          <DataTable rows={dates} columns={[{ title: "Стресс", values: toMap(stress, (v) => String(v)) }]} />
        </Card>
        </div>
      </div>
    </>
  );
}

function Tile({ label, value, delta, color }: { label: string; value: string; delta?: React.ReactNode; color: string }) {
  return (
    <div className="card rounded-2xl px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="truncate">{label}</span>
      </div>
      <div className="tabular mt-1 text-xl font-bold tracking-tight">{value}</div>
      <div className="mt-0.5 min-h-4">{delta}</div>
    </div>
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
