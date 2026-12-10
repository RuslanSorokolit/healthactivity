"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn, type FormState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";

export function LoginForm({ next = "" }: { next?: string }) {
  const [state, action] = useActionState<FormState, FormData>(signIn, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="next" value={next} />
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

/** Reads ?next= so that after login the person lands where they were going (e.g. a group link). */
export function LoginWithNext() {
  return <LoginForm next={useSearchParams().get("next") ?? ""} />;
}
