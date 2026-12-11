"use client";

import clsx from "clsx";
import { useActionState, useOptimistic, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { deleteCycleData, endPeriod, saveCycleSettings, setCycleEnabled, setFlow, setSex, startPeriod, toggleSymptom } from "@/app/actions/cycle";
import type { FormState } from "@/app/actions/auth";
import { FLOWS, FLOW_LABEL, SYMPTOMS, SYMPTOM_LABEL, type Symptom } from "@/lib/cycle/rules";
import { buttonClass } from "@/components/button-class";
import { Spinner, SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

const chip = (on: boolean) =>
  clsx(
    "inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-[13px] font-medium transition active:scale-95 disabled:opacity-60",
    on ? "border-[#ff6b81]/60 bg-[#ff6b81]/15 text-ink" : "border-line bg-surface-2 text-ink-2",
  );

/** «Начались» / «Закончились». */
export function PeriodButtons({ inPeriod, compact }: { inPeriod: boolean; compact?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  const run = (fn: () => Promise<FormState>) => start(async () => setMsg(await fn()));
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {inPeriod ? (
          <button type="button" disabled={pending} onClick={() => run(endPeriod)} className={clsx(buttonClass("secondary"), compact && "min-h-10 px-3 text-sm")}>
            {pending ? <Spinner /> : <Check aria-hidden className="size-4" />}
            Месячные закончились
          </button>
        ) : (
          <button type="button" disabled={pending} onClick={() => run(startPeriod)} className={clsx(buttonClass("secondary"), compact && "min-h-10 px-3 text-sm")}>
            {pending ? <Spinner /> : <span aria-hidden>🩸</span>}
            Месячные начались
          </button>
        )}
      </div>
      {msg.error && <p className="mt-1.5 text-sm text-critical-ink">{msg.error}</p>}
    </div>
  );
}

/** Symptom chips for one day. `only` limits the list (the short set on «Сегодня»). */
export function SymptomChips({ date, selected, only }: { date: string; selected: string[]; only?: readonly Symptom[] }) {
  const [value, setValue] = useOptimistic<string[], string>(selected, (cur, s) =>
    cur.includes(s) ? cur.filter((x) => x !== s) : s === "none" ? ["none"] : [...cur.filter((x) => x !== "none"), s],
  );
  const [, start] = useTransition();
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Самочувствие">
      {(only ?? SYMPTOMS).map((s) => {
        const on = value.includes(s);
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            onClick={() =>
              start(async () => {
                setValue(s);
                await toggleSymptom(date, s);
              })
            }
            className={chip(on)}
          >
            {SYMPTOM_LABEL[s]}
          </button>
        );
      })}
    </div>
  );
}

/** Bleeding on one day: none, spotting, light, medium, heavy. */
export function FlowPicker({ date, flow }: { date: string; flow: string | null }) {
  const [value, setValue] = useOptimistic<string, string>(flow ?? "", (_, next) => next);
  const [, start] = useTransition();
  const options: Array<{ key: string; label: string }> = [{ key: "", label: "Нет" }, ...FLOWS.map((f) => ({ key: f, label: FLOW_LABEL[f] }))];
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Выделения">
      {options.map((o) => (
        <button
          key={o.key || "none"}
          type="button"
          aria-pressed={value === o.key}
          onClick={() =>
            start(async () => {
              setValue(o.key);
              await setFlow(date, o.key);
            })
          }
          className={chip(value === o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** First setup and later changes. */
export function CycleSettingsForm({
  initial,
  setup,
  today,
}: {
  initial: { cycle_len: number | null; period_len: number | null; hormonal: boolean };
  setup?: boolean;
  today: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(saveCycleSettings, {});
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2">
        <span className="mb-1 block text-sm text-ink-2">{setup ? "Первый день последних месячных (если помните)" : "Добавить начало месячных задним числом"}</span>
        <input className="field" type="date" name="last_start" max={today} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Обычная длина цикла, дней</span>
        <input className="field" name="cycle_len" type="number" inputMode="numeric" min={15} max={60} placeholder="например, 28" defaultValue={initial.cycle_len ?? ""} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Сколько дней идут месячные</span>
        <input className="field" name="period_len" type="number" inputMode="numeric" min={1} max={12} placeholder="например, 5" defaultValue={initial.period_len ?? ""} />
      </label>
      <label className="flex items-start gap-2.5 sm:col-span-2">
        <input type="checkbox" name="hormonal" defaultChecked={initial.hormonal} className="mt-1 size-4 accent-[var(--accent)]" />
        <span className="text-sm">
          Принимаю гормональные контрацептивы
          <span className="block text-xs text-ink-2">Тогда фазы почти не выражены, и советы не будут на них опираться.</span>
        </span>
      </label>
      {(state.error || state.ok) && (
        <div className="sm:col-span-2">
          <Notice tone={state.error ? "error" : "ok"}>{state.error ?? state.ok}</Notice>
        </div>
      )}
      <div className="sm:col-span-2">
        <SubmitButton pendingText="Сохраняю…">{setup ? "Включить учёт цикла" : "Сохранить"}</SubmitButton>
      </div>
    </form>
  );
}

/** "Не нужно" on the offer, or turning tracking off and on again. */
export function CycleEnableButton({ enabled, label, variant = "ghost" }: { enabled: boolean; label: string; variant?: "secondary" | "ghost" }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(async () => void (await setCycleEnabled(enabled)))} className={clsx(buttonClass(variant), "min-h-10 px-3 text-sm")}>
      {pending && <Spinner />}
      {label}
    </button>
  );
}

/** Deletes everything, after a second tap. */
export function DeleteCycleButton() {
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (msg) return <p className="text-sm text-ink-2">{msg}</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {sure ? (
        <>
          <button
            type="button"
            disabled={pending}
            onClick={() => start(async () => setMsg((await deleteCycleData()).ok ?? null))}
            className={clsx(buttonClass("danger"), "min-h-10 px-3 text-sm")}
          >
            {pending && <Spinner />}
            Да, удалить всё
          </button>
          <button type="button" onClick={() => setSure(false)} className={clsx(buttonClass("ghost"), "min-h-10 px-3 text-sm")}>
            Отмена
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setSure(true)} className={clsx(buttonClass("ghost"), "min-h-10 px-3 text-sm text-critical-ink")}>
          Удалить все записи о цикле
        </button>
      )}
    </div>
  );
}

/** «Мужской» / «Женский» in one tap. */
export function SexButtons() {
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap gap-2">
      {[
        { key: "female", label: "Женский" },
        { key: "male", label: "Мужской" },
      ].map((o) => (
        <button
          key={o.key}
          type="button"
          disabled={pending}
          onClick={() => {
            setChoice(o.key);
            start(async () => void (await setSex(o.key)));
          }}
          className={clsx(buttonClass("secondary"), "min-h-10 px-4 text-sm")}
        >
          {pending && choice === o.key && <Spinner />}
          {o.label}
        </button>
      ))}
    </div>
  );
}
