"use client";

import { useActionState } from "react";
import { signIn, type FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export function LoginForm() {
  const [state, action] = useActionState<FormState, FormData>(signIn, {});
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Email</span>
        <input className="field" type="email" name="email" autoComplete="email" inputMode="email" required />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Пароль</span>
        <input className="field" type="password" name="password" autoComplete="current-password" required />
      </label>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Входим…">
        Войти
      </SubmitButton>
    </form>
  );
}
