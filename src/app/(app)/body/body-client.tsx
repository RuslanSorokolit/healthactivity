"use client";

import { useActionState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { addWaist, addWeight, clearWeightGoal, deleteWaist, deleteWeight, setWeightGoal } from "@/app/actions/body";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export function WeightForm({ today }: { today: string }) {
  const [state, action] = useActionState<FormState, FormData>(addWeight, {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Вес, кг</span>
          <input className="field" name="weight_kg" inputMode="decimal" placeholder="82,4" required autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Дата</span>
          <input className="field" name="date" type="date" defaultValue={today} max={today} />
        </label>
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-accent-ink">Жир, талия, заметка</summary>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-sm text-ink-2">Жир, %</span>
            <input className="field" name="body_fat_pct" inputMode="decimal" autoComplete="off" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm text-ink-2">Талия, см</span>
            <input className="field" name="waist_cm" inputMode="decimal" autoComplete="off" />
          </label>
          <label className="col-span-2 block">
            <span className="mb-1 block text-sm text-ink-2">Заметка</span>
            <input className="field" name="note" maxLength={200} placeholder="Утром натощак" />
          </label>
        </div>
      </details>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton pendingText="Сохраняю…">Записать</SubmitButton>
      <p className="text-xs text-ink-2">Точнее всего взвешиваться утром, после туалета, до еды.</p>
    </form>
  );
}

export function GoalForm({ current }: { current: { target: number; target_date: string | null } | null }) {
  const [state, action] = useActionState<FormState, FormData>(setWeightGoal, {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Цель, кг</span>
          <input className="field" name="target" inputMode="decimal" defaultValue={current?.target ?? ""} required autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">К дате (необязательно)</span>
          <input className="field" name="target_date" type="date" defaultValue={current?.target_date ?? ""} />
        </label>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton variant="secondary" pendingText="Сохраняю…">
        {current ? "Изменить цель" : "Поставить цель"}
      </SubmitButton>
    </form>
  );
}

export function ClearGoalButton() {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(() => clearWeightGoal())} className="text-sm text-critical-ink disabled:opacity-50">
      Убрать цель
    </button>
  );
}

export function DeleteWeightButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => start(() => deleteWeight(id))}
      aria-label="Удалить запись"
      className="flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-50"
    >
      <Trash2 className="size-4" />
    </button>
  );
}

/** «Талия»: one number in centimetres and a button (no weight needed). */
export function WaistForm({ placeholder, buttonText = "Записать" }: { placeholder?: string; buttonText?: string }) {
  const [state, action] = useActionState<FormState, FormData>(addWaist, {});
  return (
    <form action={action} className="space-y-2">
      <div className="flex items-end gap-2">
        <label className="block min-w-0 flex-1">
          <span className="mb-1 block text-sm text-ink-2">Талия, см</span>
          <input className="field" name="waist_cm" inputMode="decimal" placeholder={placeholder ?? "90"} required autoComplete="off" />
        </label>
        <SubmitButton variant="secondary" pendingText="Сохраняю…" className="shrink-0">
          {buttonText}
        </SubmitButton>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && <Notice tone="ok">{state.ok}</Notice>}
    </form>
  );
}

export function DeleteWaistButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => start(() => deleteWaist(id))}
      aria-label="Удалить замер талии"
      className="flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-50"
    >
      <Trash2 className="size-4" />
    </button>
  );
}
