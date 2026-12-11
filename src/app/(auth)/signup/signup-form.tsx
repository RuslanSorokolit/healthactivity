"use client";

import { useActionState, useState } from "react";
import { finishSignup, startSignup, type CodeFormState } from "@/app/actions/signup";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { MIN_PASSWORD } from "@/lib/signup/limits";
import { BotFields, CodeInput, useResendCountdown } from "../code-fields";

/**
 * Sign-up without an invite: name, email and password, then the 6-digit code from the letter.
 * The code is typed on the same page, so it works inside the iPhone app (no links to open).
 */
export function SignupForm({ token, group, cta = "Получить код на почту" }: { token: string; group?: string; cta?: string }) {
  const [start, startAction] = useActionState<CodeFormState, FormData>(startSignup, {});
  const [finish, finishAction] = useActionState<CodeFormState, FormData>(finishSignup, {});
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // «Изменить email» goes back to the first step until the next code is sent.
  const [dismissed, setDismissed] = useState<number | undefined>();
  const onCodeStep = Boolean(start.sent && start.sent !== dismissed);
  const wait = useResendCountdown(onCodeStep ? start.sent : undefined);

  const details = (
    <>
      <input type="hidden" name="name" value={name} />
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="password" value={password} />
      {group && <input type="hidden" name="group" value={group} />}
    </>
  );

  if (onCodeStep) {
    return (
      <div className="space-y-4">
        <Notice tone="ok">
          Мы отправили 6-значный код на <b className="break-words">{start.email}</b>. Письмо приходит за минуту; если его нет, проверьте папку «Спам».
        </Notice>
        <form action={finishAction} className="space-y-3">
          {details}
          <CodeInput />
          {finish.error && <Notice tone="error">{finish.error}</Notice>}
          <SubmitButton className="w-full" pendingText="Проверяем…">
            {group ? "Подтвердить и вступить" : "Подтвердить и создать аккаунт"}
          </SubmitButton>
        </form>
        <form action={startAction} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {details}
          <BotFields token={token} />
          <button type="button" className="font-medium text-accent-ink underline" onClick={() => setDismissed(start.sent)}>
            Изменить email
          </button>
          {wait > 0 ? (
            <span className="text-ink-3">Отправить ещё раз через {wait} с</span>
          ) : (
            <SubmitButton variant="ghost" className="min-h-9 px-0" pendingText="Отправляем…">
              Отправить код ещё раз
            </SubmitButton>
          )}
        </form>
        {start.error && <Notice tone="error">{start.error}</Notice>}
      </div>
    );
  }

  return (
    <form action={startAction} className="relative space-y-3">
      <BotFields token={token} />
      {group && <input type="hidden" name="group" value={group} />}
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Имя</span>
        <input className="field" name="name" autoComplete="given-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Email</span>
        <input className="field" type="email" name="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Пароль (минимум {MIN_PASSWORD} символов)</span>
        <input
          className="field"
          type="password"
          name="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD}
          maxLength={72}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {start.error && <Notice tone="error">{start.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Отправляем код…">
        {cta}
      </SubmitButton>
      <p className="text-center text-xs text-ink-3">Мы пришлём на почту код из 6 цифр, чтобы убедиться, что адрес ваш.</p>
    </form>
  );
}
