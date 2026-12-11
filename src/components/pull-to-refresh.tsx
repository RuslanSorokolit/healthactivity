"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";

/** How far the circle comes down (px) before letting go refreshes the screen. */
const TRIGGER = 64;
const MAX_PULL = 96;
/** The finger travels about twice as far as the circle, like in native apps. */
const RESISTANCE = 0.5;

/** An app opened from the Home Screen: iOS gives it no pull-to-refresh of its own. */
function isInstalledApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

/**
 * A touch that starts here belongs to something else: the tab bar, the «Ещё» sheet or another
 * panel fixed on screen, or a list inside the page that is scrolled away from its top.
 */
function startsElsewhere(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.position === "fixed") return true;
    if (el.scrollTop > 0 && /(auto|scroll)/.test(style.overflowY)) return true;
  }
  return false;
}

/**
 * Pull down at the top of a page to load it again, as in Safari. Only in the installed app on
 * phones: in a browser tab Safari and Chrome already do this themselves. A refresh asks the
 * server for fresh data; if a new version of the app went out in the meantime, Next.js loads
 * the whole app again instead.
 */
export function PullToRefresh() {
  const router = useRouter();
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [isPending, startTransition] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    busy.current = isPending;
  }, [isPending]);

  useEffect(() => {
    if (!isInstalledApp()) return;
    let startX = 0;
    let startY = 0;
    let shown = 0;
    let active = false;

    const reset = () => {
      active = false;
      shown = 0;
      window.removeEventListener("touchmove", onMove);
    };

    function onMove(e: TouchEvent) {
      const t = e.touches[0];
      const dy = t.clientY - startY;
      const dx = t.clientX - startX;
      if (!active) {
        // The first move decides: a swipe up or sideways is ordinary scrolling.
        if (Math.abs(dy) < 3 && Math.abs(dx) < 3) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || window.scrollY > 0) {
          reset();
          return;
        }
        active = true;
        setDragging(true);
      }
      // Holds the page still (no iOS bounce) while the circle follows the finger.
      if (e.cancelable) e.preventDefault();
      shown = Math.max(0, Math.min(MAX_PULL, dy * RESISTANCE));
      setPull(shown);
    }

    const onStart = (e: TouchEvent) => {
      reset();
      if (e.touches.length !== 1 || busy.current || window.scrollY > 0) return;
      // The «Ещё» sheet or another panel is open over the page.
      if (document.documentElement.style.overflow === "hidden") return;
      if (startsElsewhere(e.target)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      // Listening to moves only during a possible pull keeps ordinary scrolling smooth.
      window.addEventListener("touchmove", onMove, { passive: false });
    };

    const onEnd = () => {
      const fire = active && shown >= TRIGGER;
      if (active) setDragging(false);
      reset();
      setPull(0);
      if (fire) {
        startTransition(async () => {
          // A short minimum, so a fast answer still shows that something happened.
          await new Promise((r) => setTimeout(r, 450));
          startTransition(() => router.refresh());
        });
      }
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      reset();
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [router]);

  // While refreshing the circle waits at the trigger point; afterwards it slides back up.
  const shown = isPending ? TRIGGER : pull;
  const ready = shown >= TRIGGER;
  return (
    <div
      aria-hidden={!isPending}
      className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center lg:hidden"
      style={{
        transform: `translateY(calc(env(safe-area-inset-top) + ${shown - 44}px))`,
        transition: dragging ? "none" : "transform 220ms ease-out",
      }}
    >
      <span
        role={isPending ? "status" : undefined}
        className="glass flex size-10 items-center justify-center rounded-full border border-line-2 shadow-lg shadow-black/40"
        style={{ opacity: Math.min(1, shown / TRIGGER), transition: dragging ? "none" : "opacity 220ms ease-out" }}
      >
        <RefreshCw
          aria-hidden
          className={clsx("size-5 transition-colors", ready ? "text-accent" : "text-ink-2", isPending && "animate-spin")}
          strokeWidth={2.4}
          style={isPending ? undefined : { transform: `rotate(${shown * 3.5}deg)` }}
        />
        {isPending && <span className="sr-only">Обновляю экран</span>}
      </span>
    </div>
  );
}
