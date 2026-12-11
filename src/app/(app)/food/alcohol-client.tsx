"use client";

import clsx from "clsx";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus, X } from "lucide-react";
import { addDrink, deleteDrink, type DrinkInput } from "@/app/actions/alcohol";
import { DRINK_KINDS, DRINK_KIND_KEYS, PRESETS, drinkKcal, portions, portionsWord, standardDrinks, type DrinkKind } from "@/lib/alcohol/rules";
import { Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export interface DrinkItem {
  id: string;
  kind: DrinkKind;
  volume_ml: number;
  abv: number;
  count: number;
  std_drinks: number;
  kcal: number;
  time: string;
}

const fmt1 = portions;

/**
 * Quick alcohol log. `logTo` is "now" (live, today's view) or the past evening being shown;
 * `yesterday` is offered as a second target on today's view (to log last night afterwards).
 */
export function AlcoholLog({ logTo, yesterday, drinks }: { logTo: string; yesterday: string | null; drinks: DrinkItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [when, setWhen] = useState<"now" | "yesterday">("now");
  const [custom, setCustom] = useState(false);
  const [kind, setKind] = useState<DrinkKind>("beer");
  const [volume, setVolume] = useState(String(DRINK_KINDS.beer.volume_ml));
  const [abv, setAbv] = useState(String(DRINK_KINDS.beer.abv));
  const [message, setMessage] = useState<{ ok?: string; error?: string }>({});

  const target = when === "yesterday" && yesterday ? yesterday : logTo;
  const add = (key: string, input: DrinkInput, label: string) => {
    setBusy(key);
    setMessage({});
    start(async () => {
      const res = await addDrink({ ...input, when: target });
      setBusy(null);
      setMessage(res.error ? { error: res.error } : { ok: target === yesterday ? `Записано на вчерашний вечер: ${label}` : `Записано: ${label}` });
      router.refresh();
    });
  };

  const total = drinks.reduce((s, d) => s + d.std_drinks, 0);
  const kcal = drinks.reduce((s, d) => s + d.kcal, 0);
  const vol = Number(volume.replace(",", "."));
  const strength = Number(abv.replace(",", "."));
  const customValid = vol >= 10 && vol <= 3000 && strength > 0 && strength <= 80;

  return (
    <div className="space-y-3">
      {drinks.length > 0 && (
        <div>
          <div className="mb-1.5 text-sm">
            <b className="tabular">
              {fmt1(total)} {portionsWord(total)}
            </b>
            <span className="text-ink-2"> · {kcal} ккал</span>
          </div>
          <ul className="divide-y divide-line">
            {drinks.map((d) => (
              <li key={d.id} className="flex items-center gap-2 py-1.5 text-sm">
                <span aria-hidden>{DRINK_KINDS[d.kind].emoji}</span>
                <span className="min-w-0 flex-1 truncate">
                  {DRINK_KINDS[d.kind].label}
                  {d.count > 1 && ` × ${d.count}`} · {d.volume_ml} мл, {fmt1(d.abv)}%
                  <span className="text-ink-3"> · {d.time}</span>
                </span>
                <span className="tabular shrink-0 text-xs text-ink-2">{fmt1(d.std_drinks)} {portionsWord(d.std_drinks)}</span>
                <button
                  type="button"
                  aria-label="Удалить"
                  disabled={pending}
                  onClick={() => start(async () => void (await deleteDrink(d.id), router.refresh()))}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-3 hover:text-ink disabled:opacity-50"
                >
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {yesterday && (
        <div className="inline-flex rounded-xl bg-surface-2 p-1 text-sm" role="group" aria-label="Когда">
          {(["now", "yesterday"] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={when === w}
              onClick={() => setWhen(w)}
              className={clsx("rounded-lg px-3 py-1.5 font-medium", when === w ? "bg-white/[0.1] text-ink" : "text-ink-2")}
            >
              {w === "now" ? "Сейчас" : "Вчера вечером"}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={pending}
            onClick={() => add(p.key, { preset: p.key }, p.label)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink hover:bg-surface-3 disabled:opacity-60"
          >
            {busy === p.key ? <Spinner /> : <span aria-hidden>{DRINK_KINDS[p.kind].emoji}</span>}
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
            {DRINK_KIND_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  setVolume(String(DRINK_KINDS[k].volume_ml));
                  setAbv(String(DRINK_KINDS[k].abv).replace(".", ","));
                }}
                className={clsx(
                  "inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 text-sm",
                  kind === k ? "border-accent/60 bg-accent-wash text-ink" : "border-line-2 bg-surface-2 text-ink-2",
                )}
              >
                <span aria-hidden>{DRINK_KINDS[k].emoji}</span> {DRINK_KINDS[k].label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-xs text-ink-2">Объём, мл</span>
              <input className="field" inputMode="numeric" value={volume} onChange={(e) => setVolume(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-ink-2">Крепость, %</span>
              <input className="field" inputMode="decimal" value={abv} onChange={(e) => setAbv(e.target.value)} />
            </label>
          </div>
          {customValid && (
            <p className="text-xs text-ink-2">
              Это {fmt1(standardDrinks(vol, strength))} {portionsWord(standardDrinks(vol, strength))} и около {drinkKcal(kind, vol, strength)} ккал.
            </p>
          )}
          <button
            type="button"
            disabled={pending || !customValid}
            onClick={() => add("custom", { kind, volume_ml: vol, abv: strength }, `${DRINK_KINDS[kind].label} ${vol} мл`)}
            className={clsx(buttonClass("primary"), "w-full")}
          >
            {busy === "custom" && <Spinner />} Записать
          </button>
        </div>
      )}

      {message.ok && <p className="text-sm text-good-ink">{message.ok}</p>}
      {message.error && <Notice tone="error">{message.error}</Notice>}

      <p className="flex items-start gap-1.5 text-xs text-ink-3">
        <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
        Видно только вам. Порция = 10 г спирта (бокал вина или 0,33 пива). Приложение учтёт это в восстановлении, советах на завтра и калориях.
      </p>
    </div>
  );
}
