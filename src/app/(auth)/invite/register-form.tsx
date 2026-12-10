"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { register, type FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export function RegisterForm() {
  const code = useSearchParams().get("code") ?? "";
  const [state, action] = useActionState<FormState, FormData>(register, {});
  if (!code) {
    return <Notice tone="warn">В ссылке нет кода приглашения. Попросите новую ссылку у того, кто вас пригласил.</Notice>;
  }
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="code" value={code} />
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Имя</span>
        <input className="field" name="name" autoComplete="given-name" required maxLength={60} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Email</span>
        <input className="field" type="email" name="email" autoComplete="email" inputMode="email" required />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Пароль (минимум 8 символов)</span>
        <input className="field" type="password" name="password" autoComplete="new-password" minLength={8} required />
      </label>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Создаём аккаунт…">
        Создать аккаунт
      </SubmitButton>
    </form>
  );
}
