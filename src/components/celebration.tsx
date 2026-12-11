"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { markCelebrated } from "@/app/actions/game";
import { isPhotoAvatar, levelFrame } from "@/lib/photos";
import { Avatar, AwardMedal, Bubbles, GAME_GRADIENT, tierName } from "./game";

export interface CelebrationAward {
  code: string;
  tier: number;
  emoji: string;
  title: string;
  tiers: number[];
  what: string;
}

/** Levels where the photo frame changes. */
const LEVEL_UPGRADES = new Set([5, 10, 20]);

const COLORS = ["#257de0", "#f47230", "#0aac23", "#e7a90d", "#a855f7", "#e11d74", "#06b6d4"];

/** A short burst of confetti on a canvas over the whole screen. */
function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const parts = Array.from({ length: 140 }, () => ({
      x: w / 2 + (Math.random() - 0.5) * 80,
      y: h * 0.38,
      vx: (Math.random() - 0.5) * 14,
      vy: -Math.random() * 15 - 5,
      size: 5 + Math.random() * 6,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      round: Math.random() < 0.3,
    }));
    const started = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const elapsed = t - started;
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.vy += 0.35;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - elapsed / 3200);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        }
        ctx.restore();
      }
      if (elapsed < 3200) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[60] h-full w-full" />;
}

/** Shown once after new awards or a new level; closing marks them as seen. */
export function Celebration({
  awards,
  level,
  levelTitle,
  me,
}: {
  awards: CelebrationAward[];
  level: number | null;
  levelTitle: string | null;
  me?: { id: string; name: string; avatar: string | null };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(true);
  const [pending, start] = useTransition();

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  const close = () =>
    start(async () => {
      await markCelebrated(level ?? 0);
      dialog.current?.close();
      setOpen(false);
    });

  if (!open) return null;
  const single = awards.length === 1 ? awards[0] : null;
  const heading = level && !awards.length ? "Новый уровень!" : awards.length > 1 ? `Новые награды: ${awards.length}` : "Новая награда!";

  return (
    <>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        aria-labelledby="celebration-title"
        // Never taller than the screen: the awards scroll inside, the button always stays visible.
        className="m-auto max-h-[calc(100dvh-1.5rem)] w-[min(92vw,26rem)] flex-col overflow-hidden rounded-3xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm open:flex"
      >
        {/* Confetti only for a new level; awards are celebrated more quietly. */}
        {level && <Confetti />}
        <div className="relative shrink-0 overflow-hidden px-6 pb-6 pt-7 text-center text-white" style={{ background: GAME_GRADIENT }}>
          <Bubbles />
          <h2 id="celebration-title" className="relative text-2xl font-bold">
            {heading}
          </h2>
          <p className="relative mt-1 text-sm text-white/85">{level && !awards.length ? "Новое звание за ваши старания" : "Так держать!"}</p>
          {level && (
            <div className="animate-pop-in relative mt-5 flex flex-col items-center">
              {me && isPhotoAvatar(me.avatar) ? (
                <Avatar id={me.id} name={me.name} avatar={me.avatar} size={112} level={level} eager />
              ) : (
                <span className="relative flex size-24 items-center justify-center rounded-full bg-white/20 text-5xl ring-4 ring-white/70">
                  ⭐
                  <span className="absolute -bottom-2 rounded-full bg-white px-2.5 py-0.5 text-sm font-bold text-xp">{level}</span>
                </span>
              )}
              <p className="mt-4 text-[15px]">
                Уровень <b>{level}</b>
                {levelTitle && <> · звание «{levelTitle}»</>}
              </p>
              {LEVEL_UPGRADES.has(level) && <p className="mt-1 text-sm font-semibold">Новая рамка для фото: {levelFrame(level).name.toLowerCase()}!</p>}
            </div>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 text-center">
          {single && (
            <div className="animate-pop-in mt-6 flex flex-col items-center" style={{ animationDelay: level ? "250ms" : undefined }}>
              <AwardMedal def={single} tier={single.tier} size={112} />
              <p className="mt-5 text-lg font-semibold">
                {single.title}
                {tierName(single.tier, single.tiers.length) && <span className="font-normal text-ink-2"> · {tierName(single.tier, single.tiers.length)}</span>}
              </p>
              <p className="mt-1 text-sm text-ink-2">{single.what}</p>
            </div>
          )}

          {awards.length > 1 && (
            <ul className="mt-6 grid w-full grid-cols-3 gap-x-2 gap-y-4 py-1">
              {awards.map((a, i) => (
                <li key={`${a.code}${a.tier}`} className="animate-pop-in flex flex-col items-center" style={{ animationDelay: `${i * 70}ms` }}>
                  <AwardMedal def={a} tier={a.tier} size={60} />
                  <span className="mt-2 text-xs font-medium leading-tight">{a.title}</span>
                  {tierName(a.tier, a.tiers.length) && <span className="text-[11px] text-ink-3">{tierName(a.tier, a.tiers.length)}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="shrink-0 px-6 pb-6 pt-5 text-center">
          <button
            type="button"
            // Focus lands on the button, not on the scrolling list (which drew a white frame).
            autoFocus
            onClick={close}
            disabled={pending}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl text-base font-semibold text-white shadow-lg shadow-accent/25 transition active:scale-[0.98] disabled:opacity-60"
            style={{ background: GAME_GRADIENT }}
          >
            Ура! 🎉
          </button>
          <p className="mt-3 text-xs text-ink-3">Все награды и прогресс к следующим ступеням: «Прогресс» → «Награды».</p>
        </div>
      </dialog>
    </>
  );
}
