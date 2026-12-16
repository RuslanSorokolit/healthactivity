"use client";

import clsx from "clsx";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Lock, Search, UserPlus } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { answerGroupInvite, cancelGroupInvite, inviteToGroup, saveGroupShare } from "@/app/actions/groups";
import { SHARE_INFO, SHARE_KEYS, type GroupShare } from "@/lib/groups/share";
import { Avatar } from "@/components/game";
import { SubmitButton, Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

const norm = (s: string) => s.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

export interface Candidate {
  id: string;
  name: string;
  avatar: string | null;
  level: number;
  invited: boolean;
}

/** Everyone in the app who isn't in the group yet, with «Пригласить» next to each. */
export function AddPeople({ groupId, people }: { groupId: string; people: Candidate[] }) {
  const [q, setQ] = useState("");
  const query = norm(q);
  const shown = query ? people.filter((p) => norm(p.name).includes(query)) : people;
  if (!people.length) return <p className="text-sm text-ink-2">Все, кто есть в приложении, уже в группе. Новых людей зовите по ссылке ниже.</p>;
  return (
    <div>
      {people.length >= 6 && (
        <label className="relative mb-2 block">
          <span className="sr-only">Найти человека</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти по имени" className="field !pl-9" enterKeyHint="search" autoComplete="off" />
        </label>
      )}
      {shown.length === 0 ? (
        <p className="py-3 text-center text-sm text-ink-2">По запросу «{q.trim()}» никого не нашлось.</p>
      ) : (
        <ul className="-my-1 divide-y divide-line">
          {shown.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2.5">
              <Avatar id={p.id} name={p.name} avatar={p.avatar} size={36} level={p.level} badge={false} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
              <InviteButton groupId={groupId} personId={p.id} invited={p.invited} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function InviteButton({ groupId, personId, invited }: { groupId: string; personId: string; invited: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (invited) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-good-ink">
        <Check aria-hidden className="size-3.5" /> Приглашение отправлено
      </span>
    );
  }
  return (
    <span className="flex shrink-0 flex-col items-end">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await inviteToGroup(groupId, personId);
            setError(res.error ?? null);
            router.refresh();
          })
        }
        className={clsx(buttonClass("secondary"), "min-h-9 px-3 text-sm")}
      >
        {pending ? <Spinner /> : <UserPlus aria-hidden className="size-4" />} Пригласить
      </button>
      {error && <span className="mt-1 max-w-48 text-right text-xs text-critical-ink">{error}</span>}
    </span>
  );
}

export function CancelInviteButton({ groupId, personId, name }: { groupId: string; personId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (confirm(`Отменить приглашение для ${name}?`)) start(() => cancelGroupInvite(groupId, personId));
      }}
      className="text-xs text-ink-2 underline disabled:opacity-50"
    >
      Отменить
    </button>
  );
}

/** What I show to this group: a checkbox per kind of data. */
export function ShareForm({ groupId, share, cycleAvailable }: { groupId: string; share: GroupShare; cycleAvailable: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(saveGroupShare.bind(null, groupId), {});
  const keys = SHARE_KEYS.filter((k) => k !== "cycle" || cycleAvailable || share.cycle);
  const common = keys.filter((k) => !SHARE_INFO[k].personal);
  const personal = keys.filter((k) => SHARE_INFO[k].personal);
  const item = (k: (typeof SHARE_KEYS)[number]) => (
    <label key={k} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
      <span className="min-w-0 text-sm">
        {SHARE_INFO[k].label}
        <span className="block text-xs text-ink-2">{SHARE_INFO[k].detail}</span>
      </span>
      <input type="checkbox" name={`share_${k}`} defaultChecked={share[k]} className="size-5 shrink-0 accent-[var(--accent)]" />
    </label>
  );
  return (
    <form action={action} className="space-y-3">
      <div className="space-y-2">{common.map(item)}</div>
      {personal.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-2">
            <Lock aria-hidden className="size-3.5" /> Личное: по умолчанию скрыто
          </legend>
          {personal.map(item)}
        </fieldset>
      )}
      <p className="text-xs text-ink-3">Очки, серии и награды участники видят всегда. В каждой группе свои настройки.</p>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && <Notice tone="ok">{state.ok}</Notice>}
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

/** «Вступить» / «Отказаться» on an invitation in «Люди». */
export function InviteAnswer({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>({});
  const answer = (accept: boolean) =>
    start(async () => {
      const res = await answerGroupInvite(groupId, accept);
      setState(res ?? {});
      router.refresh();
    });
  if (state.ok) return <p className="text-sm text-ink-2">{state.ok}</p>;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button type="button" disabled={pending} onClick={() => answer(true)} className={clsx(buttonClass("primary"), "flex-1")}>
          {pending ? <Spinner /> : <Check aria-hidden className="size-4" />} Вступить
        </button>
        <button type="button" disabled={pending} onClick={() => answer(false)} className={clsx(buttonClass("secondary"), "flex-1")}>
          Отказаться
        </button>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}
