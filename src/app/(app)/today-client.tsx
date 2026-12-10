"use client";

import clsx from "clsx";
import { useActionState, useEffect, useOptimistic, useState, useTransition } from "react";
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
      <SubmitButton variant="secondary" pendingText="Обновляю…" className="min-h-10 px-3 text-sm" aria-label="Обновить данные с часов">
        <RefreshCw aria-hidden className="size-4" />
        <span className="hidden sm:inline">Обновить</span>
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
  const [flash, setFlash] = useState<{ id: string; text: string; key: number } | null>(null);
  const doneCount = tasks.filter((t) => optimistic[t.id]).length;
  return (
    <>
      <div className="mb-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full rounded-full bg-[linear-gradient(90deg,var(--good),#a3e635)] transition-[width] duration-500" style={{ width: `${tasks.length ? (doneCount / tasks.length) * 100 : 0}%` }} />
        </div>
        <span className="tabular text-xs text-ink-2">
          {doneCount}/{tasks.length}
        </span>
      </div>
      <ul className="space-y-1">
        {tasks.map((t) => {
          const done = Boolean(optimistic[t.id]);
          return (
            <li key={t.id}>
              <button
                type="button"
                aria-pressed={done}
                onClick={() => {
                  if (!done) {
                    const all = tasks.length >= 3 && doneCount + 1 === tasks.length;
                    setFlash({ id: t.id, text: all ? "+10 🎉" : "+5", key: Date.now() });
                  }
                  startTransition(async () => {
                    setOptimistic([t.id, !done]);
                    await toggleTask(date, t.id, !done);
                  });
                }}
                className="relative flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 text-left transition-colors hover:bg-surface-2"
              >
                <span
                  className={clsx(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition",
                    done ? "animate-pop-in border-good bg-good text-on-accent" : "border-ink-3/60",
                  )}
                >
                  {done && <Check aria-hidden className="size-4" strokeWidth={3} />}
                </span>
                <span className={clsx("flex-1 text-[15px] leading-snug", done && "text-ink-3 line-through")}>{t.title}</span>
                {flash?.id === t.id && (
                  <span key={flash.key} aria-hidden className="animate-float-up pointer-events-none absolute right-3 top-1 text-sm font-bold text-good-ink">
                    {flash.text}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-xs text-ink-3">5 очков за задачу, ещё 5 за все сразу.</p>
    </>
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
          <span className="text-[15px] font-medium">{label}</span>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((v) => (
              <label key={v} className="cursor-pointer">
                <input type="radio" name={key} value={v} defaultChecked={initial?.[key] === v} className="peer sr-only" />
                <span className="tabular flex size-10 items-center justify-center rounded-xl border border-line bg-surface-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-surface-3 peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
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
