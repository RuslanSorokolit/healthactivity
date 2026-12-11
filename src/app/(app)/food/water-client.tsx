"use client";

import clsx from "clsx";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { addWater, deleteWater, type WaterInput } from "@/app/actions/water";
import { WATER_KINDS, WATER_KIND_KEYS, WATER_PRESETS, drinkFacts, litres, type WaterKind } from "@/lib/water/rules";
import { Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export interface WaterItem {
  id: string;
  kind: WaterKind;
  volume_ml: number;
  caffeine_mg: number;
  kcal: number;
  source: string;
  time: string;
}

function useAdd(date?: string) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok?: string; error?: string }>({});
  const add = (key: string, input: WaterInput, label: string) => {
    setBusy(key);
    setMessage({});
    start(async () => {
      const res = await addWater({ ...input, date });
      setBusy(null);
      setMessage(res.error ? { error: res.error } : { ok: `Записано: ${label}` });
      router.refresh();
    });
  };
  return { pending, busy, message, add, start, router };
}

/** Progress towards the day's target. */
export function WaterBar({ ml, target }: { ml: number; target: number }) {
  const frac = target > 0 ? Math.min(1, ml / target) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">💧 Вода и напитки</span>
        <span className="tabular">
          <span className="font-semibold">{litres(ml)}</span>
          <span className="text-ink-2"> из {litres(target)} л</span>
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]" role="img" aria-label={`Выпито ${litres(ml)} из ${litres(target)} литра`}>
        <div className="h-full rounded-full transition-[width]" style={{ width: `${Math.max(2, frac * 100)}%`, background: "var(--m-water)" }} />
      </div>
    </div>
  );
}

/** «Сегодня»: the bar and two one-tap buttons. */
export function WaterQuick({ ml, target, hint }: { ml: number; target: number; hint: string | null }) {
  const { pending, busy, message, add } = useAdd();
  return (
    <div>
      <WaterBar ml={ml} target={target} />
      {hint && <p className="mt-1.5 text-xs text-ink-2">{hint}</p>}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {WATER_PRESETS.slice(0, 2).map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={pending}
            onClick={() => add(p.key, { preset: p.key }, p.label)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink hover:bg-surface-3 disabled:opacity-60"
          >
            {busy === p.key ? <Spinner /> : <span aria-hidden>💧</span>}+{p.volume_ml} мл
          </button>
        ))}
      </div>
      {message.error && <p className="mt-1.5 text-sm text-critical-ink">{message.error}</p>}
    </div>
  );
}

/** Food page: the day's drinks, presets and any other drink. */
export function WaterLog({ date, entries }: { date?: string; entries: WaterItem[] }) {
  const { pending, busy, message, add, start, router } = useAdd(date);
  const [custom, setCustom] = useState(false);
  const [kind, setKind] = useState<WaterKind>("water");
  const [volume, setVolume] = useState(String(WATER_KINDS.water.volume_ml));
  const vol = Number(volume.replace(",", "."));
  const valid = vol >= 10 && vol <= 3000;
  const facts = valid ? drinkFacts(kind, vol) : null;

  return (
    <div className="space-y-3">
      {entries.length > 0 && (
        <ul className="divide-y divide-line">
          {entries.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-1.5 text-sm">
              <span aria-hidden>{WATER_KINDS[d.kind].emoji}</span>
              <span className="min-w-0 flex-1 truncate">
                {d.source === "manual" ? WATER_KINDS[d.kind].label : d.source === "apple" ? "Вода из «Здоровья» iPhone" : "Вода из Health Connect"} · {d.volume_ml} мл
                {d.source === "manual" && <span className="text-ink-3"> · {d.time}</span>}
              </span>
              {(d.caffeine_mg > 0 || d.kcal > 0) && (
                <span className="tabular shrink-0 text-xs text-ink-2">
                  {[d.caffeine_mg > 0 && `${d.caffeine_mg} мг кофеина`, d.kcal > 0 && `${d.kcal} ккал`].filter(Boolean).join(" · ")}
                </span>
              )}
              {d.source === "manual" && (
                <button
                  type="button"
                  aria-label="Удалить"
                  disabled={pending}
                  onClick={() => start(async () => void (await deleteWater(d.id), router.refresh()))}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-3 hover:text-ink disabled:opacity-50"
                >
                  <X className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        {WATER_PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={pending}
            onClick={() => add(p.key, { preset: p.key }, p.label)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink hover:bg-surface-3 disabled:opacity-60"
          >
            {busy === p.key ? <Spinner /> : <span aria-hidden>{WATER_KINDS[p.kind].emoji}</span>}
            {p.label}
          </button>
        ))}
        <button
          type="button"
          aria-expanded={custom}
          onClick={() => setCustom(!custom)}
          className={clsx(
            "inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium",
            custom ? "border-accent/60 bg-accent-wash text-ink" : "border-dashed border-line-2 text-ink-2 hover:bg-surface-2",
          )}
        >
          <Plus aria-hidden className="size-4" /> Другое
        </button>
      </div>

      {custom && (
        <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-3">
          <div className="flex flex-wrap gap-1.5">
            {WATER_KIND_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  setVolume(String(WATER_KINDS[k].volume_ml));
                }}
                className={clsx(
                  "inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 text-sm",
                  kind === k ? "border-accent/60 bg-accent-wash text-ink" : "border-line-2 bg-surface-2 text-ink-2",
                )}
              >
                <span aria-hidden>{WATER_KINDS[k].emoji}</span> {WATER_KINDS[k].label}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1 block text-xs text-ink-2">Объём, мл</span>
            <input className="field" inputMode="numeric" value={volume} onChange={(e) => setVolume(e.target.value)} />
          </label>
          {facts && (facts.caffeine_mg > 0 || facts.kcal > 0) && (
            <p className="text-xs text-ink-2">
              {[facts.caffeine_mg > 0 && `кофеин около ${facts.caffeine_mg} мг`, facts.kcal > 0 && `около ${facts.kcal} ккал`, facts.sugar_g >= 5 && `сахар около ${Math.round(facts.sugar_g)} г`]
                .filter(Boolean)
                .join(", ")}
            </p>
          )}
          <button
            type="button"
            disabled={pending || !valid}
            onClick={() => add("custom", { kind, volume_ml: vol }, `${WATER_KINDS[kind].label} ${vol} мл`)}
            className={clsx(buttonClass("primary"), "w-full")}
          >
            {busy === "custom" && <Spinner />} Записать
          </button>
        </div>
      )}

      {message.ok && <p className="text-sm text-good-ink">{message.ok}</p>}
      {message.error && <Notice tone="error">{message.error}</Notice>}
    </div>
  );
}
