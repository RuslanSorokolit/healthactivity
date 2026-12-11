import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { mailConfigured } from "@/lib/mail";
import { openSignupState } from "@/lib/signup/state";
import { LoginForm, LoginWithNext } from "./login-form";

export const metadata: Metadata = { title: "Вход" };

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">Вход</h1>
      <Suspense fallback={<LoginForm />}>
        <LoginWithNext />
      </Suspense>
      <Suspense fallback={<div className="mt-6 h-12" />}>
        <SignupLinks />
      </Suspense>
    </>
  );
}

async function SignupLinks() {
  await connection();
  const [state, mail] = await Promise.all([openSignupState().catch(() => null), Promise.resolve(mailConfigured())]);
  return (
    <div className="mt-6 space-y-3 text-center text-sm text-ink-2">
      {mail && (
        <p>
          <Link href="/reset" className="font-medium text-accent-ink underline">
            Забыли пароль?
          </Link>
        </p>
      )}
      {state?.open ? (
        <p>
          Нет аккаунта?{" "}
          <Link href="/signup" className="font-medium text-accent-ink underline">
            Зарегистрироваться
          </Link>
        </p>
      ) : (
        <p>{state && state.why === "cap" ? state.reason : "Регистрация по приглашению. Если у вас есть ссылка-приглашение, откройте её."}</p>
      )}
    </div>
  );
}
