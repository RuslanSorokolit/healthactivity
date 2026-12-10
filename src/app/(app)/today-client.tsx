"use client";

import clsx from "clsx";
import { useActionState, useEffect, useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, RefreshCw, Sparkles } from "lucide-react";
import { generateRecommendation, saveCheckin, syncNow, toggleTask } from "@/app/actions/today";
import type { FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export function SyncButton() {
  const [state, action] = useActionState<FormState, FormData>(syncNow, {});
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <SubmitButton variant="secondary" pendingText="Обновляю…" className="min-h-10 px-3 text-sm">
        <RefreshCw aria-hidden className="size-4" />
        Обновить
      </SubmitButton>
      {state.error && <span className="max-w-56 text-right text-xs text-critical-ink">{state.error}</span>}
      {state.ok && <span className="max-w-56 text-right text-xs text-ink-2">{state.ok}</span>}
    </form>
  );
}

export function RecommendButton({ label, variant = "primary" }: { label: string; variant?: "primary" | "ghost" }) {
  const [state, action] = useActionState<FormState, FormData>(generateRecommendation, {});
  return (
    <form action={action} className="space-y-2">
      <SubmitButton variant={variant} pendingText="Claude думает, обычно до минуты…" className={variant === "ghost" ? "min-h-9 px-0 text-sm" : "w-full"}>
        <Sparkles aria-hidden className="size-4" />
        {label}
      </SubmitButton>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </form>
  );
}

export function TaskList({ date, tasks, state }: { date: string; tasks: Array<{ id: string; title: string }>; state: Record<string, boolean> }) {
  const [optimistic, setOptimistic] = useOptimistic(state, (cur, [id, done]: [string, boolean]) => ({ ...cur, [id]: done }));
  const [, startTransition] = useTransition();
  return (
    <ul className="space-y-1">
      {tasks.map((t) => {
        const done = Boolean(optimistic[t.id]);
        return (
          <li key={t.id}>
            <button
              type="button"
              aria-pressed={done}
              onClick={() =>
                startTransition(async () => {
                  setOptimistic([t.id, !done]);
                  await toggleTask(date, t.id, !done);
                })
              }
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-surface-2"
            >
              <span
                className={clsx(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border-2",
                  done ? "border-good bg-good text-white" : "border-line",
                )}
              >
                {done && <Check aria-hidden className="size-4" strokeWidth={3} />}
              </span>
              <span className={clsx("text-[15px]", done && "text-ink-2 line-through")}>{t.title}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Re-renders the page every few seconds while a background job runs. */
export function AutoRefresh({ seconds = 8, maxMinutes = 5 }: { seconds?: number; maxMinutes?: number }) {
  const router = useRouter();
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => {
      if (Date.now() - started > maxMinutes * 60_000) return clearInterval(id);
      router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds, maxMinutes]);
  return null;
}

const SCALES = [
  { key: "energy", label: "Энергия" },
  { key: "mood", label: "Настроение" },
  { key: "focus", label: "Фокус" },
] as const;

export function CheckinForm({ initial }: { initial: { energy?: number | null; mood?: number | null; focus?: number | null; note?: string | null } | null }) {
  const [state, action] = useActionState<FormState, FormData>(saveCheckin, {});
  return (
    <form action={action} className="space-y-3">
      {SCALES.map(({ key, label }) => (
        <fieldset key={key} className="flex items-center justify-between gap-3">
          <legend className="sr-only">{label}</legend>
          <span className="text-sm">{label}</span>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((v) => (
              <label key={v} className="cursor-pointer">
                <input type="radio" name={key} value={v} defaultChecked={initial?.[key] === v} className="peer sr-only" />
                <span className="flex size-9 items-center justify-center rounded-lg border border-line text-sm peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {v}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <input name="note" defaultValue={initial?.note ?? ""} placeholder="Заметка: болит колено, плохо спал из-за жары…" className="field text-sm" maxLength={500} />
      <div className="flex items-center gap-3">
        <SubmitButton variant="secondary" pendingText="Сохраняю…" className="min-h-10 text-sm">
          Сохранить
        </SubmitButton>
        {state.ok && <span className="text-sm text-ink-2">{state.ok}</span>}
        {state.error && <span className="text-sm text-critical-ink">{state.error}</span>}
      </div>
    </form>
  );
}
