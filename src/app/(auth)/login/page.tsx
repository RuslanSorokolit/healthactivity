import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Вход" };

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">Вход</h1>
      <LoginForm />
      <p className="mt-6 text-sm text-ink-2">
        Регистрация только по приглашению. Если у вас есть ссылка-приглашение, откройте её.
      </p>
    </>
  );
}
