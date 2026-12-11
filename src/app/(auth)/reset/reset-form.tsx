"use client";

import { useActionState, useState } from "react";
import { finishReset, startReset, type CodeFormState } from "@/app/actions/signup";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { MIN_PASSWORD } from "@/lib/signup/limits";
import { BotFields, CodeInput, useResendCountdown } from "../code-fields";

/** Forgotten password: email → 6-digit code from the letter + a new password. */
export function ResetForm({ token, initialEmail = "" }: { token: string; initialEmail?: string }) {
  const [start, startAction] = useActionState<CodeFormState, FormData>(startReset, {});
  const [finish, finishAction] = useActionState<CodeFormState, FormData>(finishReset, {});
  const [email, setEmail] = useState(initialEmail);
  const [dismissed, setDismissed] = useState<number | undefined>();
  const onCodeStep = Boolean(start.sent && start.sent !== dismissed);
  const wait = useResendCountdown(onCodeStep ? start.sent : undefined);

  if (onCodeStep) {
    return (
      <div className="space-y-4">
        <Notice tone="ok">
          Если для <b className="break-words">{start.email}</b> есть аккаунт, мы отправили туда 6-значный код. Письмо приходит за минуту; если его нет, проверьте папку «Спам».
        </Notice>
        <form action={finishAction} className="space-y-3">
          <input type="hidden" name="email" value={email} />
          <CodeInput />
          <label className="block">
            <span className="mb-1 block text-sm text-ink-2">Новый пароль (минимум {MIN_PASSWORD} символов)</span>
            <input className="field" type="password" name="password" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={72} required />
          </label>
          {finish.error && <Notice tone="error">{finish.error}</Notice>}
          <SubmitButton className="w-full" pendingText="Сохраняем…">
            Сохранить пароль и войти
          </SubmitButton>
        </form>
        <form action={startAction} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <input type="hidden" name="email" value={email} />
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
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Email, с которым вы входите</span>
        <input className="field" type="email" name="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      {start.error && <Notice tone="error">{start.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Отправляем код…">
        Получить код на почту
      </SubmitButton>
    </form>
  );
}
