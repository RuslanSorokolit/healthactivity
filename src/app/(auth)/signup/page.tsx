import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { nowMs } from "@/lib/utils/dates";
import { Notice } from "@/components/ui";
import { openSignupState } from "@/lib/signup/state";
import { formToken } from "@/lib/signup/server";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Регистрация" };

export default function SignupPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Регистрация</h1>
      <Suspense fallback={<div className="h-72 animate-pulse rounded-2xl bg-surface-2" />}>
        <Signup />
      </Suspense>
      <p className="mt-5 text-center text-sm text-ink-2">
        Уже есть аккаунт?{" "}
        <Link href="/login" className="font-medium text-accent-ink underline">
          Войти
        </Link>
      </p>
    </>
  );
}

async function Signup() {
  await connection();
  const state = await openSignupState();
  if (!state.open) {
    return (
      <div className="mt-3">
        <Notice tone="info">{state.reason}</Notice>
      </div>
    );
  }
  return (
    <>
      <p className="mb-4 text-sm text-ink-2">Сон, готовность, тренировки и питание в одном месте. Регистрация бесплатная.</p>
      <SignupForm token={formToken(nowMs())} />
    </>
  );
}
