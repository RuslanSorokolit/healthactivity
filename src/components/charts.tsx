"use client";

import { useId } from "react";
import { METRIC_COLORS } from "@/lib/metric-colors";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

export interface SeriesPoint {
  date: string;
  value: number | null;
  low?: number | null;
  high?: number | null;
}

/*
 * SVG attributes need concrete colors, so the chart palette lives here (it mirrors the CSS tokens
 * of the dark style). Each measure has its own hue, the same one it has on "Сегодня".
 */
const C = {
  grid: "rgba(255,255,255,0.06)",
  axis: "rgba(255,255,255,0.12)",
  ink2: "#8a93a1",
  surface: "#101318",
  ref: "rgba(255,255,255,0.38)",
  band: "rgba(255,255,255,0.06)",
  cursor: "rgba(255,255,255,0.05)",
};
function useColors() {
  return C;
}

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
function tickDate(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function longDate(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const nf = new Intl.NumberFormat("ru-RU");
const nf1 = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

export type ValueKind = "int" | "decimal" | "minutes";
function formatter(kind: ValueKind, unit?: string) {
  return (v: number) => {
    if (kind === "minutes") {
      const h = Math.floor(v / 60);
      const m = Math.round(v % 60);
      return h ? `${h} ч ${m} мин` : `${m} мин`;
    }
    const n = kind === "decimal" ? nf1.format(v) : nf.format(Math.round(v));
    return unit ? `${n} ${unit}` : n;
  };
}
function compact(v: number) {
  return Math.abs(v) >= 10_000 ? `${Math.round(v / 1000)}K` : nf.format(v);
}

function ChartTooltip({
  active,
  payload,
  label,
  format,
  bandLabel,
}: TooltipContentProps<number, string> & { format: (v: number) => string; bandLabel?: string }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as SeriesPoint;
  return (
    <div className="rounded-xl border border-line-2 bg-surface-3 px-3 py-2 text-sm shadow-[0_12px_30px_-10px_rgba(0,0,0,0.6)]">
      <div className="text-xs text-ink-2">{longDate(String(label))}</div>
      <div className="font-semibold">{row.value == null ? "нет данных" : format(row.value)}</div>
      {bandLabel && row.low != null && row.high != null && (
        <div className="text-xs text-ink-2">
          {bandLabel}: {format(row.low)}–{format(row.high)}
        </div>
      )}
    </div>
  );
}

const HEIGHT = 200;

/** Whole-hour ticks for minute data. */
function hourTicks(data: SeriesPoint[]) {
  const max = Math.max(60, ...data.map((d) => d.value ?? 0));
  const out: number[] = [];
  for (let m = 0; m <= max + 59; m += max > 600 ? 180 : 120) out.push(m);
  return out;
}

/** One measure over time, with the personal norm (rolling mean ± 1 SD) as a faint band. */
export function LineBandChart({
  data,
  kind = "int",
  unit,
  domain,
  bandLabel = "ваша норма",
  label,
  reference,
  referenceLabel,
  color = METRIC_COLORS.readiness,
}: {
  data: SeriesPoint[];
  kind?: ValueKind;
  unit?: string;
  reference?: number | null;
  referenceLabel?: string;
  /** Line color: one of METRIC_COLORS. */
  color?: string;
  domain?: [number | "auto" | "dataMin", number | "auto" | "dataMax"];
  bandLabel?: string;
  label: string;
}) {
  const c = useColors();
  const fillId = `fill-${useId().replace(/:/g, "")}`;
  const format = formatter(kind, unit);
  const rows = data.map((d) => ({ ...d, band: d.low != null && d.high != null ? [d.low, d.high] : null }));
  const hasBand = rows.some((r) => r.band);
  const dense = data.length > 31;
  return (
    <div role="img" aria-label={label} style={{ height: HEIGHT }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={c.grid} strokeWidth={1} />
          <XAxis dataKey="date" tickFormatter={tickDate} tick={{ fill: c.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: c.axis }} minTickGap={24} />
          <YAxis domain={domain ?? ["auto", "auto"]} tick={{ fill: c.ink2, fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={kind === "decimal" ? (v: number) => nf1.format(v) : compact} allowDecimals={kind === "decimal"} />
          {reference != null && (
            <ReferenceLine
              y={reference}
              stroke={c.ref}
              strokeDasharray="4 4"
              strokeWidth={1}
              ifOverflow="extendDomain"
              label={referenceLabel ? { value: referenceLabel, position: "insideBottomRight", fill: c.ink2, fontSize: 11 } : undefined}
            />
          )}
          {hasBand && <Area dataKey="band" stroke="none" fill={c.band} isAnimationActive={false} connectNulls={false} activeDot={false} />}
          <Area dataKey="value" stroke="none" fill={`url(#${fillId})`} isAnimationActive={false} connectNulls activeDot={false} baseValue="dataMin" />
          <Line
            dataKey="value"
            type="monotone"
            stroke={color}
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={dense ? false : { r: 3, fill: color, stroke: c.surface, strokeWidth: 2 }}
            activeDot={{ r: 5, fill: color, stroke: c.surface, strokeWidth: 2 }}
            connectNulls
            isAnimationActive={false}
          />
          <Tooltip
            cursor={{ stroke: c.axis, strokeWidth: 1 }}
            content={(p) => <ChartTooltip {...(p as TooltipContentProps<number, string>)} format={format} bandLabel={hasBand ? bandLabel : undefined} />}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Daily totals as columns, with an optional reference line (goal or need). */
export function ColumnChart({
  data,
  kind = "int",
  unit,
  reference,
  referenceLabel,
  label,
  scale = 1,
  color = METRIC_COLORS.readiness,
}: {
  data: SeriesPoint[];
  kind?: ValueKind;
  unit?: string;
  /** Divide axis ticks by this (e.g. 60 to show minutes as hours). */
  scale?: number;
  reference?: number | null;
  referenceLabel?: string;
  label: string;
  /** Bar color: one of METRIC_COLORS. */
  color?: string;
}) {
  const c = useColors();
  const format = formatter(kind, unit);
  const tick = (v: number) => (scale === 1 ? compact(v) : nf1.format(v / scale));
  return (
    <div role="img" aria-label={label} style={{ height: HEIGHT }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke={c.grid} strokeWidth={1} />
          <XAxis dataKey="date" tickFormatter={tickDate} tick={{ fill: c.ink2, fontSize: 11 }} tickLine={false} axisLine={{ stroke: c.axis }} minTickGap={24} />
          <YAxis tick={{ fill: c.ink2, fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={tick} allowDecimals={false} ticks={scale === 60 ? hourTicks(data) : undefined} />
          {reference != null && (
            <ReferenceLine
              y={reference}
              stroke={c.ref}
              strokeDasharray="4 4"
              strokeWidth={1}
              label={referenceLabel ? { value: referenceLabel, position: "insideTopRight", fill: c.ink2, fontSize: 11 } : undefined}
            />
          )}
          <Bar dataKey="value" fill={color} fillOpacity={0.85} radius={[5, 5, 2, 2]} maxBarSize={22} isAnimationActive={false} />
          <Tooltip cursor={{ fill: c.cursor }} content={(p) => <ChartTooltip {...(p as TooltipContentProps<number, string>)} format={format} />} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
