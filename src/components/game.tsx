import clsx from "clsx";
import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { avatarColor } from "@/lib/game/labels";
import { avatarPhotoPath, levelFrame, photoUrl } from "@/lib/photos";
import { TIER_NAMES, type AwardDef } from "@/lib/game/awards";
import { fmt } from "@/lib/utils/num";
import { plural } from "@/lib/utils/dates";

/**
 * A person's photo, emoji or initial in a circle. With `level` it gets a frame that grows with the
 * level (bronze, silver from 5, gold from 10, a glowing "legend" frame from 20) and a level badge.
 */
export function Avatar({
  id,
  name,
  avatar,
  size = 36,
  level,
  badge = true,
  eager = false,
  className,
}: {
  id: string;
  name: string;
  avatar?: string | null;
  size?: number;
  level?: number | null;
  badge?: boolean;
  eager?: boolean;
  className?: string;
}) {
  const initials = name.trim().slice(0, 1).toUpperCase() || "?";
  const photo = avatarPhotoPath(id, avatar);
  const frame = level != null && level > 0 ? levelFrame(level) : null;
  const pad = frame ? Math.max(2, Math.round(size * 0.065)) : 0;
  const gap = frame ? Math.max(1, Math.round(size * 0.025)) : 0;
  const inner = size - 2 * pad;
  const face = (
    <span
      className={clsx("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white", !frame && className)}
      style={{
        width: inner,
        height: inner,
        background: photo || avatar ? "var(--surface-2)" : avatarColor(id),
        fontSize: avatar && !photo ? inner * 0.55 : inner * 0.42,
        boxShadow: frame ? `0 0 0 ${gap}px var(--surface)` : undefined,
      }}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl(photo)}
          alt=""
          width={inner}
          height={inner}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          className="size-full object-cover"
        />
      ) : (
        avatar || initials
      )}
    </span>
  );
  if (!frame) {
    return (
      <span aria-hidden className="inline-flex shrink-0">
        {face}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={clsx("relative inline-flex shrink-0 rounded-full", frame.glow && "animate-frame-glow", className)}
      style={{ width: size, height: size, padding: pad, background: frame.background }}
    >
      {face}
      {badge && size >= 40 && (
        <span
          className="tabular absolute -bottom-1 -right-1 flex items-center justify-center rounded-full px-1 font-bold leading-none shadow"
          style={{
            minWidth: Math.round(size * 0.36),
            height: Math.round(size * 0.36),
            fontSize: Math.max(10, Math.round(size * 0.2)),
            background: frame.badge,
            color: frame.badgeText,
            boxShadow: "0 0 0 2px var(--surface)",
          }}
        >
          {level}
        </span>
      )}
    </span>
  );
}

/** Ring meter for today's points against the daily norm. Past the norm the ring turns green. */
export function PointsRing({ points, goal, size = 112, light = false, children }: { points: number; goal: number; size?: number; light?: boolean; children?: ReactNode }) {
  const stroke = size >= 100 ? 10 : 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, points / goal);
  const done = points >= goal;
  const color = light ? (done ? "#8dffb0" : "#ffffff") : done ? "var(--good)" : "var(--accent)";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Очки за сегодня: ${points} из ${goal}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={light ? "#ffffff" : color} strokeOpacity={light ? 0.25 : 0.16} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${Math.max(0.015, frac) * c} ${c}`}
          style={{ transition: "stroke-dasharray 700ms cubic-bezier(0.2,0.8,0.2,1)" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {children ?? (
          <>
            <span className="tabular text-3xl font-semibold leading-none">{points}</span>
            <span className={clsx("mt-1 text-xs", light ? "text-white/75" : "text-ink-2")}>из {goal}</span>
          </>
        )}
      </div>
    </div>
  );
}

export function Flame({ days, active, className }: { days: number; active: boolean; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1 font-semibold tabular", className)}>
      <span aria-hidden className={clsx(active && days > 0 && "animate-flicker", !active && "grayscale opacity-60")}>
        🔥
      </span>
      {days}
    </span>
  );
}

export function LevelBar({ level, title, xp, floor, next }: { level: number; title: string; xp: number; floor: number; next: number }) {
  const progress = Math.max(0, Math.min(1, (xp - floor) / (next - floor)));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm">
          <span className="font-semibold text-xp">Уровень {level}</span> · {title}
        </span>
        <span className="tabular text-xs text-ink-2">
          {fmt(xp - floor)} / {fmt(next - floor)} XP
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full" style={{ background: "color-mix(in srgb, var(--xp) 16%, transparent)" }}>
        <div className="animate-grow-x h-full rounded-full bg-xp" style={{ width: `${Math.max(2, progress * 100)}%` }} />
      </div>
      <p className="mt-1 text-xs text-ink-2">
        До {level + 1}-го уровня ещё {fmt(next - xp)} XP · всего {fmt(xp)} XP
      </p>
    </div>
  );
}

const TIER_COLOR = ["var(--bronze)", "var(--silver)", "var(--gold)"];

export function tierColor(tier: number, tiers: number): string {
  if (tiers === 1) return "var(--gold)";
  return TIER_COLOR[Math.max(0, Math.min(2, tier - 1))];
}

export function tierName(tier: number, tiers: number): string | null {
  if (tiers === 1 || tier < 1) return null;
  return TIER_NAMES[tier - 1] ?? null;
}

/** A round badge: emoji on a tinted disc with a tier-colored ring. Locked badges are grey. */
export function AwardMedal({ def, tier, size = 56, className }: { def: Pick<AwardDef, "emoji" | "tiers">; tier: number; size?: number; className?: string }) {
  const locked = tier < 1;
  const color = locked ? "var(--line)" : tierColor(tier, def.tiers.length);
  return (
    <span
      aria-hidden
      className={clsx("relative inline-flex shrink-0 items-center justify-center rounded-full", className)}
      style={{
        width: size,
        height: size,
        background: locked ? "var(--surface-2)" : `color-mix(in srgb, ${color} 18%, var(--surface))`,
        boxShadow: `inset 0 0 0 3px ${color}`,
        fontSize: size * 0.48,
      }}
    >
      <span className={clsx(locked && "opacity-35 grayscale")}>{def.emoji}</span>
      {locked && (
        <span className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full border border-line bg-surface text-ink-3">
          <Lock className="size-3" />
        </span>
      )}
      {!locked && def.tiers.length > 1 && (
        <span
          className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full px-1.5 text-[10px] font-bold leading-4 text-white"
          style={{ background: color }}
        >
          {"I".repeat(tier)}
        </span>
      )}
    </span>
  );
}

export function daysWord(n: number) {
  return plural(n, ["день", "дня", "дней"]);
}

export function pointsWord(n: number) {
  return plural(n, ["очко", "очка", "очков"]);
}

/** Small bar sparkline of daily points (e.g. Mon..Sun). */
export function PointsBars({ values, goal = 100, highlight, height = 28, ghost }: { values: number[]; goal?: number; highlight?: number; height?: number; ghost?: number[] }) {
  const max = Math.max(goal, ...values, ...(ghost ?? []), 1);
  return (
    <div className="flex items-end gap-1" style={{ height }} aria-hidden>
      {values.map((v, i) => (
        <div key={i} className="relative flex h-full flex-1 items-end">
          {ghost && ghost[i] != null && (
            <div className="absolute inset-x-0 bottom-0 rounded-sm bg-ink-3/25" style={{ height: `${(ghost[i] / max) * 100}%` }} />
          )}
          <div
            className={clsx("relative w-full rounded-sm", v >= goal ? "bg-good" : "bg-accent", highlight === i && "ring-2 ring-accent/40")}
            style={{ height: `${Math.max(v > 0 ? 6 : 2, (v / max) * 100)}%`, opacity: v > 0 ? 1 : 0.25 }}
          />
        </div>
      ))}
    </div>
  );
}

/** The bright gradient used for "player" cards. */
export const GAME_GRADIENT = "linear-gradient(135deg, #2f6fe4 0%, #6a4fe2 55%, #a43fd4 100%)";

/** Decorative translucent circles for gradient cards. */
export function Bubbles() {
  return (
    <>
      <span aria-hidden className="pointer-events-none absolute -right-12 -top-12 size-44 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-20 right-20 size-36 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -left-8 bottom-6 size-16 rounded-full bg-white/5" />
    </>
  );
}

export function StatPill({ emoji, value, label }: { emoji: string; value: ReactNode; label: string }) {
  return (
    <div className="rounded-2xl bg-white/15 px-2 py-2 text-center backdrop-blur-sm">
      <div className="text-lg font-bold leading-tight tabular">
        <span aria-hidden className="mr-1">
          {emoji}
        </span>
        {value}
      </div>
      <div className="truncate text-[11px] text-white/80">{label}</div>
    </div>
  );
}

/** Small "+N" badge that tells how many points an action is worth. */
export function PointsChip({ value, done = false, prefix }: { value: number; done?: boolean; prefix?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular",
        done ? "bg-good/15 text-good-ink" : "bg-xp/15 text-xp",
      )}
    >
      {done ? "✓" : "⭐"} {prefix ? `${prefix} ` : ""}+{value}
    </span>
  );
}
