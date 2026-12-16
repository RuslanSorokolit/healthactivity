import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { Card, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { JoinGroupForm } from "../game/game-client";

export const metadata: Metadata = { title: "Приглашение в группу" };

export default function JoinPage({ searchParams }: PageProps<"/join">) {
  return (
    <>
      <PageHeader title="Приглашение" />
      <div className="lg:max-w-xl">
        <Suspense fallback={<PageSkeleton />}>
          <Join searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function Join({ searchParams }: { searchParams: PageProps<"/join">["searchParams"] }) {
  const { userId } = await requireUser();
  const sp = await searchParams;
  const code = typeof sp.code === "string" ? sp.code : "";
  if (!hasAdminKey() || !/^[A-Za-z0-9_-]{10,40}$/.test(code)) {
    return <Notice tone="error">Ссылка-приглашение неполная. Попросите прислать её ещё раз.</Notice>;
  }
  // The invited person isn't a member yet, so the group is read with the server key.
  const admin = createAdminClient();
  const { data: group } = await admin.from("groups").select("id, name, emoji").eq("invite_code", code).maybeSingle();
  if (!group) return <Notice tone="error">Группа не найдена: возможно, ссылку обновили. Попросите новую.</Notice>;
  const { data: members } = await admin.from("group_members").select("user_id").eq("group_id", group.id);
  const ids = (members ?? []).map((m) => m.user_id as string);
  if (ids.includes(userId)) redirect(`/people/group?id=${group.id}`);
  const { data: people } = ids.length ? await admin.from("profiles").select("display_name").in("id", ids) : { data: [] };
  const names = (people ?? []).map((p) => p.display_name as string).filter(Boolean);

  return (
    <Card>
      <div className="flex flex-col items-center text-center">
        <span className="animate-pop-in flex size-20 items-center justify-center rounded-full bg-accent-wash text-4xl">{group.emoji}</span>
        <h2 className="mt-4 text-xl font-semibold">{group.name}</h2>
        {names.length > 0 && <p className="mt-1 text-sm text-ink-2">В группе: {names.join(", ")}</p>}
        <p className="mt-4 max-w-sm text-sm text-ink-2">
          Участники видят очки, серии и награды друг друга, а ещё шаги, тренировки, сон и готовность. Вес, еда, алкоголь и цикл скрыты, пока вы сами их не включите. Что показывать, можно поменять на странице группы.
        </p>
        <div className="mt-5 w-full max-w-xs">
          <JoinGroupForm code={code} />
        </div>
      </div>
    </Card>
  );
}
