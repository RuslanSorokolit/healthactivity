"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Camera, RotateCw, Trash2, X } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { addItem, addMeal, deleteItem, deleteMeal, reanalyzeMeal, updateItemGrams } from "@/app/actions/food";
import { Spinner, SubmitButton, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

/** Shrinks a photo to ~1.2 MP JPEG in the browser: faster upload, cheaper for Claude, same accuracy. */
async function resizeImage(file: File, maxSide = 1280, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", quality),
  );
}

export function AddMealForm({ date, isToday }: { date: string; isToday: boolean }) {
  const [state, dispatch] = useActionState<FormState, FormData>(addMeal, {});
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLocalError(null);
    const form = e.currentTarget;
    const fd = new FormData(form);
    const file = fileRef.current?.files?.[0];
    fd.delete("photo");
    if (file) {
      try {
        const blob = await resizeImage(file);
        fd.set("photo", new File([blob], "meal.jpg", { type: "image/jpeg" }));
      } catch {
        setLocalError("Не удалось прочитать фото. Попробуйте другое или сделайте снимок камерой.");
        return;
      }
    }
    if (!file && !String(fd.get("note") ?? "").trim()) {
      setLocalError("Сфотографируйте еду или опишите её словами.");
      return;
    }
    startTransition(() => {
      dispatch(fd);
    });
    form.reset();
    setPreview(null);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="date" value={date} />
      <input
        ref={fileRef}
        id="meal-photo"
        type="file"
        name="photo"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          setPreview(f ? URL.createObjectURL(f) : null);
        }}
      />
      {preview ? (
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Выбранное фото" className="max-h-64 w-full rounded-xl object-cover" />
          <button
            type="button"
            aria-label="Убрать фото"
            onClick={() => {
              if (fileRef.current) fileRef.current.value = "";
              setPreview(null);
            }}
            className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full bg-black/60 text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <label htmlFor="meal-photo" className={buttonClass("secondary") + " w-full cursor-pointer border-dashed py-6"}>
          <Camera aria-hidden className="size-5" />
          Сфотографировать или выбрать фото
        </label>
      )}
      <input name="note" className="field" maxLength={500} placeholder="Комментарий или описание без фото: «гречка 200 г, котлета»" />
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Приём пищи</span>
        <select name="meal_type" className="field" defaultValue="">
          <option value="">{isToday ? "Определить по времени" : "Не указан"}</option>
          <option value="breakfast">Завтрак</option>
          <option value="lunch">Обед</option>
          <option value="dinner">Ужин</option>
          <option value="snack">Перекус</option>
        </select>
      </label>
      {(localError || state.error) && <Notice tone="error">{localError ?? state.error}</Notice>}
      {state.ok && !pending && <Notice tone="ok">{state.ok}</Notice>}
      <button type="submit" disabled={pending} className={buttonClass("primary") + " w-full"}>
        {pending ? (
          <>
            <Spinner />
            Claude считает калории…
          </>
        ) : (
          "Добавить"
        )}
      </button>
    </form>
  );
}

export function GramsInput({ itemId, grams }: { itemId: string; grams: number }) {
  const [pending, start] = useTransition();
  const [value, setValue] = useState(String(grams));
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

export function MealActions({ mealId, canRetry }: { mealId: string; canRetry: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-1">
      {canRetry && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await reanalyzeMeal(mealId);
              setError(r.error ?? null);
            })
          }
          className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm text-accent-ink hover:bg-surface-2 disabled:opacity-50"
        >
          {pending ? <Spinner /> : <RotateCw className="size-4" />}
          Пересчитать
        </button>
      )}
      <button
        type="button"
        aria-label="Удалить приём пищи"
        disabled={pending}
        onClick={() => {
          if (confirm("Удалить этот приём пищи?")) start(() => deleteMeal(mealId));
        }}
        className="flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-50"
      >
        <Trash2 className="size-4" />
      </button>
      {error && <span className="text-xs text-critical-ink">{error}</span>}
    </div>
  );
}

export function AddItemForm({ mealId }: { mealId: string }) {
  const [state, action] = useActionState<FormState, FormData>(addItem, {});
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm text-accent-ink">Добавить продукт вручную</summary>
      <form action={action} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <input type="hidden" name="meal_id" value={mealId} />
        <input name="name" className="field col-span-2 sm:col-span-3" placeholder="Название" required maxLength={120} />
        <input name="grams" className="field" inputMode="decimal" placeholder="Граммы" required />
        <input name="kcal_per_100g" className="field" inputMode="decimal" placeholder="ккал на 100 г" />
        <input name="protein_per_100g" className="field" inputMode="decimal" placeholder="Белки на 100 г" />
        <input name="fat_per_100g" className="field" inputMode="decimal" placeholder="Жиры на 100 г" />
        <input name="carbs_per_100g" className="field" inputMode="decimal" placeholder="Углеводы на 100 г" />
        <div className="col-span-2 sm:col-span-3">
          {state.error && <Notice tone="error">{state.error}</Notice>}
          <SubmitButton variant="secondary" pendingText="Добавляю…" className="mt-1">
            Добавить
          </SubmitButton>
        </div>
      </form>
    </details>
  );
}
