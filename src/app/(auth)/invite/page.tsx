import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { checkGroupInvite } from "@/lib/invites";
import { Notice } from "@/components/ui";
import { Bubbles, GAME_GRADIENT } from "@/components/game";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Регистрация" };

export default function InvitePage({ searchParams }: PageProps<"/invite">) {
  return (
    <Suspense fallback={<div className="h-80 animate-pulse rounded-2xl bg-surface-2" />}>
      <Invite searchParams={searchParams} />
    </Suspense>
  );
}

async function Invite({ searchParams }: { searchParams: PageProps<"/invite">["searchParams"] }) {
  const sp = await searchParams;
  const code = typeof sp.code === "string" ? sp.code : "";
  const group = typeof sp.group === "string" ? sp.group : "";

  if (group) {
    const joinPath = `/join?code=${encodeURIComponent(group)}`;
    const loginHref = `/login?next=${encodeURIComponent(joinPath)}`;
    const check = await checkGroupInvite(group);
    if (!check.ok) {
      return (
        <>
          <h1 className="mb-3 text-2xl font-semibold">Приглашение в группу</h1>
          <Notice tone={check.reason === "not_admin" ? "info" : "warn"}>
            {check.reason === "not_found"
              ? "Группа не найдена: возможно, ссылку обновили. Попросите прислать новую."
              : check.reason === "full"
                ? "В группе уже 20 участников, новых принять не получится."
                : "По этой ссылке вступают те, у кого уже есть аккаунт. Чтобы зарегистрироваться, попросите персональное приглашение у администратора."}
          </Notice>
          {check.reason === "not_admin" && (
            <Link href={loginHref} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-2xl bg-accent px-4 font-semibold text-on-accent">
              Войти и вступить
            </Link>
          )}
        </>
      );
    }
    return (
      <>
        <section className="relative mb-5 overflow-hidden rounded-3xl p-5 text-center text-white shadow-lg shadow-accent/20" style={{ background: GAME_GRADIENT }}>
          <Bubbles />
          <div className="relative flex flex-col items-center">
            <span className="animate-pop-in flex size-20 items-center justify-center rounded-full bg-white/20 text-4xl ring-4 ring-white/60">{check.emoji}</span>
            <h1 className="mt-3 text-2xl font-bold">Вас зовут в группу «{check.name}»</h1>
            {check.members.length > 0 && <p className="mt-1 text-sm text-white/85">Уже в группе: {check.members.join(", ")}</p>}
            <p className="mt-3 text-sm text-white/90">
              Соревнуйтесь по очкам за шаги, сон и тренировки, собирайте награды и серии 🔥. Вес, еда и пульс видны только вам.
            </p>
          </div>
        </section>
        <RegisterForm group={group} />
        <p className="mt-5 text-center text-sm text-ink-2">
          Уже есть аккаунт?{" "}
          <Link href={loginHref} className="font-medium text-accent-ink underline">
            Войти и вступить
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Регистрация</h1>
      <p className="mb-4 text-sm text-ink-2">Вас пригласили в Health. Придумайте пароль, и можно начинать.</p>
      {code ? (
        <RegisterForm code={code} />
      ) : (
        <Notice tone="warn">В ссылке нет кода приглашения. Попросите новую ссылку у того, кто вас пригласил.</Notice>
      )}
    </>
  );
}
