"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Camera, PencilLine, Plus, RotateCw, Trash2, X } from "lucide-react";
import clsx from "clsx";
import type { FormState } from "@/app/actions/auth";
import { addItem, addMeal, deleteItem, deleteMeal, reanalyzeMeal, refineMeal, repeatMeal, scaleMeal, setMealType, updateItemGrams } from "@/app/actions/food";
import { Spinner, SubmitButton, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { resizeImage } from "@/lib/image-client";
import { MEAL_LABEL, MEAL_TYPES, PORTION_FACTORS } from "@/lib/food/rules";

/**
 * One tap: the camera opens, the photo goes straight to Claude (no second button), and the
 * meal appears in the list with a spinner. "Словами" adds a meal from a description.
 */
export function MealCapture({ date, compact = false }: { date: string; compact?: boolean }) {
  const [state, dispatch] = useActionState<FormState, FormData>(addMeal, {});
  const [pending, startTransition] = useTransition();
  const [preparing, setPreparing] = useState(false);
  const [text, setText] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = pending || preparing;

  const send = (fd: FormData) => {
    fd.set("date", date);
    startTransition(() => dispatch(fd));
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setLocalError(null);
    setPreparing(true);
    try {
      const blob = await resizeImage(file);
      const fd = new FormData();
      fd.set("photo", new File([blob], "meal.jpg", { type: "image/jpeg" }));
      send(fd);
    } catch {
      setLocalError("Не удалось прочитать фото. Попробуйте другое или сделайте снимок камерой.");
    } finally {
      setPreparing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const onText = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (!String(fd.get("note") ?? "").trim()) {
      setLocalError("Опишите, что съели: например, «овсянка 60 г, банан, кофе с молоком».");
      return;
    }
    setLocalError(null);
    send(fd);
    e.currentTarget.reset();
    setText(false);
  };

  return (
    <div className="@container space-y-3">
      <input ref={fileRef} id={`meal-photo-${compact ? "c" : "f"}`} type="file" accept="image/*" className="sr-only" onChange={(e) => onPhoto(e.target.files?.[0])} disabled={busy} />
      <div className={clsx("grid gap-2", compact ? "grid-cols-[1fr_auto]" : "grid-cols-1 sm:grid-cols-[1fr_auto]")}>
        <label
          htmlFor={`meal-photo-${compact ? "c" : "f"}`}
          aria-disabled={busy}
          className={clsx(buttonClass("primary"), "cursor-pointer", compact ? "min-h-12" : "min-h-14 text-base", busy && "pointer-events-none opacity-70")}
        >
          {busy ? <Spinner /> : <Camera aria-hidden className="size-5" />}
          {preparing ? "Готовлю фото…" : pending ? "Отправляю…" : "Сфотографировать еду"}
        </label>
        <button type="button" onClick={() => setText((v) => !v)} aria-expanded={text} className={clsx(buttonClass("secondary"), compact ? "min-h-12 px-3.5" : "min-h-14")}>
          <PencilLine aria-hidden className="size-4" />
          {/* Icon only where the card is narrow (phones, the side column of a small laptop). */}
          <span className={compact ? "sr-only @[22rem]:not-sr-only" : undefined}>Словами</span>
        </button>
      </div>
      {text && (
        <form onSubmit={onText} className="space-y-2">
          <textarea name="note" className="field min-h-20" maxLength={500} placeholder="Например: гречка с курицей, салат" autoFocus />
          <button type="submit" disabled={busy} className={buttonClass("primary") + " w-full"}>
            Добавить
          </button>
        </form>
      )}
      {(localError || state.error) && <Notice tone="error">{localError ?? state.error}</Notice>}
      {state.ok && !busy && <Notice tone="ok">{state.ok}</Notice>}
    </div>
  );
}

export function RepeatChips({ items, date }: { items: Array<{ id: string; title: string; kcal: number }>; date: string }) {
  const [pending, start] = useTransition();
  const [active, setActive] = useState<string | null>(null);
  const [msg, setMsg] = useState<FormState>({});
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.07em] text-ink-3">Съели снова? Одним касанием, без Claude</p>
      <div className="flex flex-wrap gap-2">
        {items.map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={pending}
            onClick={() => {
              setActive(m.id);
              start(async () => setMsg(await repeatMeal(m.id, date)));
            }}
            className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3 disabled:opacity-60"
          >
            {pending && active === m.id ? <Spinner /> : <Plus aria-hidden className="size-3.5 text-accent-ink" />}
            <span className="truncate">{m.title}</span>
            <span className="tabular shrink-0 text-ink-3">{Math.round(m.kcal)}</span>
          </button>
        ))}
      </div>
      {msg.error && <p className="mt-2 text-xs text-critical-ink">{msg.error}</p>}
      {msg.ok && !pending && <p className="mt-2 text-xs text-ink-2">{msg.ok}</p>}
    </div>
  );
}

export function MealTypeSelect({ mealId, value, time }: { mealId: string; value: string | null; time: string }) {
  const [pending, start] = useTransition();
  return (
    <label className="inline-flex items-center gap-1 text-xs text-ink-2">
      <span className="sr-only">Приём пищи</span>
      <select
        value={value ?? ""}
        disabled={pending}
        onChange={(e) => start(() => setMealType(mealId, e.target.value))}
        className="-ml-0.5 cursor-pointer appearance-none rounded bg-transparent pr-0.5 text-xs text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink"
      >
        {!value && <option value="">Приём пищи</option>}
        {MEAL_TYPES.map((t) => (
          <option key={t} value={t}>
            {MEAL_LABEL[t]}
          </option>
        ))}
      </select>
      <span>· {time}</span>
    </label>
  );
}

/** Under a meal: portion buttons, a clarification in words, recount, add a product, delete. */
export function MealTools({ mealId, ready, canRetry }: { mealId: string; ready: boolean; canRetry: boolean }) {
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<"refine" | "add" | null>(null);
  const [msg, setMsg] = useState<FormState>({});
  const run = (fn: () => Promise<FormState | void>) =>
    start(async () => {
      const r = await fn();
      setMsg(r ?? {});
    });

  return (
    <div className="mt-3 space-y-2.5">
      {ready && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-xs text-ink-3">Порция:</span>
          {PORTION_FACTORS.map((p) => (
            <button
              key={p.factor}
              type="button"
              disabled={pending}
              onClick={() => run(() => scaleMeal(mealId, p.factor))}
              className="tabular inline-flex h-8 min-w-10 items-center justify-center rounded-full bg-surface-3 px-2.5 text-[13px] font-semibold hover:bg-white/10 disabled:opacity-50"
              aria-label={p.factor < 1 ? `Съели ${p.label} порции` : `Порция больше в ${p.label.replace("×", "")} раза`}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {canRetry && (
          <button type="button" disabled={pending} onClick={() => setOpen(open === "refine" ? null : "refine")} aria-expanded={open === "refine"} className={toolClass}>
            <PencilLine aria-hidden className="size-4" />
            Уточнить
          </button>
        )}
        {canRetry && (
          <button type="button" disabled={pending} onClick={() => run(() => reanalyzeMeal(mealId))} className={toolClass}>
            {pending ? <Spinner /> : <RotateCw aria-hidden className="size-4" />}
            Пересчитать
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => setOpen(open === "add" ? null : "add")} aria-expanded={open === "add"} className={toolClass}>
          <Plus aria-hidden className="size-4" />
          Продукт
        </button>
        <button
          type="button"
          aria-label="Удалить приём пищи"
          disabled={pending}
          onClick={() => {
            if (confirm("Удалить этот приём пищи?")) run(() => deleteMeal(mealId));
          }}
          className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink-2 disabled:opacity-50"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      {open === "refine" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const text = String(new FormData(e.currentTarget).get("text") ?? "");
            run(async () => {
              const r = await refineMeal(mealId, text);
              if (!r.error) setOpen(null);
              return r;
            });
          }}
          className="space-y-2"
        >
          <input name="text" className="field" maxLength={300} placeholder="Например: это гречка, без масла" autoFocus />
          <button type="submit" disabled={pending} className={buttonClass("secondary") + " w-full"}>
            {pending ? <Spinner /> : null}
            Пересчитать с уточнением
          </button>
        </form>
      )}
      {open === "add" && <AddItemForm mealId={mealId} />}
      {msg.error && <p className="text-xs text-critical-ink">{msg.error}</p>}
    </div>
  );
}

const toolClass = "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-accent-ink hover:bg-surface-2 disabled:opacity-50";

export function GramsInput({ itemId, grams }: { itemId: string; grams: number }) {
  const [pending, start] = useTransition();
  const [value, setValue] = useState(String(grams));
  const [seen, setSeen] = useState(grams);
  // A portion button changes grams on the server: show the new number.
  if (seen !== grams) {
    setSeen(grams);
    setValue(String(grams));
  }
  const commit = () => {
    const n = Number(value.replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n === grams) {
      setValue(String(grams));
      return;
    }
    start(() => updateItemGrams(itemId, n));
  };
  return (
    <label className="flex items-center gap-1">
      <span className="sr-only">Граммы</span>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        inputMode="decimal"
        className="tabular w-16 rounded-lg border border-line bg-surface px-2 py-1 text-right text-[16px]"
        aria-busy={pending}
      />
      <span className="text-sm text-ink-2">г</span>
    </label>
  );
}

export function DeleteItemButton({ itemId }: { itemId: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" aria-label="Удалить продукт" disabled={pending} onClick={() => start(() => deleteItem(itemId))} className="flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-50">
      <X className="size-4" />
    </button>
  );
}

export function AddItemForm({ mealId }: { mealId: string }) {
  const [state, action] = useActionState<FormState, FormData>(addItem, {});
  return (
    <form action={action} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <input type="hidden" name="meal_id" value={mealId} />
      <input name="name" className="field col-span-2 sm:col-span-3" placeholder="Название" required maxLength={120} />
      <input name="grams" className="field" inputMode="decimal" placeholder="Граммы" required />
      <input name="kcal_per_100g" className="field" inputMode="decimal" placeholder="ккал/100 г" />
      <input name="protein_per_100g" className="field" inputMode="decimal" placeholder="Белки/100 г" />
      <input name="fat_per_100g" className="field" inputMode="decimal" placeholder="Жиры/100 г" />
      <input name="carbs_per_100g" className="field" inputMode="decimal" placeholder="Углев./100 г" />
      <div className="col-span-2 sm:col-span-3">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {state.ok && <p className="text-xs text-ink-2">{state.ok}</p>}
        <SubmitButton variant="secondary" pendingText="Добавляю…" className="mt-1 w-full">
          Добавить продукт
        </SubmitButton>
      </div>
    </form>
  );
}
