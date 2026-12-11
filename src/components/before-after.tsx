"use client";

import { useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { GAME_GRADIENT } from "@/components/game";
import { daysBetween, formatDayRu, plural } from "@/lib/utils/dates";

export interface ComparePhoto {
  id: string;
  url: string;
  taken_on: string;
  weight_kg: number | null;
}

const kg = (v: number) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")} кг`;

/**
 * Two body photos compared either side by side or as a "curtain": the earlier photo on top of the later
 * one, cut at a line you drag with a finger or the mouse (arrow keys work too).
 */
export function BeforeAfter({ before, after, overlay }: { before: ComparePhoto; after: ComparePhoto; overlay?: (p: ComparePhoto) => ReactNode }) {
  const [mode, setMode] = useState<"side" | "curtain">("side");
  return (
    <div>
      <div role="group" aria-label="Как сравнивать" className="mb-2.5 inline-flex rounded-xl border border-line bg-surface-2 p-0.5 text-xs font-semibold">
        {(
          [
            ["side", "Рядом"],
            ["curtain", "Шторка"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={clsx("rounded-[10px] px-3 py-1.5 transition-colors", mode === m ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "side" ? (
        <div className="grid grid-cols-2 gap-2">
          {[before, after].map((p, i) => (
            <figure key={p.id} className="relative overflow-hidden rounded-2xl bg-surface-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Фото от ${formatDayRu(p.taken_on)}`} className="aspect-[3/4] w-full object-cover" />
              <Tag className="left-2 top-2">{i === 0 ? "До" : "После"}</Tag>
              {overlay?.(p)}
              <Caption photo={p} />
            </figure>
          ))}
        </div>
      ) : (
        <Curtain before={before} after={after} />
      )}
      <PhotoDelta first={before} second={after} />
    </div>
  );
}

function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={clsx("absolute z-[2] rounded-full bg-black/55 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-sm", className)}>{children}</span>;
}

function Caption({ photo, align = "left" }: { photo: ComparePhoto; align?: "left" | "right" }) {
  return (
    <figcaption className={clsx("absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 text-white", align === "right" && "text-right")}>
      <span className="block text-sm font-semibold">{formatDayRu(photo.taken_on)}</span>
      {photo.weight_kg != null && <span className="block text-xs text-white/85">{kg(photo.weight_kg)}</span>}
    </figcaption>
  );
}

function Curtain({ before, after }: { before: ComparePhoto; after: ComparePhoto }) {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const moveTo = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setPos(Math.round(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100))));
  };
  return (
    <div
      ref={box}
      className="relative mx-auto aspect-[3/4] max-w-sm cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-2xl bg-surface-2"
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        moveTo(e.clientX);
      }}
      onPointerMove={(e) => dragging.current && moveTo(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={after.url} alt={`После: ${formatDayRu(after.taken_on)}`} draggable={false} className="absolute inset-0 size-full object-cover" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={before.url}
        alt={`До: ${formatDayRu(before.taken_on)}`}
        draggable={false}
        className="absolute inset-0 size-full object-cover"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      />
      <Tag className="left-2 top-2">До</Tag>
      <Tag className="right-2 top-2">После</Tag>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 z-[1] w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.5)]" style={{ left: `${pos}%` }}>
        <span className="absolute left-1/2 top-1/2 flex size-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-sm font-bold text-black shadow-lg">
          ↔
        </span>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex justify-between bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 text-white">
        <span>
          <span className="block text-sm font-semibold">{formatDayRu(before.taken_on)}</span>
          {before.weight_kg != null && <span className="block text-xs text-white/85">{kg(before.weight_kg)}</span>}
        </span>
        <span className="text-right">
          <span className="block text-sm font-semibold">{formatDayRu(after.taken_on)}</span>
          {after.weight_kg != null && <span className="block text-xs text-white/85">{kg(after.weight_kg)}</span>}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label="Шторка: сколько показать фото «до»"
        className="sr-only"
      />
    </div>
  );
}

export function PhotoDelta({ first, second }: { first: ComparePhoto; second: ComparePhoto }) {
  const days = daysBetween(first.taken_on, second.taken_on);
  const diff = first.weight_kg != null && second.weight_kg != null ? second.weight_kg - first.weight_kg : null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
      <span className="rounded-full bg-surface-2 px-3 py-1">
        {days} {plural(days, ["день", "дня", "дней"])} между фото
      </span>
      {diff != null && Math.abs(diff) >= 0.05 && (
        <span className="rounded-full px-3 py-1 font-semibold text-white" style={{ background: GAME_GRADIENT }}>
          {diff < 0 ? "−" : "+"}
          {kg(Math.abs(diff))}
        </span>
      )}
    </div>
  );
}
