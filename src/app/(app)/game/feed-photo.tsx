"use client";

import { useActionState, useRef, useTransition } from "react";
import { Camera, X } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { attachWorkoutPhoto, removeWorkoutPhoto } from "@/app/actions/photos";
import { Spinner } from "@/components/submit-button";
import { jpegFile, resizeImage } from "@/lib/image-client";

/** "Add a photo" under my own workout in the feed: a selfie or a view from the run. */
export function WorkoutPhotoButton({ eventId, shared }: { eventId: string; shared: boolean }) {
  const [state, dispatch] = useActionState<FormState, FormData>(attachWorkoutPhoto, {});
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => input.current?.click()}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-accent/50 px-3 text-sm font-medium text-accent-ink transition active:scale-95 disabled:opacity-60"
      >
        {pending ? <Spinner /> : <Camera className="size-4" aria-hidden />}
        {pending ? "Загружаю…" : shared ? "Добавить фото с тренировки" : "Добавить фото (видно только вам)"}
      </button>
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
          let blob: Blob;
          try {
            blob = await resizeImage(f, 1280, 0.82);
          } catch {
            return;
          }
          const fd = new FormData();
          fd.set("event", eventId);
          fd.set("photo", jpegFile(blob, "workout.jpg"));
          start(() => dispatch(fd));
        }}
      />
      {state.error && <p className="mt-1 text-xs text-critical-ink">{state.error}</p>}
    </div>
  );
}

export function RemoveWorkoutPhoto({ eventId }: { eventId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      aria-label="Убрать фото"
      disabled={pending}
      onClick={() => start(() => removeWorkoutPhoto(eventId))}
      className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition active:scale-95 disabled:opacity-60"
    >
      {pending ? <Spinner /> : <X className="size-4" />}
    </button>
  );
}
