import clsx from "clsx";
import type { ReactNode } from "react";
import { ChevronDown, CircleCheck, CircleAlert, CircleMinus, CircleHelp, type LucideIcon } from "lucide-react";
import { IconChip } from "@/components/ui";
import type { ReadinessComponent } from "@/lib/metrics/readiness";
import { readinessLabel } from "@/lib/metrics/readiness";
import { formatMinutes } from "@/lib/utils/dates";

const TONE = {
  good: { color: "var(--good)", Icon: CircleCheck },
  ok: { color: "var(--warning)", Icon: CircleMinus },
  low: { color: "var(--critical)", Icon: CircleAlert },
  none: { color: "var(--ink-3)", Icon: CircleHelp },
} as const;

export function toneOf(score: number | null) {
  return readinessLabel(score).tone;
}

/** Arc colors per tone: a soft gradient along the ring, and a glow of the same hue behind it. */
const RING: Record<keyof typeof TONE, { stops: string[]; glow: string }> = {
  good: { stops: ["#22d3ee", "#3ddc97", "#a3e635"], glow: "rgba(61, 220, 151, 0.38)" },
  ok: { stops: ["#fde047", "#fbbf24", "#fb923c"], glow: "rgba(251, 191, 36, 0.32)" },
  low: { stops: ["#fb923c", "#f87171", "#f43f5e"], glow: "rgba(248, 113, 113, 0.32)" },
  none: { stops: ["#3a414d", "#3a414d"], glow: "transparent" },
};
/** A preliminary score (the night hasn't arrived): the arc is grey, so it doesn't read as a verdict. */
const RING_MUTED = { stops: ["#5b6472", "#8a93a3"], glow: "transparent" };

/** Ring meter: the arc carries the score in the tone's gradient; the track is a faint line. */
export function ReadinessRing({ score, size = 132, label = "из 100", muted = false }: { score: number | null; size?: number; label?: string; muted?: boolean }) {
  const { text, tone } = readinessLabel(score);
  const ring = muted ? RING_MUTED : RING[tone];
  const stroke = Math.max(10, Math.round(size * 0.08));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = score == null ? 0 : Math.max(0.02, Math.min(1, score / 100));
  const id = `ring-${muted ? "muted" : tone}-${size}`;
  const big = size >= 150;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Готовность ${score ?? "нет данных"} из 100: ${muted ? "предварительно" : text}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" style={{ filter: `drop-shadow(0 0 ${Math.round(size / 10)}px ${ring.glow})` }}>
        <defs>
          <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
            {ring.stops.map((c, i) => (
              <stop key={i} offset={`${(i / (ring.stops.length - 1)) * 100}%`} stopColor={c} />
            ))}
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line-2)" strokeOpacity={0.6} strokeWidth={stroke} />
        {score != null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${id})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${frac * c} ${c}`}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={clsx("tabular font-bold leading-none tracking-tighter", big ? "text-[56px] lg:text-[64px]" : "text-4xl")}>{score ?? "—"}</span>
        <span className={clsx("mt-1 font-semibold uppercase tracking-[0.1em] text-ink-2", big ? "text-[11px]" : "text-[10px]")}>{label}</span>
      </div>
    </div>
  );
}

const TONE_WORD = {
  good: "Хорошее восстановление",
  ok: "Среднее восстановление",
  low: "Слабое восстановление",
  none: "Нет данных",
} as const;

const TONE_HINT = {
  good: "Организм восстановился: можно тренироваться в полную силу.",
  ok: "Восстановление среднее: тренируйтесь умеренно, без рекордов.",
  low: "Телу нужен отдых: лёгкая активность, сон и вода.",
  none: "",
} as const;

export interface Vital {
  key: string;
  label: string;
  value: ReactNode;
  unit?: string;
  /** Short comparison with the personal norm, e.g. "выше нормы". */
  trend?: string | null;
  trendTone?: "good" | "ok" | "low" | null;
  /** A quiet extra line, e.g. from when the value is. */
  note?: string | null;
  color: string;
  icon: LucideIcon;
}

/**
 * The top of "Сегодня": the readiness ring, what it means today, and the four numbers it is made of.
 * On phones everything stacks and centers; on laptops it is one wide row.
 */
export function ReadinessHero({
  score,
  components,
  dayType,
  note,
  vitals,
  preliminary,
  action,
}: {
  score: number | null;
  components: ReadinessComponent[];
  dayType?: string | null;
  /** Status text that replaces the usual hint (no data yet, calibrating…). */
  note?: ReactNode;
  vitals: Vital[];
  /** Headline of a preliminary score (no sleep yet): the ring turns grey and the verdict is held back. */
  preliminary?: string | null;
  /** A button under the hint (e.g. send the data from the iPhone again). */
  action?: ReactNode;
}) {
  const { text, tone } = readinessLabel(score);
  return (
    // Small laptops and tablets in landscape (lg): ring and text side by side, the four numbers in a row below.
    // From xl the numbers move to a third column on the right.
    <section className="hero-card relative overflow-hidden rounded-[28px] p-5 sm:p-6 lg:grid lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-x-9 lg:gap-y-6 lg:p-8 xl:grid-cols-[auto_minmax(0,1fr)_minmax(340px,400px)] xl:gap-9">
      <div className="flex justify-center">
        <ReadinessRing score={score} size={176} label={preliminary ? "предварительно" : "готовность"} muted={Boolean(preliminary)} />
      </div>
      <div className="mt-4 text-center lg:mt-0 lg:text-left">
        <div className="inline-flex items-center gap-2 text-[13px] font-semibold" style={{ color: preliminary ? "var(--ink-2)" : TONE[tone].color }}>
          <span aria-hidden className="size-2 rounded-full bg-current shadow-[0_0_0_4px_color-mix(in_srgb,currentColor_20%,transparent)]" />
          {preliminary ? "Предварительная оценка" : TONE_WORD[tone]}
        </div>
        <h2 className="mt-1.5 text-2xl font-bold tracking-tight lg:text-[30px] lg:leading-tight">{preliminary ?? (score == null ? "Ждём данные с часов" : text)}</h2>
        <div className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{note ?? TONE_HINT[tone]}</div>
        {action && <div className="mt-3 flex justify-center lg:justify-start">{action}</div>}
        {(dayType || components.length > 0) && (
          <details className="group mt-3">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-center gap-2 lg:justify-start [&::-webkit-details-marker]:hidden">
              {dayType && <span className="inline-flex h-8 items-center rounded-full bg-surface-3 px-3 text-[13px] font-semibold">{dayType}</span>}
              {components.length > 0 && (
                <span className="inline-flex h-8 items-center gap-1 px-1.5 text-[13px] font-semibold text-accent-ink">
                  <span className="group-open:hidden">Из чего складывается</span>
                  <span className="hidden group-open:inline">Скрыть</span>
                  <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
                </span>
              )}
            </summary>
            {components.length > 0 && (
              <div className="mt-3 rounded-2xl border border-line bg-surface-2 px-3.5 py-1 text-left">
                <ReadinessComponents components={components} />
              </div>
            )}
          </details>
        )}
      </div>
      {vitals.length > 0 && (
        <div className="mt-5 grid grid-cols-2 gap-2.5 lg:col-span-2 lg:mt-0 lg:grid-cols-4 lg:gap-3 xl:col-span-1 xl:grid-cols-2">
          {vitals.map((v) => (
            <VitalTile key={v.key} vital={v} />
          ))}
        </div>
      )}
    </section>
  );
}

function VitalTile({ vital: v }: { vital: Vital }) {
  const Icon = v.icon;
  const trendColor = v.trendTone ? TONE[v.trendTone].color : "var(--ink-2)";
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-surface-2/80 px-3.5 py-3">
      <div className="flex items-center gap-2 text-[13px] font-medium leading-tight text-ink-2">
        <IconChip color={v.color} size="sm">
          <Icon strokeWidth={2.2} />
        </IconChip>
        <span className="min-w-0">{v.label}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="tabular text-[26px] font-bold leading-none tracking-tight">{v.value}</span>
        {v.unit && <span className="text-[13px] font-medium text-ink-2">{v.unit}</span>}
      </div>
      {v.trend && (
        <div className="mt-1.5 text-xs font-semibold leading-snug" style={{ color: trendColor }}>
          {v.trend}
        </div>
      )}
      {v.note && <div className="mt-0.5 text-xs leading-snug text-ink-3">{v.note}</div>}
    </div>
  );
}

export function ReadinessBadge({ score }: { score: number | null }) {
  const { text, tone } = readinessLabel(score);
  const { color, Icon } = TONE[tone];
  return (
    <span className="inline-flex items-center gap-1.5 text-[15px] font-medium">
      <Icon aria-hidden className="size-[18px]" style={{ color }} />
      {text}
    </span>
  );
}

function formatValue(c: ReadinessComponent): string {
  if (c.value == null) return "—";
  if (c.key === "sleep") return formatMinutes(c.value);
  if (c.key === "load") return `${c.value}×`;
  return `${Math.round(c.value)}${c.unit ? ` ${c.unit}` : ""}`;
}

function formatNorm(c: ReadinessComponent): string | null {
  if (c.baseline == null) return null;
  if (c.key === "sleep") return `нужно ${formatMinutes(c.baseline)}`;
  if (c.key === "load") return null;
  return `норма ${Math.round(c.baseline)}${c.unit ? ` ${c.unit}` : ""}`;
}

export function ReadinessComponents({ components }: { components: ReadinessComponent[] }) {
  if (!components.length) return null;
  return (
    <ul className="divide-y divide-line">
      {components.map((c) => {
        const tone = c.score >= 70 ? "good" : c.score >= 50 ? "ok" : "low";
        // Shown for information but not in the score (Apple's resting pulse before the day is over): grey bar.
        const color = c.weight > 0 || c.key === "load" ? TONE[tone].color : "var(--ink-3)";
        const norm = formatNorm(c);
        return (
          <li key={c.key} className="py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm">{c.label}</span>
              <span className="tabular shrink-0 text-sm font-medium">
                {formatValue(c)}
                {norm && <span className="ml-1.5 font-normal text-ink-2">· {norm}</span>}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
                <div className={clsx("h-full rounded-full")} style={{ width: `${c.score}%`, background: color }} />
              </div>
              <span className="tabular w-7 text-right text-xs text-ink-2">{c.score}</span>
            </div>
            <p className="mt-1 text-xs text-ink-2">{c.note}</p>
          </li>
        );
      })}
    </ul>
  );
}
