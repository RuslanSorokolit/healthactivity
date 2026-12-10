"use client";

import clsx from "clsx";
import { useActionState, useEffect, useOptimistic, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, RefreshCw, Share2 } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { createGroup, joinGroup, leaveGroup, recalcGame, removeMember, resetInvite, toggleReaction } from "@/app/actions/game";
import { REACTIONS } from "@/lib/game/labels";
import { SubmitButton, Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

/** First visit: counts points for the days already in the app, then shows the page. */
export function GameBootstrap({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    recalcGame().then((res) => {
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }, [router]);
  if (error) return compact ? null : <Notice tone="error">{error}</Notice>;
  if (compact) {
    return (
      <div className="flex items-center gap-2 text-sm text-ink-2">
        <Spinner /> Считаю очки и награды…
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center">
      <Spinner />
      <p className="text-sm text-ink-2">Считаю очки, серии и награды за прошлые дни…</p>
    </div>
  );
}

export function RecalcButton() {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(async () => void (await recalcGame()))} className="inline-flex items-center gap-1.5 text-xs text-ink-2 disabled:opacity-50">
      <RefreshCw aria-hidden className={clsx("size-3.5", pending && "animate-spin")} />
      {pending ? "Пересчитываю…" : "Пересчитать"}
    </button>
  );
}

const noopSubscribe = () => () => {};

const GROUP_EMOJI = ["🏆", "👨‍👩‍👧", "❤️", "🔥", "💪", "🏃", "🚴", "🧘", "🌴", "⚡"];

export function CreateGroupForm({ compact = false }: { compact?: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(createGroup, {});
  return (
    <form action={action} className="space-y-3">
      <fieldset>
        <legend className="mb-1 text-sm text-ink-2">Значок</legend>
        <div className="flex flex-wrap gap-1.5">
          {GROUP_EMOJI.map((e, i) => (
            <label key={e} className="cursor-pointer">
              <input type="radio" name="emoji" value={e} defaultChecked={i === (compact ? 0 : 1)} className="peer sr-only" />
              <span className="flex size-10 items-center justify-center rounded-xl border border-line text-xl peer-checked:border-accent peer-checked:bg-accent-wash peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                {e}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Название</span>
        <input className="field" name="name" defaultValue={compact ? "" : "Семья"} placeholder="Например: Друзья по бегу" maxLength={40} required />
      </label>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton pendingText="Создаю…" className={compact ? undefined : "w-full"}>
        Создать группу
      </SubmitButton>
    </form>
  );
}

export function InviteShare({ link, groupName }: { link: string; groupName: string }) {
  const [copied, setCopied] = useState(false);
  const canShare = useSyncExternalStore(
    noopSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
  const text = `Присоединяйся к группе «${groupName}» в Health: будем соревноваться по очкам за шаги, сон и тренировки.`;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input className="field font-mono text-sm" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Ссылка-приглашение" />
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          aria-label="Скопировать ссылку"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </button>
      </div>
      {canShare && (
        <button type="button" className={clsx(buttonClass("primary"), "w-full")} onClick={() => navigator.share({ title: "Приглашение в Health", text, url: link }).catch(() => {})}>
          <Share2 aria-hidden className="size-4" />
          Отправить приглашение
        </button>
      )}
    </div>
  );
}

export function JoinGroupForm({ code }: { code: string }) {
  const [state, action] = useActionState<FormState, FormData>(() => joinGroup(code), {});
  return (
    <form action={action} className="space-y-3">
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton className="w-full" pendingText="Вступаю…">
        Вступить в группу
      </SubmitButton>
    </form>
  );
}

export function LeaveGroupButton({ groupId, owner, alone }: { groupId: string; owner: boolean; alone: boolean }) {
  const [pending, start] = useTransition();
  const question = alone
    ? "Вы последний участник: группа будет удалена. Продолжить?"
    : owner
      ? "Выйти из группы? Владельцем станет следующий участник."
      : "Выйти из группы? Ваши очки останутся у вас.";
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (confirm(question)) start(async () => void (await leaveGroup(groupId)));
      }}
      className="text-sm text-critical-ink disabled:opacity-50"
    >
      {pending ? "Выхожу…" : alone ? "Удалить группу" : "Выйти из группы"}
    </button>
  );
}

export function RemoveMemberButton({ groupId, userId, name }: { groupId: string; userId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (confirm(`Убрать ${name} из группы?`)) start(() => removeMember(groupId, userId));
      }}
      className="text-xs text-critical-ink disabled:opacity-50"
    >
      Убрать
    </button>
  );
}

export function ResetInviteButton({ groupId }: { groupId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (confirm("Старая ссылка перестанет работать. Создать новую?")) start(() => resetInvite(groupId));
      }}
      className="text-xs text-ink-2 underline disabled:opacity-50"
    >
      Новая ссылка
    </button>
  );
}

interface ReactionState {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export function ReactionBar({ eventId, reactions, own }: { eventId: string; reactions: ReactionState[]; own: boolean }) {
  const initial = REACTIONS.map((e) => reactions.find((r) => r.emoji === e) ?? { emoji: e, count: 0, mine: false, names: [] });
  const [state, setOptimistic] = useOptimistic(initial, (cur, [emoji, on]: [string, boolean]) =>
    cur.map((r) => (r.emoji === emoji ? { ...r, mine: on, count: Math.max(0, r.count + (on ? 1 : -1)) } : r)),
  );
  const [, start] = useTransition();
  const [burst, setBurst] = useState<string | null>(null);
  // On my own events only the reactions others gave are shown.
  const visible = own ? state.filter((r) => r.count > 0) : state;
  if (!visible.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {visible.map((r) => (
        <button
          key={r.emoji}
          type="button"
          disabled={own}
          aria-pressed={r.mine}
          title={r.names.length ? r.names.join(", ") : undefined}
          onClick={() => {
            const on = !r.mine;
            if (on) {
              setBurst(r.emoji);
              setTimeout(() => setBurst(null), 900);
            }
            start(async () => {
              setOptimistic([r.emoji, on]);
              await toggleReaction(eventId, r.emoji, on);
            });
          }}
          className={clsx(
            "relative inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-sm transition active:scale-95",
            r.mine ? "border-accent bg-accent-wash" : "border-line bg-surface",
            own && "cursor-default",
          )}
        >
          <span aria-hidden>{r.emoji}</span>
          {r.count > 0 && <span className="tabular text-xs text-ink-2">{r.count}</span>}
          <span className="sr-only">{r.mine ? "убрать реакцию" : "поставить реакцию"}</span>
          {burst === r.emoji && (
            <span aria-hidden className="animate-float-up pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 text-lg">
              {r.emoji}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
