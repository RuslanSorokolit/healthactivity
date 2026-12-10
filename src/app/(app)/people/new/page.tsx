import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadGroups, loadPeople } from "@/lib/game/queries";
import { Card, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { ChallengeForm, type PickGroup, type PickPerson } from "../people-client";

export const metadata: Metadata = { title: "Новый вызов" };

export default function NewChallengePage({ searchParams }: PageProps<"/people/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewChallenge searchParams={searchParams} />
    </Suspense>
  );
}

async function NewChallenge({ searchParams }: { searchParams: PageProps<"/people/new">["searchParams"] }) {
  const { supabase, userId } = await requireUser();
  const sp = await searchParams;
  const [groups, peopleMap] = await Promise.all([loadGroups(supabase, userId), loadPeople(supabase)]);
  const people: PickPerson[] = [...peopleMap.entries()]
    .filter(([id]) => id !== userId)
    .map(([id, p]) => ({ id, name: p.name, avatar: p.avatar, level: p.level }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const pickGroups: PickGroup[] = groups.filter((g) => g.members > 1).map((g) => ({ id: g.id, name: g.name, emoji: g.emoji, members: g.members }));

  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const withIds = one(sp.with).split(",").filter(Boolean);
  const group = pickGroups.find((g) => g.id === one(sp.group))?.id ?? null;
  const kind = one(sp.kind) === "custom" ? "custom" : "metric";

  return (
    <>
      <Link href="/people" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-2">
        <ChevronLeft aria-hidden className="size-4" /> Люди
      </Link>
      <PageHeader title="Новый вызов" subtitle="Соревнование по данным часов или своё задание с фото или видео" />
      {people.length === 0 ? (
        <Card title="Пока некого вызвать">
          <p className="mb-3 text-sm text-ink-2">Вызвать можно тех, кто с вами в одной группе. Пригласите близких по ссылке, и они появятся здесь.</p>
          <Link href={groups.length ? "/game/league" : "/game/league?new=1"} className={clsx(buttonClass("primary"), "w-full")}>
            {groups.length ? "Открыть ссылку-приглашение" : "Создать группу"}
          </Link>
        </Card>
      ) : (
        <Split
          sticky
          aside={
            <Card title="Как это работает" className="hidden lg:block">
              <ul className="space-y-2.5 text-sm text-ink-2">
                <li>📨 Вызов приходит в раздел «Люди», на значке появляется точка. Человек принимает или отказывается.</li>
                <li>📊 Вызов по данным часов считается сам, честно для Garmin, Apple Watch и Android. Участники видят только итог по выбранному показателю.</li>
                <li>🎯 В своём задании каждый присылает фото или видео, остальные его засчитывают. Если никто не возразил до конца срока, оно засчитывается само.</li>
                <li>🏆 Итоги подводятся на следующий день после конца, в полдень. Победа в групповом вызове попадает в ленту группы.</li>
              </ul>
            </Card>
          }
        >
          <Card>
            <ChallengeForm
              people={people}
              groups={pickGroups}
              preset={{ with: withIds.length || group ? withIds : people.length === 1 ? [people[0].id] : [], group, kind }}
            />
          </Card>
        </Split>
      )}
    </>
  );
}
