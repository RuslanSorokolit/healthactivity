"use client";

import { useEffect, useState } from "react";
import { RESEND_AFTER_S } from "@/lib/signup/limits";

/** Hidden field that only bots fill in, and the signed time stamp of when the page was shown. */
export function BotFields({ token }: { token: string }) {
  return (
    <>
      <input type="hidden" name="t" value={token} />
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Компания
          <input name="company" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
    </>
  );
}

/** The 6-digit code box: big digits, number keyboard, and iPhone offers the code from Mail. */
export function CodeInput() {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-ink-2">Код из письма</span>
      <input
        className="field text-center font-mono text-2xl tracking-[0.4em]"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]*"
        maxLength={7}
        placeholder="••••••"
        required
        autoFocus
      />
    </label>
  );
}

/** Seconds left before another code may be asked for. */
export function useResendCountdown(sent: number | undefined): number {
  const [now, setNow] = useState(() => sent ?? 0);
  useEffect(() => {
    if (!sent) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sent]);
  if (!sent) return 0;
  // Before the first tick `now` may be older than the send time.
  return Math.max(0, Math.ceil((sent + RESEND_AFTER_S * 1000 - Math.max(now, sent)) / 1000));
}
