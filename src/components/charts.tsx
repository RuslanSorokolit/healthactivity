import { METRIC_COLORS } from "@/lib/metric-colors";
import { monotonePath, niceTicks, xLabelIndexes } from "@/lib/chart-math";
import { ChartHover, type HoverPoint } from "./chart-hover";

/*
 * Light charts drawn as plain SVG on the server: no chart library in the browser, nothing to wait
 * for, and they look the same on a phone and a laptop. The plot is drawn in a 1000×1000 box that is
 * stretched to the card (lines keep their width thanks to non-scaling strokes); axis labels are
 * ordinary text placed in percent, and a tiny client layer shows the value under the finger or mouse.
 */

export interface SeriesPoint {
  date: string;
  value: number | null;
  low?: number | null;
  high?: number | null;
  /** Tooltip title instead of the date (e.g. "2–8 дек" for a week). */
  label?: string;
  /** Axis label instead of the date (e.g. "дек" for a month). */
  tick?: string;
}

export type ValueKind = "int" | "decimal" | "minutes";

const C = {
  grid: "rgba(255,255,255,0.06)",
  axis: "rgba(255,255,255,0.12)",
  ref: "rgba(255,255,255,0.38)",
  band: "rgba(255,255,255,0.06)",
  surface: "#101318",
};

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const nf = new Intl.NumberFormat("ru-RU");
const nf1 = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

function tickDate(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function longDate(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function formatValue(kind: ValueKind, v: number, unit?: string): string {
  if (kind === "minutes") {
    const h = Math.floor(v / 60);
    const m = Math.round(v % 60);
    return h ? `${h} ч ${m} мин` : `${m} мин`;
  }
  const n = kind === "decimal" ? nf1.format(v) : nf.format(Math.round(v));
  return unit ? `${n} ${unit}` : n;
}

/** Axis numbers: short and all in one style (12 тыс., not a mix of "12K" and "9 000"). */
function axisLabel(v: number, kind: ValueKind, scale: number): string {
  if (scale !== 1) return nf1.format(v / scale);
  if (Math.abs(v) >= 10_000) return `${nf1.format(v / 1000)} тыс.`;
  return kind === "decimal" ? nf1.format(v) : nf.format(v);
}

const HEIGHT = 200;
const PAD = { left: 46, right: 10, top: 10, bottom: 24 };

interface Frame {
  ticks: number[];
  min: number;
  max: number;
  /** Value → 0..1000 from the top of the plot. */
  y: (v: number) => number;
}

function frame(values: number[], opts: { fromZero?: boolean; domain?: [number | null, number | null]; scale?: number; minSpan?: number }): Frame {
  let lo = values.length ? (opts.fromZero ? 0 : Math.min(...values)) : 0;
  let hi = values.length ? Math.max(...values) : 1;
  if (opts.minSpan && !opts.fromZero && hi - lo < opts.minSpan) {
    // Averages barely move: without this, a 1 bpm wobble would fill the whole chart and look alarming.
    const mid = (hi + lo) / 2;
    lo = mid - opts.minSpan / 2;
    hi = mid + opts.minSpan / 2;
  }
  if (!opts.fromZero && opts.domain?.[0] == null) {
    // A little air below and above the line.
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  }
  if (opts.domain?.[0] != null) lo = opts.domain[0];
  if (opts.domain?.[1] != null) hi = opts.domain[1];
  const fixed = opts.domain?.[0] === 0 && opts.domain?.[1] === 100;
  const ticks = fixed ? [0, 25, 50, 75, 100] : niceTicks(lo, hi, 4, opts.scale);
  const min = opts.domain?.[0] ?? ticks[0];
  const max = opts.domain?.[1] ?? ticks[ticks.length - 1];
  return {
    ticks: ticks.filter((t) => t >= min - 1e-9 && t <= max + 1e-9),
    min,
    max,
    y: (v) => 1000 - ((Math.min(max, Math.max(min, v)) - min) / (max - min || 1)) * 1000,
  };
}

function Axes({ f, data, kind, scale }: { f: Frame; data: SeriesPoint[]; kind: ValueKind; scale: number }) {
  const n = data.length;
  return (
    <>
      {f.ticks.map((t) => (
        <span
          key={`y${t}`}
          aria-hidden
          className="tabular absolute -translate-y-1/2 whitespace-nowrap text-right text-[11px] leading-none text-ink-2"
          style={{ left: 0, width: PAD.left - 8, top: `calc(${PAD.top}px + (100% - ${PAD.top + PAD.bottom}px) * ${f.y(t) / 1000})` }}
        >
          {axisLabel(t, kind, scale)}
        </span>
      ))}
      {xLabelIndexes(n).map((i) => (
        <span
          key={`x${i}`}
          aria-hidden
          className="absolute whitespace-nowrap text-[11px] leading-none text-ink-2"
          style={{
            bottom: 4,
            left: `calc(${PAD.left}px + (100% - ${PAD.left + PAD.right}px) * ${(i + 0.5) / n})`,
            transform: i === n - 1 && n > 4 ? "translateX(-75%)" : "translateX(-50%)",
          }}
        >
          {data[i].tick ?? tickDate(data[i].date)}
        </span>
      ))}
    </>
  );
}

function Grid({ f }: { f: Frame }) {
  return (
    <>
      {f.ticks.map((t) => (
        <line key={t} x1={0} x2={1000} y1={f.y(t)} y2={f.y(t)} stroke={t === f.min ? C.axis : C.grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
    </>
  );
}

/** A dashed goal line with its label in a small pill, so the label never sits on a bar. */
function Reference({ f, value, label }: { f: Frame; value: number; label?: string }) {
  const top = f.y(value) / 1000;
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed" style={{ top: `${top * 100}%`, borderColor: C.ref }} />
      {label && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-0 z-[1] rounded-md bg-surface-3 px-1.5 py-[3px] text-[10.5px] font-medium leading-none text-ink-2"
          style={{ top: top < 0.1 ? `calc(${top * 100}% + 5px)` : `calc(${top * 100}% - 20px)` }}
        >
          {label}
        </span>
      )}
    </>
  );
}

function hoverPoints(data: SeriesPoint[], f: Frame, kind: ValueKind, unit: string | undefined, bandLabel?: string): HoverPoint[] {
  const n = data.length;
  return data.map((d, i) => ({
    x: (i + 0.5) / n,
    y: d.value == null ? null : f.y(d.value) / 1000,
    title: d.label ?? longDate(d.date),
    value: d.value == null ? "нет данных" : formatValue(kind, d.value, unit),
    extra: bandLabel && d.low != null && d.high != null ? `${bandLabel}: ${formatValue(kind, d.low)}–${formatValue(kind, d.high)}` : undefined,
  }));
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
  height = HEIGHT,
  minSpan,
}: {
  data: SeriesPoint[];
  kind?: ValueKind;
  unit?: string;
  reference?: number | null;
  referenceLabel?: string;
  /** Line color: one of METRIC_COLORS. */
  color?: string;
  /** Fixed axis ends, e.g. [0, 100]; null = from the data. */
  domain?: [number | null, number | null];
  /** The axis covers at least this much, so small wobbles stay small. */
  minSpan?: number;
  bandLabel?: string;
  label: string;
  height?: number;
}) {
  const n = data.length;
  const values: number[] = [];
  for (const d of data) {
    if (d.value != null) values.push(d.value);
    if (d.low != null) values.push(d.low);
    if (d.high != null) values.push(d.high);
  }
  if (reference != null) values.push(reference);
  const f = frame(values, { domain, minSpan });
  const x = (i: number) => ((i + 0.5) / n) * 1000;
  const pts: Array<[number, number]> = [];
  data.forEach((d, i) => {
    if (d.value != null) pts.push([x(i), f.y(d.value)]);
  });
  const line = monotonePath(pts);
  const area = pts.length > 1 ? `${line}L${pts[pts.length - 1][0]},1000L${pts[0][0]},1000Z` : "";

  // The norm band: one closed shape per run of days that have it.
  const bands: string[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length > 1) {
      const up = run.map((i) => `${x(i)},${f.y(data[i].high!)}`);
      const down = [...run].reverse().map((i) => `${x(i)},${f.y(data[i].low!)}`);
      bands.push(`M${up.join("L")}L${down.join("L")}Z`);
    }
    run = [];
  };
  data.forEach((d, i) => (d.low != null && d.high != null ? run.push(i) : flush()));
  flush();

  const gradId = `g${color.replace(/[^a-z0-9]/gi, "")}`;
  const dots = n <= 31 || pts.length <= 31;
  return (
    <div role="img" aria-label={label} className="relative select-none" style={{ height }}>
      <Axes f={f} data={data} kind={kind} scale={1} />
      <div className="absolute" style={{ left: PAD.left, right: PAD.right, top: PAD.top, bottom: PAD.bottom }}>
        <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.26} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Grid f={f} />
          {bands.map((b, i) => (
            <path key={i} d={b} fill={C.band} />
          ))}
          {area && <path d={area} fill={`url(#${gradId})`} />}
          <path d={line} fill="none" stroke={color} strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {dots &&
            pts.map(([px, py], i) => (
              <g key={i}>
                <path d={`M${px},${py}h0`} stroke={C.surface} strokeWidth={8} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                <path d={`M${px},${py}h0`} stroke={color} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </g>
            ))}
        </svg>
        {reference != null && <Reference f={f} value={reference} label={referenceLabel} />}
        <ChartHover points={hoverPoints(data, f, kind, unit, bands.length ? bandLabel : undefined)} color={color} />
      </div>
    </div>
  );
}

/** Totals as columns, with an optional reference line (goal or need). */
export function ColumnChart({
  data,
  kind = "int",
  unit,
  reference,
  referenceLabel,
  label,
  scale = 1,
  color = METRIC_COLORS.readiness,
  height = HEIGHT,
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
  height?: number;
}) {
  const n = data.length;
  const values = data.map((d) => d.value).filter((v): v is number => v != null);
  // Room above the goal line for its label.
  if (reference != null) values.push(reference * 1.12);
  const f = frame(values.length ? values : [0], { fromZero: true, scale });
  const slot = 100 / Math.max(1, n);
  return (
    <div role="img" aria-label={label} className="relative select-none" style={{ height }}>
      <Axes f={f} data={data} kind={kind} scale={scale} />
      <div className="absolute" style={{ left: PAD.left, right: PAD.right, top: PAD.top, bottom: PAD.bottom }}>
        <svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <Grid f={f} />
        </svg>
        {data.map((d, i) =>
          d.value != null && d.value > 0 ? (
            <div
              key={`${d.date}${i}`}
              aria-hidden
              className="absolute bottom-0 rounded-b-[2px] rounded-t-[5px]"
              style={{
                left: `${(i + 0.5) * slot}%`,
                width: `min(${n <= 12 ? 34 : 22}px, calc(${slot}% - ${n > 40 ? 1 : 3}px))`,
                height: `${(1 - f.y(d.value) / 1000) * 100}%`,
                transform: "translateX(-50%)",
                background: color,
                opacity: 0.85,
              }}
            />
          ) : null,
        )}
        {reference != null && <Reference f={f} value={reference} label={referenceLabel} />}
        <ChartHover points={hoverPoints(data, f, kind, unit)} color={color} bars />
      </div>
    </div>
  );
}
