import clsx from "clsx";
import { CircleCheck, CircleAlert, CircleMinus, CircleHelp } from "lucide-react";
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

/** Ring meter: the arc carries the score; the track is the same hue, faint. */
export function ReadinessRing({ score, size = 132 }: { score: number | null; size?: number }) {
  const { text, tone } = readinessLabel(score);
  const { color } = TONE[tone];
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = score == null ? 0 : Math.max(0.02, Math.min(1, score / 100));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Готовность ${score ?? "нет данных"} из 100: ${text}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeOpacity={0.16} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${frac * c} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold leading-none">{score ?? "—"}</span>
        <span className="mt-1 text-xs text-ink-2">из 100</span>
      </div>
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
              <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: `color-mix(in srgb, ${TONE[tone].color} 16%, transparent)` }}>
                <div className={clsx("h-full rounded-full")} style={{ width: `${c.score}%`, background: TONE[tone].color }} />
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
