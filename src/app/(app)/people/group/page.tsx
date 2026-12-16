import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Swords, UserPlus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { loadFeed, loadPeople } from "@/lib/game/queries";
import { loadGroupPage, loadSnapshots } from "@/lib/groups/server";
import { buildTable, type GroupPeriod } from "@/lib/groups/table";
import { sharedText } from "@/lib/groups/share";
import { nowMs, plural } from "@/lib/utils/dates";
import { Card, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { buttonClass } from "@/components/button-class";
import { Avatar } from "@/components/game";
import { CreateGroupForm, InviteShare, LeaveGroupButton, RemoveMemberButton, ResetInviteButton } from "../../game/game-client";
import { FeedList } from "../../game/feed";
import { AddPeople, CancelInviteButton, ShareForm, type Candidate } from "./group-client";
import { GroupTable } from "./group-table";

export const metadata: Metadata = { title: "Группа" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIODS: Record<GroupPeriod, string> = { today: "Сегодня", week: "7 дней" };

export default function GroupRoute({ searchParams }: PageProps<"/people/group">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Group searchParams={searchParams} />
    </Suspense>
  );
}

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const back = (
  <Link href="/people" className="inline-flex items-center gap-0.5 hover:text-ink">
    <ChevronLeft aria-hidden className="size-4" /> Люди
  </Link>
);

function NewGroup() {
  return (
    <>
      <PageHeader eyebrow={back} title="Новая группа" subtitle="Семья, друзья или команда: участники видят показатели друг друга" />
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Card>
          <CreateGroupForm />
        </Card>
        <Card title="Что будет видно в группе">
          <ul className="space-y-2 text-sm text-ink-2">
            <li>📊 Общая таблица: готовность, сон, шаги, активные минуты, тренировки, пульс покоя и HRV каждого, за сегодня и за 7 дней.</li>
            <li>🔒 Каждый сам выбирает, что показывать группе. Вес, еда и вода выключены, пока человек их не включит. Алкоголь и цикл видны, только если человек сам это разрешит.</li>
            <li>➕ Позвать можно любого, у кого уже есть аккаунт: он получит приглашение и сам решит, вступать ли. Остальных зовите по ссылке.</li>
            <li>🏆 Общий рейтинг по очкам, лента тренировок и наград, вызовы всей группе.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}

async function Group({ searchParams }: { searchParams: PageProps<"/people/group">["searchParams"] }) {
  const { supabase, userId, profile } = await requireUser();
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  if (sp.new === "1" || !id) return <NewGroup />;

  const missing = (
    <>
      <PageHeader eyebrow={back} title="Группа" />
      <Notice tone="warn">Группа не найдена или вы в ней больше не состоите.</Notice>
    </>
  );
  if (!UUID.test(id) || !hasAdminKey()) return missing;
  const admin = createAdminClient();
  const page = await loadGroupPage(supabase, admin, userId, id);
  if (!page) return missing;

  const period: GroupPeriod = sp.period === "week" ? "week" : "today";
  const memberIds = new Set(page.members.map((m) => m.user_id));
  const owner = page.members.find((m) => m.role === "owner");
  const [snapshots, feed, people, ownerAdmin, cycleRow, link] = await Promise.all([
    loadSnapshots(admin, page.members, userId),
    loadFeed(supabase, userId, 60),
    loadPeople(supabase),
    owner?.user_id === userId
      ? Promise.resolve(profile.is_admin)
      : owner
        ? admin
            .from("profiles")
            .select("is_admin")
            .eq("id", owner.user_id)
            .maybeSingle()
            .then((r) => Boolean(r.data?.is_admin))
        : Promise.resolve(false),
    supabase.from("cycle_settings").select("enabled").eq("user_id", userId).maybeSingle(),
    origin().then((o) => `${o}/join?code=${page.invite_code}`),
  ]);

  // Your own column first: it shows exactly what the others see about you.
  const ordered = [...snapshots.filter((s) => s.is_me), ...snapshots.filter((s) => !s.is_me)];
  const rows = buildTable(ordered, period);
  const me = page.members.find((m) => m.user_id === userId)!;
  const others = page.members.length - 1;
  const invitedIds = new Set(page.invites.map((i) => i.user_id));
  const candidates: Candidate[] = [...people.entries()]
    .filter(([pid]) => pid !== userId && !memberIds.has(pid))
    .map(([pid, p]) => ({ id: pid, name: p.name || "Без имени", avatar: p.avatar, level: p.level, invited: invitedIds.has(pid) }))
    .sort((a, b) => Number(a.invited) - Number(b.invited) || a.name.localeCompare(b.name, "ru"));
  const groupFeed = feed.filter((f) => memberIds.has(f.user_id)).slice(0, 15);
  const cycleAvailable = profile.sex === "female" ? cycleRow.data?.enabled !== false : cycleRow.data?.enabled === true;
  const linkNote = ownerAdmin
    ? "По ссылке можно сразу создать аккаунт и вступить, даже если человек ещё не пользуется приложением."
    : "По этой ссылке вступают те, у кого уже есть аккаунт. Новых людей регистрирует администратор.";
  const isOwner = page.role === "owner";

  const membersCard = (
    <Card
      title={`Участники: ${page.members.length}`}
      action={
        <a href="#add" className="inline-flex items-center gap-1 text-sm text-accent-ink">
          <UserPlus aria-hidden className="size-4" /> Добавить
        </a>
      }
    >
      <ul className="-my-1 divide-y divide-line">
        {page.members.map((m) => (
          <li key={m.user_id} className="flex items-center gap-3 py-2">
            <Avatar id={m.user_id} name={m.name} avatar={m.avatar} size={36} level={m.level} badge={false} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block truncate font-medium">{m.user_id === userId ? `${m.name} (вы)` : m.name}</span>
              <span className="block truncate text-xs text-ink-3">
                {m.role === "owner" ? "создатель · " : ""}показывает {sharedText(m.share, { cycle: m.sex === "female" })}
              </span>
            </span>
            {isOwner && m.user_id !== userId && <RemoveMemberButton groupId={page.id} userId={m.user_id} name={m.name} />}
          </li>
        ))}
        {page.invites.map((i) => (
          <li key={i.user_id} className="flex items-center gap-3 py-2 opacity-80">
            <Avatar id={i.user_id} name={i.name} avatar={i.avatar} size={36} badge={false} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block truncate font-medium">{i.name}</span>
              <span className="block text-xs text-ink-3">приглашение отправлено, ждём ответа</span>
            </span>
            <CancelInviteButton groupId={page.id} personId={i.user_id} name={i.name} />
          </li>
        ))}
      </ul>
    </Card>
  );

  const addCard = (
    <Card title="Добавить людей" className="scroll-mt-4">
      <div id="add" />
      <p className="mb-3 text-sm text-ink-2">Человек получит приглашение в разделе «Люди» и уведомление на телефон. В группу он попадёт, только когда сам нажмёт «Вступить».</p>
      <AddPeople groupId={page.id} people={candidates} />
      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Кого ещё нет в приложении</span>
          {isOwner && <ResetInviteButton groupId={page.id} />}
        </div>
        <InviteShare link={link} groupName={page.name} />
        <p className="mt-2 text-xs text-ink-3">{linkNote} Если ссылка попала не туда, нажмите «Новая ссылка»: старая перестанет работать.</p>
      </div>
    </Card>
  );

  return (
    <>
      <PageHeader
        eyebrow={back}
        title={
          <>
            <span aria-hidden>{page.emoji}</span> {page.name}
          </>
        }
        subtitle={`${page.members.length} ${plural(page.members.length, ["участник", "участника", "участников"])} · каждый сам выбирает, что показывать`}
        action={
          others >= 1 ? (
            <Link href={`/people/new?group=${page.id}`} className={clsx(buttonClass("secondary"), "min-h-10 whitespace-nowrap px-3.5 text-sm")}>
              <Swords aria-hidden className="size-4" /> <span className="max-[400px]:sr-only">Вызов группе</span>
            </Link>
          ) : undefined
        }
      />

      {sp.created === "1" && (
        <div className="mb-4">
          <Notice tone="ok">Группа создана. Теперь добавьте людей: ниже есть список всех, кто уже пользуется приложением, и ссылка для остальных.</Notice>
        </div>
      )}
      {sp.joined === "1" && (
        <div className="mb-4">
          <Notice tone="ok">
            Вы в группе. Участники видят ваши {sharedText(me.share, { cycle: cycleAvailable })}. Поменять можно ниже, в блоке «Что вы показываете группе».
          </Notice>
        </div>
      )}

      {/* Phones: table, people, settings, then the feed. Laptops: table and feed on the left, the rest on the right. */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] lg:grid-rows-[auto_1fr] lg:gap-5">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <Card
            title="Как дела у всех"
            action={
              <nav aria-label="Период" className="inline-flex shrink-0 rounded-xl border border-line bg-surface-2 p-1">
                {(Object.keys(PERIODS) as GroupPeriod[]).map((p) => (
                  <Link
                    key={p}
                    href={`/people/group?id=${page.id}${p === "week" ? "&period=week" : ""}`}
                    aria-current={p === period ? "page" : undefined}
                    scroll={false}
                    className={clsx("rounded-lg px-3 py-1 text-sm font-semibold transition-colors", p === period ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink")}
                  >
                    {PERIODS[p]}
                  </Link>
                ))}
              </nav>
            }
          >
            {others === 0 && (
              <div className="mb-4 rounded-2xl border border-dashed border-line-2 p-3.5 text-sm text-ink-2">
                В группе пока только вы. Добавьте близких, и здесь появятся их показатели рядом с вашими.{" "}
                <a href="#add" className="font-medium text-accent-ink">
                  Добавить людей
                </a>
              </div>
            )}
            {rows.length > 0 ? (
              <GroupTable members={ordered} rows={rows} />
            ) : (
              <p className="text-sm text-ink-2">Пока нет данных: они появятся после синхронизации часов.</p>
            )}
            <p className="mt-3 text-xs text-ink-3">
              {period === "today" ? "«Сегодня» у каждого своё: по его часовому поясу. " : "Последние 7 дней каждого. "}
              👑 — лучший результат в группе. В вашем столбце видно ровно то, что видят о вас остальные.
            </p>
            <div className="mt-3 border-t border-line pt-3">
              <Link href={`/game/league?group=${page.id}`} className="inline-flex items-center gap-1 text-sm text-accent-ink">
                Рейтинг по очкам и подиум <ChevronRight aria-hidden className="size-4" />
              </Link>
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:space-y-5">
          {others === 0 ? (
            <>
              {addCard}
              {membersCard}
            </>
          ) : (
            <>
              {membersCard}
              {addCard}
            </>
          )}
          <Card title="Что вы показываете группе">
            <ShareForm groupId={page.id} share={me.share} cycleAvailable={cycleAvailable} />
          </Card>
          <div className="px-1">
            <LeaveGroupButton groupId={page.id} owner={isOwner} alone={page.members.length <= 1} />
          </div>
        </div>

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <Card title="Лента группы">
            <FeedList items={groupFeed} meId={userId} now={nowMs()} tz={profile.timezone} />
          </Card>
        </div>
      </div>
    </>
  );
}
