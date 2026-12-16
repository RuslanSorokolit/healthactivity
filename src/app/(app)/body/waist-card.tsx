import clsx from "clsx";
import { Card } from "@/components/ui";
import { LineBandChart } from "@/components/charts";
import { METRIC_COLORS } from "@/lib/metric-colors";
import { addDays, dateRange, formatDayRu } from "@/lib/utils/dates";
import { round } from "@/lib/utils/num";
import { dailyWaist, waistDue, waistGauge, waistNorm, type WaistPoint } from "@/lib/body/waist";
import { RangeBar, TONE_TEXT, lowerIsBetterTrend } from "./composition-card";
import { DeleteWaistButton, WaistForm } from "./body-client";

const fmt = (v: number) => round(v, 1).toString().replace(".", ",");

const HOW_TO = "Утром, до еды, стоя. Сантиметр — на уровне пупка, ровно по кругу, на спокойном выдохе, живот не втягивать.";

/**
 * «Талия»: the most reliable home measure of visceral fat. Latest measurement against the norm,
 * the change over a month, when to measure next, a chart, and a one-field form.
 */
export function WaistCard({ points, today, sex, heightCm }: { points: WaistPoint[]; today: string; sex: string | null; heightCm: number | null }) {
  const daily = dailyWaist(points);
  const last = daily.at(-1) ?? null;
  const norm = waistNorm(sex, heightCm);
  const g = last ? waistGauge(last.value, sex, heightCm) : null;
  const trend = lowerIsBetterTrend(daily, today, "см");
  const due = waistDue(points, today);
  const recent = [...points].sort((a, b) => b.measured_at.localeCompare(a.measured_at)).slice(0, 5);

  // The last 180 days, one point a measurement day.
  const shown = daily.filter((p) => p.date >= addDays(today, -179));
  const byDay = new Map(shown.map((p) => [p.date, p.value]));
  const chart = shown.length >= 3 ? dateRange(shown[0].date, today).map((date) => ({ date, value: byDay.get(date) ?? null })) : [];

  return (
    <Card title="Талия" action={<span className="pt-0.5 text-xs text-ink-3">раз в неделю</span>}>
      {!last ? (
        <div className="space-y-3">
          <p className="text-sm leading-snug text-ink-2">
            Самый надёжный домашний способ следить за висцеральным жиром — жиром вокруг органов. Весы его только вычисляют, а сантиметр показывает сам живот.
            Достаточно одного замера в неделю.
          </p>
          {norm && (
            <p className="text-sm font-medium text-good-ink">
              Норма для вас — до {norm.max} см{norm.by === "height" ? ", это половина вашего роста" : ""}.
            </p>
          )}
          <p className="text-xs leading-snug text-ink-3">Как мерить: {HOW_TO.charAt(0).toLowerCase() + HOW_TO.slice(1)}</p>
          <WaistForm placeholder={norm ? String(norm.max) : undefined} />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
            <div className="text-xs font-medium text-ink-2">Последний замер · {formatDayRu(last.date)}</div>
            <div className="tabular mt-1 text-2xl font-bold tracking-tight">
              {fmt(last.value)}
              <span className="ml-1 text-sm font-medium text-ink-2">см</span>
            </div>
            {g && (
              <>
                <RangeBar g={g} label="Талия" />
                <div className={clsx("mt-1.5 text-xs font-medium leading-snug", TONE_TEXT[g.tone])}>{g.status}</div>
                <div className="text-xs leading-snug text-ink-3">{g.norm}</div>
              </>
            )}
            {trend && <div className={clsx("mt-1 text-xs font-medium leading-snug", trend.tone === "neutral" ? "text-ink-3" : TONE_TEXT[trend.tone])}>{trend.text}</div>}
          </div>
          <div className="min-w-0 space-y-2">
            {due && (
              <p className={clsx("text-sm font-medium leading-snug", due.due ? "text-warning" : "text-ink-2")}>
                {due.due ? `Пора измерить снова: прошлый замер был ${formatDayRu(due.last.date)}.` : `Следующий замер — ${formatDayRu(due.nextDate, { weekday: true })}.`}
              </p>
            )}
            <WaistForm placeholder={fmt(last.value)} buttonText={due?.daysSince === 0 ? "Исправить" : "Записать"} />
            <p className="text-xs leading-snug text-ink-3">{HOW_TO}</p>
          </div>
        </div>
      )}

      {chart.length > 0 && (
        <div className="mt-4">
          <LineBandChart
            color={METRIC_COLORS.weight}
            data={chart}
            kind="decimal"
            unit="см"
            label="Талия"
            reference={norm?.max ?? null}
            referenceLabel={norm ? `норма до ${norm.max} см` : undefined}
            minSpan={6}
          />
        </div>
      )}

      {recent.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-accent-ink">Последние замеры</summary>
          <ul className="mt-2 divide-y divide-line">
            {recent.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="tabular w-28 shrink-0 text-ink-2">{formatDayRu(p.date)}</span>
                <span className="tabular flex-1 font-medium">{fmt(p.waist_cm)} см</span>
                {p.source === "manual" ? <DeleteWaistButton id={p.id} /> : <span className="size-9" />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
