"use client";

import { useState } from "react";

export interface HoverPoint {
  /** Center of the point, 0..1 from the left of the plot. */
  x: number;
  /** 0..1 from the top of the plot; null when there is no value. */
  y: number | null;
  title: string;
  value: string;
  extra?: string;
}

/**
 * The only interactive part of a chart: shows the value under the mouse, or under the finger
 * (tap a day, or slide along the chart). Everything else is drawn on the server.
 */
export function ChartHover({ points, color, bars = false }: { points: HoverPoint[]; color: string; bars?: boolean }) {
  const [index, setIndex] = useState<number | null>(null);
  const n = points.length;
  if (!n) return null;

  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - box.left) / Math.max(1, box.width);
    setIndex(Math.max(0, Math.min(n - 1, Math.floor(frac * n))));
  };
  const p = index != null ? points[index] : null;
  const slot = 100 / n;

  return (
    <div
      className="absolute inset-0 z-[2] touch-pan-y"
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setIndex(null);
      }}
    >
      {p && (
        <>
          {bars ? (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 rounded-md bg-white/[0.05]" style={{ left: `${index! * slot}%`, width: `${slot}%` }} />
          ) : (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-white/15" style={{ left: `${p.x * 100}%` }} />
          )}
          {!bars && p.y != null && (
            <span
              aria-hidden
              className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, background: color }}
            />
          )}
          <div
            role="status"
            className="pointer-events-none absolute top-0 whitespace-nowrap rounded-xl border border-line-2 bg-surface-3 px-3 py-2 text-sm shadow-[0_12px_30px_-10px_rgba(0,0,0,0.6)]"
            style={p.x > 0.55 ? { right: `calc(${(1 - p.x) * 100}% + 10px)` } : { left: `calc(${p.x * 100}% + 10px)` }}
          >
            <div className="text-xs text-ink-2">{p.title}</div>
            <div className="font-semibold">{p.value}</div>
            {p.extra && <div className="text-xs text-ink-2">{p.extra}</div>}
          </div>
        </>
      )}
    </div>
  );
}
