import clsx from "clsx";
import { fmt } from "@/lib/utils/num";

/** Younger than the passport is good; a little older is amber; much older is orange. */
export function ageTone(delta: number): { color: string; word: string } {
  if (delta <= -0.5) return { color: "var(--good)", word: "моложе" };
  if (delta < 1) return { color: "var(--ink)", word: "как по паспорту" };
  if (delta < 5) return { color: "var(--warning)", word: "старше" };
  return { color: "var(--serious)", word: "старше" };
}

/**
 * A ruler of ages with three marks: the passport age, the body age (with its ± range)
 * and the age that is achievable with the suggested changes.
 */
export function AgeScale({ passport, body, uncertainty, achievable, className }: { passport: number; body: number; uncertainty: number; achievable: number | null; className?: string }) {
  const lo = Math.floor(Math.min(passport - 8, body - uncertainty - 2, achievable != null ? achievable - 2 : Infinity) / 5) * 5;
  const hi = Math.ceil(Math.max(passport + 8, body + uncertainty + 2) / 5) * 5;
  const x = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  const tone = ageTone(body - passport);
  const ticks: number[] = [];
  for (let t = lo; t <= hi; t += 5) ticks.push(t);
  return (
    <div className={clsx("relative select-none pt-7 pb-6", className)} role="img" aria-label={`Возраст тела ${fmt(body)}, по паспорту ${fmt(passport)}${achievable != null ? `, достижимо ${fmt(achievable)}` : ""}`}>
      {/* Labels above */}
      <span className="tabular absolute top-0 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-ink-2" style={{ left: x(passport) }}>
        паспорт
      </span>
      {/* Track */}
      <div className="relative h-2.5 rounded-full bg-surface-3">
        <div
          className="absolute inset-y-0 rounded-full opacity-35"
          style={{ left: x(body - uncertainty), width: `calc(${x(body + uncertainty)} - ${x(body - uncertainty)})`, background: tone.color }}
        />
        <div className="absolute -top-1.5 h-5.5 w-0.5 -translate-x-1/2 rounded bg-ink/80" style={{ left: x(passport) }} />
        {achievable != null && achievable < body - 0.3 && (
          <div className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent bg-page" style={{ left: x(achievable) }} />
        )}
        <div
          className="absolute top-1/2 size-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-page"
          style={{ left: x(body), background: tone.color, boxShadow: `0 0 14px ${tone.color}` }}
        />
      </div>
      {/* Ticks below */}
      {ticks.map((t) => (
        <span key={t} aria-hidden className="tabular absolute bottom-0 -translate-x-1/2 text-[11px] text-ink-3" style={{ left: x(t) }}>
          {t}
        </span>
      ))}
    </div>
  );
}

/** A small bar that grows left (younger, green) or right (older, amber) from the middle. */
export function YearsBar({ years, max = 5 }: { years: number; max?: number }) {
  const w = Math.min(1, Math.abs(years) / max) * 50;
  const color = years < 0 ? "var(--good)" : "var(--warning)";
  return (
    <div aria-hidden className="relative h-1.5 rounded-full bg-surface-3">
      <div className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
      {Math.abs(years) >= 0.05 && (
        <div className="absolute inset-y-0 rounded-full" style={{ background: color, width: `${w}%`, left: years < 0 ? `${50 - w}%` : "50%" }} />
      )}
    </div>
  );
}
