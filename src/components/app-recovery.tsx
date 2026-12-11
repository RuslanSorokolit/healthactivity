"use client";

import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import { buttonClass } from "./button-class";

/**
 * An app opened from the Home Screen has no reload button. These two helpers make sure a
 * screen never stays empty: a slow or stuck screen offers (and once tries) a reload, and an
 * app that comes back after a long break loads fresh, so it never shows yesterday's page
 * built by an older version of the site.
 */

const RELOAD_KEY = "app-auto-reload-at";
/** Hidden longer than this: reload on return. */
const STALE_AFTER_MS = 45 * 60_000;

function reload() {
  window.location.reload();
}

/** Reloads at most once a minute, so a page that is slow for real never loops. */
function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // Private mode without storage: a single reload is still better than an empty screen.
  }
  reload();
  return true;
}

/** Lives inside the loading placeholder: shows a way out when a screen takes too long. */
export function SlowLoadHint({ hintAfter = 8, reloadAfter = 20 }: { hintAfter?: number; reloadAfter?: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const hint = setTimeout(() => setSlow(true), hintAfter * 1000);
    const retry = setTimeout(() => {
      if (navigator.onLine !== false && document.visibilityState === "visible") reloadOnce();
    }, reloadAfter * 1000);
    return () => {
      clearTimeout(hint);
      clearTimeout(retry);
    };
  }, [hintAfter, reloadAfter]);

  if (!slow) return null;
  return (
    <div role="status" className="card flex flex-col items-center gap-3 rounded-3xl p-5 text-center">
      <p className="text-[15px] font-medium">Экран загружается дольше обычного</p>
      <p className="text-sm text-ink-2">Обычно помогает обновить его.</p>
      <button
        type="button"
        onClick={reload}
        className={buttonClass("primary")}
      >
        <RotateCw className="size-4" strokeWidth={2.4} />
        Обновить
      </button>
    </div>
  );
}

/** In the app layout: after a long break in the background, load the app fresh. */
export function ResumeRefresh() {
  useEffect(() => {
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
      } else if (hiddenAt && Date.now() - hiddenAt > STALE_AFTER_MS) {
        reload();
      }
    };
    // Restored from the back/forward cache: the page may be hours old.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && hiddenAt && Date.now() - hiddenAt > STALE_AFTER_MS) reload();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return null;
}
