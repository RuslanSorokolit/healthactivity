import type { Metadata } from "next";
import { Suspense } from "react";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Регистрация" };

export default function InvitePage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Регистрация</h1>
      <p className="mb-4 text-sm text-ink-2">Вас пригласили в Health. Придумайте пароль, и можно начинать.</p>
      <Suspense>
        <RegisterForm />
      </Suspense>
    </>
  );
}
