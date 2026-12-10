"use client";

import clsx from "clsx";
import { useOptimistic, useState, useTransition } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { rateAdvice } from "@/app/actions/feedback";
import { REASON_LABELS, REASONS_FOR, type FeedbackReason, type FeedbackSection } from "@/lib/learning/stats";

export interface FeedbackValue {
  vote: number;
  reason: string | null;
}

/**
 * 👍 / 👎 under a part of the advice. A 👎 asks one quick "why" so the next advice can
 * change the right thing. Claude reads these every morning.
 */
export function AdviceFeedback({
  date,
  section,
  initial,
  label,
  className,
}: {
  date: string;
  section: FeedbackSection;
  initial: FeedbackValue | null;
  label?: string;
  className?: string;
}) {
  const [value, setValue] = useOptimistic<FeedbackValue | null, FeedbackValue | null>(initial, (_, next) => next);
  const [, startTransition] = useTransition();
  const [asking, setAsking] = useState(false);
  const [thanks, setThanks] = useState(false);

  const send = (next: FeedbackValue | null) =>
    startTransition(async () => {
      setValue(next);
      await rateAdvice(date, section, next ? (next.vote > 0 ? 1 : -1) : 0, (next?.reason as FeedbackReason | null) ?? null);
    });

  const up = value?.vote === 1;
  const down = value?.vote === -1;
  return (
    <div className={clsx("text-xs text-ink-2", className)}>
      <div className="flex items-center justify-end gap-1">
        {label && <span className="mr-1">{label}</span>}
        <button
          type="button"
          aria-label="Полезно"
          aria-pressed={up}
          onClick={() => {
            setAsking(false);
            setThanks(!up);
            send(up ? null : { vote: 1, reason: null });
          }}
          className={clsx("flex size-8 items-center justify-center rounded-lg transition active:scale-90", up ? "bg-good/15 text-good-ink" : "text-ink-3 hover:bg-surface-2")}
        >
          <ThumbsUp aria-hidden className="size-4" strokeWidth={up ? 2.5 : 1.75} />
        </button>
        <button
          type="button"
          aria-label="Не подходит"
          aria-pressed={down}
          onClick={() => {
            setThanks(false);
            if (down) {
              setAsking(false);
              send(null);
            } else {
              setAsking(true);
              send({ vote: -1, reason: null });
            }
          }}
          className={clsx("flex size-8 items-center justify-center rounded-lg transition active:scale-90", down ? "bg-critical/10 text-critical-ink" : "text-ink-3 hover:bg-surface-2")}
        >
          <ThumbsDown aria-hidden className="size-4" strokeWidth={down ? 2.5 : 1.75} />
        </button>
      </div>
      {down && asking && (
        <div className="mt-1.5 flex flex-wrap justify-end gap-1.5" role="group" aria-label="Что не так">
          {REASONS_FOR[section].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setAsking(false);
                setThanks(true);
                send({ vote: -1, reason: r });
              }}
              className={clsx(
                "rounded-full border px-2.5 py-1 text-xs transition active:scale-95",
                value?.reason === r ? "border-accent bg-accent-wash text-accent-ink" : "border-line bg-surface text-ink-2",
              )}
            >
              {REASON_LABELS[r]}
            </button>
          ))}
        </div>
      )}
      {down && !asking && value?.reason && (
        <p className="mt-1 text-right">
          {REASON_LABELS[value.reason as FeedbackReason]} ·{" "}
          <button type="button" className="text-accent-ink underline" onClick={() => setAsking(true)}>
            изменить
          </button>
        </p>
      )}
      {thanks && !asking && <p className="mt-1 text-right text-ink-3">Учту в следующих советах</p>}
    </div>
  );
}
