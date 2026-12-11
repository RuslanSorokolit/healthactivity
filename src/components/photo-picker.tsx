"use client";

import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { Camera, Minus, Plus } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { removeAvatarPhoto, uploadAvatar } from "@/app/actions/photos";
import { cropSquare, jpegFile, loadBitmap } from "@/lib/image-client";
import { LEVEL_FRAMES, isPhotoAvatar, levelFrame } from "@/lib/photos";
import { Avatar, GAME_GRADIENT } from "./game";
import { Spinner, buttonClass } from "./submit-button";
import { Notice } from "./ui";

const VIEW = 288; // crop window, CSS pixels
const MAX_ZOOM = 4;

/**
 * Full-screen dialog to frame a photo in a circle: drag to move, pinch / slider / wheel to zoom.
 * Returns a 512×512 JPEG.
 */
export function CropDialog({ file, onCancel, onDone }: { file: File; onCancel: () => void; onDone: (blob: Blob) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoomState] = useState(1);
  const [saving, setSaving] = useState(false);
  const view = useRef({ cx: 0, cy: 0, zoom: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const frame = useRef(0);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    let alive = true;
    let loaded: ImageBitmap | null = null;
    loadBitmap(file)
      .then((b) => {
        if (!alive) return b.close();
        loaded = b;
        // Portraits: faces are usually in the upper part of the frame.
        view.current = { cx: b.width / 2, cy: b.height > b.width ? b.height * 0.4 : b.height / 2, zoom: 1 };
        setBitmap(b);
      })
      .catch(() => setError("Не удалось открыть фото. Попробуйте другое."));
    return () => {
      alive = false;
      loaded?.close();
    };
  }, [file]);

  const clamp = useCallback((b: ImageBitmap) => {
    const v = view.current;
    v.zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
    const side = Math.min(b.width, b.height) / v.zoom;
    v.cx = Math.min(b.width - side / 2, Math.max(side / 2, v.cx));
    v.cy = Math.min(b.height - side / 2, Math.max(side / 2, v.cy));
    return side;
  }, []);

  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current;
      const b = bitmap;
      if (!c || !b) return;
      const dpr = window.devicePixelRatio || 1;
      const S = Math.round(VIEW * dpr);
      if (c.width !== S) {
        c.width = S;
        c.height = S;
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const side = clamp(b);
      const { cx, cy } = view.current;
      ctx.clearRect(0, 0, S, S);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(b, cx - side / 2, cy - side / 2, side, side, 0, 0, S, S);
      ctx.fillStyle = "rgba(12, 10, 30, 0.55)";
      ctx.beginPath();
      ctx.rect(0, 0, S, S);
      ctx.arc(S / 2, S / 2, S / 2 - dpr, 0, Math.PI * 2);
      ctx.fill("evenodd");
      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, S / 2 - dpr, 0, Math.PI * 2);
      ctx.stroke();
    });
  }, [bitmap, clamp]);

  useEffect(() => {
    draw();
    return () => cancelAnimationFrame(frame.current);
  }, [draw]);

  const setZoom = (z: number) => {
    view.current.zoom = Math.min(MAX_ZOOM, Math.max(1, z));
    setZoomState(view.current.zoom);
    draw();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.current.zoom };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !bitmap) return;
    const pos = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, pos);
    if (pointers.current.size === 1) {
      const side = Math.min(bitmap.width, bitmap.height) / view.current.zoom;
      view.current.cx -= ((pos.x - prev.x) * side) / VIEW;
      view.current.cy -= ((pos.y - prev.y) * side) / VIEW;
      draw();
    } else if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      setZoom((pinch.current.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, pinch.current.dist));
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const save = async () => {
    if (!bitmap) return;
    setSaving(true);
    try {
      const side = clamp(bitmap);
      onDone(await cropSquare(bitmap, view.current.cx, view.current.cy, side));
    } catch {
      setError("Не удалось подготовить фото. Попробуйте другое.");
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby="crop-title"
      className="m-auto w-[min(94vw,24rem)] overflow-hidden rounded-3xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="px-5 pb-5 pt-5 text-center">
        <h2 id="crop-title" className="text-lg font-semibold">
          Ваше фото
        </h2>
        <p className="mt-1 text-sm text-ink-2">Передвиньте пальцем и приблизьте, чтобы лицо было в круге.</p>
        <div className="mx-auto mt-4 overflow-hidden rounded-2xl bg-surface-2" style={{ width: VIEW, height: VIEW, maxWidth: "100%" }}>
          {error ? (
            <div className="flex h-full items-center justify-center p-4 text-sm text-critical-ink">{error}</div>
          ) : bitmap ? (
            <canvas
              ref={canvas}
              aria-label="Предпросмотр фото"
              className="block cursor-grab touch-none active:cursor-grabbing"
              style={{ width: VIEW, height: VIEW }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={(e) => setZoom(view.current.zoom * Math.exp(-e.deltaY * 0.0015))}
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <Spinner />
            </div>
          )}
        </div>
        <div className="mx-auto mt-4 flex max-w-[18rem] items-center gap-3">
          <button type="button" aria-label="Отдалить" onClick={() => setZoom(zoom - 0.25)} className="flex size-9 items-center justify-center rounded-full border border-line">
            <Minus className="size-4" />
          </button>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            aria-label="Приближение"
            onChange={(e) => setZoom(Number(e.target.value))}
            className="flex-1 accent-[var(--accent)]"
          />
          <button type="button" aria-label="Приблизить" onClick={() => setZoom(zoom + 0.25)} className="flex size-9 items-center justify-center rounded-full border border-line">
            <Plus className="size-4" />
          </button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} className={buttonClass("secondary")}>
            Отмена
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!bitmap || saving}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
            style={{ background: GAME_GRADIENT }}
          >
            {saving && <Spinner />}
            Сохранить
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Settings block: the person's photo with its level frame, upload / change / remove. */
export function AvatarPhotoPicker({ userId, name, avatar, level }: { userId: string; name: string; avatar: string | null; level: number }) {
  const [file, setFile] = useState<File | null>(null);
  const [state, dispatch] = useActionState<FormState, FormData>(uploadAvatar, {});
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const hasPhoto = isPhotoAvatar(avatar);
  const current = levelFrame(level);

  return (
    <div id="photo" className="scroll-mt-4 space-y-3">
      <div className="flex items-center gap-4">
        <span className={clsx("transition", pending && "animate-pulse")}>
          <Avatar id={userId} name={name} avatar={avatar} size={88} level={level} eager />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink-2">
            {hasPhoto ? "Это фото видят другие в приложении: в разделе «Люди», рейтинге, ленте и на пьедестале." : "Добавьте своё фото: оно появится в разделе «Люди», рейтинге, ленте и на пьедестале."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => input.current?.click()} className={buttonClass(hasPhoto ? "secondary" : "primary")}>
              {pending ? <Spinner /> : <Camera className="size-4" aria-hidden />}
              {hasPhoto ? "Сменить фото" : "Загрузить фото"}
            </button>
            {hasPhoto && (
              <button type="button" disabled={pending} onClick={() => start(() => removeAvatarPhoto())} className={buttonClass("ghost")}>
                Убрать фото
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-surface-2 px-3 py-2.5">
        <p className="text-xs text-ink-2">Рамка растёт вместе с уровнем. У вас сейчас: <b className="text-ink">{current.name.toLowerCase()}</b>.</p>
        <ul className="mt-2 flex justify-between gap-1">
          {LEVEL_FRAMES.map((f) => (
            <li key={f.name} className={clsx("flex flex-col items-center gap-1 text-[11px]", f !== current && level < f.from ? "text-ink-3" : "text-ink")}>
              <span
                aria-hidden
                className={clsx("size-7 rounded-full p-[3px]", f.glow && level >= f.from && "animate-frame-glow")}
                style={{ background: f.background, opacity: level >= f.from ? 1 : 0.45 }}
              >
                <span className="block size-full rounded-full bg-surface" />
              </span>
              <span className={clsx(f === current && "font-semibold")}>{f.name}</span>
              <span className="text-ink-3">уровень {f.from}+</span>
            </li>
          ))}
        </ul>
      </div>

      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) setFile(f);
        }}
      />
      {file && (
        <CropDialog
          file={file}
          onCancel={() => setFile(null)}
          onDone={(blob) => {
            const fd = new FormData();
            fd.set("photo", jpegFile(blob, "avatar.jpg"));
            setFile(null);
            start(() => dispatch(fd));
          }}
        />
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && !pending && <Notice tone="ok">{state.ok}</Notice>}
    </div>
  );
}
