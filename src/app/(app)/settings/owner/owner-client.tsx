"use client";

import { useActionState, useState, useTransition } from "react";
import { setBlocked, setTrial, updateAiDefaults, updatePerson, updateSignupSettings, updateTrialSettings } from "@/app/actions/owner";
import type { FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

function Result({ state }: { state: FormState }) {
  if (state.error) return <Notice tone="error">{state.error}</Notice>;
  if (state.ok) return <Notice tone="ok">{state.ok}</Notice>;
  return null;
}

export function SignupSettingsForm({ open, cap }: { open: boolean; cap: number }) {
  const [state, action] = useActionState<FormState, FormData>(updateSignupSettings, {});
  return (
    <form action={action} className="space-y-3">
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
        <span>
          <span className="block text-sm font-medium">Регистрация без приглашения</span>
          <span className="block text-xs text-ink-2">С подтверждением почты 6-значным кодом. Выключите, если появятся чужие или боты.</span>
        </span>
        <input type="checkbox" name="signup_open" defaultChecked={open} className="size-5 shrink-0 accent-[var(--accent)]" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Новых аккаунтов в сутки, не больше</span>
        <input className="field" name="signup_daily_cap" type="number" inputMode="numeric" min={0} max={1000} step={1} defaultValue={cap} />
      </label>
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

export function AiDefaultsForm({
  models,
  model,
  limit,
  appLimit,
  appLimitShown,
}: {
  models: Array<{ id: string; label: string; price: string; month: string }>;
  model: string;
  limit: number;
  appLimit: number | null;
  appLimitShown: number;
}) {
  const [state, action] = useActionState<FormState, FormData>(updateAiDefaults, {});
  return (
    <form action={action} className="space-y-3">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm text-ink-2">Модель</legend>
        {models.map((m) => (
          <label key={m.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line px-3 py-2.5 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
            <input type="radio" name="default_model" value={m.id} defaultChecked={model === m.id} className="mt-1 size-4 shrink-0 accent-[var(--accent)]" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{m.label}</span>
              <span className="block text-xs text-ink-2">
                {m.month} · {m.price}
              </span>
            </span>
          </label>
        ))}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line px-3 py-2.5 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
          <input type="radio" name="default_model" value="off" defaultChecked={model === "off"} className="mt-1 size-4 shrink-0 accent-[var(--accent)]" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">Без Claude</span>
            <span className="block text-xs text-ink-2">Данные часов, очки и графики работают, а советы, разбор еды и планы — нет. $0.</span>
          </span>
        </label>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Лимит на человека в сутки, $</span>
          <input className="field" name="default_limit_usd" type="number" inputMode="decimal" min={0.01} max={50} step="0.01" defaultValue={limit} required />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Общий лимит приложения в сутки, $</span>
          <input className="field" name="app_daily_limit_usd" type="number" inputMode="decimal" min={1} max={500} step="1" defaultValue={appLimit ?? ""} placeholder={String(appLimitShown)} />
        </label>
      </div>
      <p className="text-xs text-ink-2">Общий лимит — на всех вместе, включая вас. Когда он закончится, Claude у всех остановится до следующих суток.</p>
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

export function PersonForm({
  userId,
  model,
  limit,
  defaultLabel,
  defaultLimit,
  models,
  caption,
}: {
  userId: string;
  model: string;
  limit: number | null;
  defaultLabel: string;
  defaultLimit: number;
  models: Array<{ id: string; label: string }>;
  /** Shown above the fields, e.g. while a welcome week is on. */
  caption?: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(updatePerson, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="user_id" value={userId} />
      {caption && <p className="text-xs text-ink-2">{caption}</p>}
      <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs text-ink-2">Модель</span>
          <select className="field" name="ai_model" defaultValue={model}>
            <option value="default">{defaultLabel}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            <option value="off">Без Claude</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-ink-2">Лимит в сутки, $</span>
          <input className="field" name="ai_limit_usd" type="number" inputMode="decimal" min={0.01} max={50} step="0.01" defaultValue={limit ?? ""} placeholder={`${defaultLimit}`} />
        </label>
      </div>
      <Result state={state} />
      <SubmitButton variant="secondary" className="min-h-10 text-sm" pendingText="Сохраняю…">
        Сохранить
      </SubmitButton>
    </form>
  );
}

export function BlockButton({ userId, blocked, name }: { userId: string; blocked: boolean; name: string }) {
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [state, setState] = useState<FormState>({});
  const run = (value: boolean) =>
    start(async () => {
      setState(await setBlocked(userId, value));
      setConfirm(false);
    });
  return (
    <div className="space-y-2 text-sm">
      {blocked ? (
        <button type="button" disabled={pending} onClick={() => run(false)} className="font-medium text-accent-ink underline disabled:opacity-50">
          Разблокировать вход
        </button>
      ) : confirm ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-ink-2">Заблокировать вход для «{name}»?</span>
          <button type="button" disabled={pending} onClick={() => run(true)} className="font-semibold text-critical-ink underline disabled:opacity-50">
            Да, заблокировать
          </button>
          <button type="button" disabled={pending} onClick={() => setConfirm(false)} className="text-ink-2 underline">
            Отмена
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirm(true)} className="text-ink-3 underline">
          Заблокировать вход
        </button>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}

export function TrialSettingsForm({
  models,
  model,
  limit,
  days,
  slots,
}: {
  models: Array<{ id: string; label: string }>;
  model: string;
  limit: number | null;
  days: number;
  slots: number;
}) {
  const [state, action] = useActionState<FormState, FormData>(updateTrialSettings, {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Модель</span>
          <select className="field" name="trial_model" defaultValue={model}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Лимит в сутки, $</span>
          <input className="field" name="trial_limit_usd" type="number" inputMode="decimal" min={0.01} max={50} step="0.01" defaultValue={limit ?? ""} placeholder="обычный" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Сколько дней</span>
          <input className="field" name="trial_days" type="number" inputMode="numeric" min={1} max={90} step={1} defaultValue={days} required />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Скольким новым людям</span>
          <input className="field" name="trial_slots" type="number" inputMode="numeric" min={0} max={100} step={1} defaultValue={slots} required />
        </label>
      </div>
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

/** Starts a welcome week for this person now, or ends the one that is on. */
export function TrialButton({ userId, on, label }: { userId: string; on: boolean; label: string }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>({});
  return (
    <div className="space-y-2 text-sm">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setState(await setTrial(userId, !on)))}
        className={on ? "text-ink-3 underline disabled:opacity-50" : "font-medium text-accent-ink underline disabled:opacity-50"}
      >
        {pending ? "Сохраняю…" : label}
      </button>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}
