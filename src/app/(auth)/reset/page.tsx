import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { nowMs } from "@/lib/utils/dates";
import { Notice } from "@/components/ui";
import { mailConfigured } from "@/lib/mail";
import { formToken } from "@/lib/signup/server";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Новый пароль" };

export default function ResetPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Забыли пароль?</h1>
      <p className="mb-4 text-sm text-ink-2">Пришлём код на почту, и вы зададите новый пароль.</p>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-surface-2" />}>
        <Reset />
      </Suspense>
      <p className="mt-5 text-center text-sm text-ink-2">
        <Link href="/login" className="font-medium text-accent-ink underline">
          Вернуться ко входу
        </Link>
      </p>
    </>
  );
}

async function Reset() {
  await connection();
  if (!mailConfigured()) {
    return <Notice tone="info">Восстановление пароля пока не настроено. Напишите владельцу приложения: он поможет.</Notice>;
  }
  return <ResetForm token={formToken(nowMs())} />;
}
