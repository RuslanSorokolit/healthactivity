"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { Camera, Lock, Trash2 } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { addBodyPhoto, deleteBodyPhoto } from "@/app/actions/photos";
import { Spinner, buttonClass } from "@/components/submit-button";
import { GAME_GRADIENT } from "@/components/game";
import { Notice } from "@/components/ui";
import { jpegFile, resizeImage } from "@/lib/image-client";
import { daysBetween, formatDayRu, plural, shortDateRu } from "@/lib/utils/dates";

export interface ProgressPhoto {
  id: string;
  url: string;
  taken_on: string;
  weight_kg: number | null;
}

const kg = (v: number) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")} кг`;

/** Private "before / after" photos: two side by side with the weight change, a strip of all photos, upload. */
export function ProgressPhotos({ photos, today }: { photos: ProgressPhoto[]; today: string }) {
  const [pair, setPair] = useState<[string | null, string | null]>([null, null]);
  const byId = new Map(photos.map((p) => [p.id, p]));
  // Default: the first photo against the latest. A deleted choice falls back to them.
  const a = (pair[0] && byId.get(pair[0])) || photos[0] || null;
  const b = (pair[1] && byId.get(pair[1])) || photos.at(-1) || null;
  const [before, after] = a && b && a.taken_on > b.taken_on ? [b, a] : [a, b];
  const comparing = Boolean(before && after && before.id !== after.id);

  // A tapped photo replaces the nearer end of the comparison (earlier → "before", later → "after").
  const pick = (p: ProgressPhoto) => {
    if (!before || !after || p.id === before.id || p.id === after.id) return;
    if (p.taken_on <= before.taken_on) return setPair([p.id, after.id]);
    if (p.taken_on >= after.taken_on) return setPair([before.id, p.id]);
    return daysBetween(before.taken_on, p.taken_on) < daysBetween(p.taken_on, after.taken_on) ? setPair([p.id, after.id]) : setPair([before.id, p.id]);
  };

  return (
    <div className="space-y-4">
      {photos.length === 0 && (
        <div className="relative overflow-hidden rounded-2xl p-4 text-white" style={{ background: GAME_GRADIENT }}>
          <p className="text-[15px] font-semibold">Сделайте первое фото «до» 📸</p>
          <p className="mt-1 text-sm text-white/90">
            Встаньте в полный рост, в одном и том же месте и позе, лучше утром. Через 2–4 недели добавьте следующее, и приложение покажет их рядом с изменением веса.
          </p>
        </div>
      )}

      {after && (
        <div>
          <div className={clsx("grid gap-2", comparing ? "grid-cols-2" : "mx-auto max-w-[16rem] grid-cols-1")}>
            {(comparing ? [before!, after] : [after]).map((p, i) => (
              <figure key={p.id} className="relative overflow-hidden rounded-2xl bg-surface-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Фото от ${formatDayRu(p.taken_on)}`} className="aspect-[3/4] w-full object-cover" />
                <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                  {comparing ? (i === 0 ? "До" : "После") : "Первое фото"}
                </span>
                <DeleteChip photo={p} />
                <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 text-white">
                  <span className="block text-sm font-semibold">{formatDayRu(p.taken_on)}</span>
                  {p.weight_kg != null && <span className="block text-xs text-white/85">{kg(p.weight_kg)}</span>}
                </figcaption>
              </figure>
            ))}
          </div>
          {comparing ? <Delta first={before!} second={after} /> : <p className="mt-2 text-center text-sm text-ink-2">Добавьте следующее фото через 2–4 недели, и здесь появится сравнение.</p>}
        </div>
      )}

      {photos.length > 2 && (
        <div>
          <p className="mb-1.5 text-xs text-ink-2">Все фото. Нажмите на любое, чтобы сравнить с ним:</p>
          <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {photos.map((p) => {
              const active = p.id === before?.id || p.id === after?.id;
              return (
                <li key={p.id} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => pick(p)}
                    className={clsx("block w-16 overflow-hidden rounded-xl border-2", active ? "border-accent" : "border-transparent")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={`Фото от ${formatDayRu(p.taken_on)}`} loading="lazy" className="aspect-[3/4] w-full object-cover" />
                    <span className="tabular block bg-surface-2 py-0.5 text-center text-[11px]">{shortDateRu(p.taken_on)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <UploadProgressPhoto today={today} />
    </div>
  );
}

function DeleteChip({ photo }: { photo: ProgressPhoto }) {
  const [armed, setArmed] = useState(false);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => (armed ? start(() => deleteBodyPhoto(photo.id)) : setArmed(true))}
      onBlur={() => setArmed(false)}
      aria-label={armed ? "Подтвердить удаление" : "Удалить фото"}
      className={clsx(
        "absolute right-2 top-2 flex h-7 items-center justify-center gap-1 rounded-full text-white backdrop-blur-sm transition",
        armed ? "bg-critical px-2.5 text-xs font-semibold" : "w-7 bg-black/45",
      )}
    >
      {pending ? <Spinner /> : armed ? "Удалить?" : <Trash2 className="size-3.5" />}
    </button>
  );
}

function Delta({ first, second }: { first: ProgressPhoto; second: ProgressPhoto }) {
  const days = daysBetween(first.taken_on, second.taken_on);
  const diff = first.weight_kg != null && second.weight_kg != null ? second.weight_kg - first.weight_kg : null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
      <span className="rounded-full bg-surface-2 px-3 py-1">
        {days} {plural(days, ["день", "дня", "дней"])} между фото
      </span>
      {diff != null && Math.abs(diff) >= 0.05 && (
        <span className="rounded-full px-3 py-1 font-semibold text-white" style={{ background: GAME_GRADIENT }}>
          {diff < 0 ? "−" : "+"}
          {kg(Math.abs(diff))}
        </span>
      )}
    </div>
  );
}

function UploadProgressPhoto({ today }: { today: string }) {
  const [state, dispatch] = useActionState<FormState, FormData>(addBodyPhoto, {});
  const [pending, start] = useTransition();
  const [date, setDate] = useState(today);
  const [localError, setLocalError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Дата снимка</span>
          <input className="field" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} />
        </label>
        <button type="button" disabled={pending} onClick={() => input.current?.click()} className={buttonClass("primary")}>
          {pending ? <Spinner /> : <Camera className="size-4" aria-hidden />}
          {pending ? "Загружаю…" : "Добавить фото"}
        </button>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-ink-2">
        <Lock className="size-3.5" aria-hidden />
        Эти фото видите только вы. Вес подставится сам, если он записан в пределах 3 дней от снимка.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setLocalError(null);
          let blob: Blob;
          try {
            blob = await resizeImage(f, 1600, 0.85);
          } catch {
            setLocalError("Не удалось прочитать фото. Попробуйте другое.");
            return;
          }
          const fd = new FormData();
          fd.set("date", date);
          fd.set("photo", jpegFile(blob, "progress.jpg"));
          start(() => dispatch(fd));
        }}
      />
      {localError && <Notice tone="error">{localError}</Notice>}
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}
