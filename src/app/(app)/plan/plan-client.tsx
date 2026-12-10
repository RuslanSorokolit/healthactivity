"use client";

import clsx from "clsx";
import { useActionState, useOptimistic, useState, useTransition } from "react";
import { Check, Clock, Gauge, HeartPulse, RotateCcw, X } from "lucide-react";
import { archivePlan, markSession, retryPlan } from "@/app/actions/plan";
import { rateInsight } from "@/app/actions/feedback";
import type { FormState } from "@/app/actions/auth";
import { SubmitButton, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { INTENSITY_LABELS, KIND_LABELS, type PlanSession } from "@/lib/plan/types";
import type { SessionState } from "@/lib/plan/sessions";

export interface WeekDay {
  date: string;
  dayNum: number;
  wd: string;
  isToday: boolean;
  session: PlanSession | null;
  state: SessionState | null;
  recorded: string | null;
}

const STATE_TEXT: Partial<Record<SessionState, string>> = {
  done: "Выполнено",
  partial: "Частично",
  skipped: "Пропущено",
  missed: "Не выполнено",
  today: "Сегодня",
  upcoming: "Впереди",
};

/** One calendar week of the plan: a strip of days and the chosen day's session. */
export function WeekView({ weeks }: { weeks: Array<{ label: string; days: WeekDay[] }> }) {
  const [weekIdx, setWeekIdx] = useState(0);
  const days = weeks[weekIdx]?.days ?? [];
  const todayIdx = days.findIndex((d) => d.isToday);
  const firstPlanned = days.findIndex((d) => d.session && d.session.kind !== "rest");
  const [picked, setPicked] = useState<Record<number, number>>({});
  const sel = picked[weekIdx] ?? (todayIdx >= 0 ? todayIdx : Math.max(0, firstPlanned));
  const day = days[sel];

  return (
    <div>
      {weeks.length > 1 && (
        <div className="mb-3 grid grid-cols-2 rounded-xl border border-line bg-surface-2 p-1" role="tablist">
          {weeks.map((w, i) => (
            <button
              key={w.label}
              type="button"
              role="tab"
              aria-selected={i === weekIdx}
              onClick={() => setWeekIdx(i)}
              className={clsx("rounded-lg py-1.5 text-sm", i === weekIdx ? "bg-surface font-medium shadow-sm" : "text-ink-2")}
            >
              {w.label}
            </button>
          ))}
        </div>
      )}
      <ol className="grid grid-cols-7 gap-1" aria-label="Дни недели">
        {days.map((d, i) => {
          const s = d.session;
          const rest = !s || s.kind === "rest";
          return (
            <li key={d.date}>
              <button
                type="button"
                onClick={() => setPicked({ ...picked, [weekIdx]: i })}
                aria-pressed={i === sel}
                aria-label={`${d.wd} ${d.dayNum}: ${s ? s.title : "нет плана"}${d.state && STATE_TEXT[d.state] ? `, ${STATE_TEXT[d.state]}` : ""}`}
                className={clsx(
                  "relative flex w-full flex-col items-center gap-0.5 rounded-xl border py-2 transition active:scale-95",
                  i === sel ? "border-accent bg-accent-wash" : "border-transparent hover:bg-surface-2",
                  d.isToday && i !== sel && "border-line",
                )}
              >
                <span className={clsx("text-[11px]", d.isToday ? "font-semibold text-accent-ink" : "text-ink-2")}>{d.wd}</span>
                <span className={clsx("tabular text-sm", d.isToday && "font-semibold")}>{d.dayNum}</span>
                <span aria-hidden className={clsx("text-lg leading-none", rest && "opacity-40 grayscale")}>
                  {s ? KIND_LABELS[s.kind].emoji : "·"}
                </span>
                <StateDot state={d.state} />
              </button>
            </li>
          );
        })}
      </ol>
      {day && <SessionDetail day={day} />}
    </div>
  );
}

function StateDot({ state }: { state: SessionState | null }) {
  if (state === "done")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-good text-on-accent">
        <Check aria-hidden className="size-3" strokeWidth={3} />
      </span>
    );
  if (state === "partial") return <span className="size-4 rounded-full border-2 border-good bg-[linear-gradient(90deg,var(--good)_50%,transparent_50%)]" />;
  if (state === "missed" || state === "skipped")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-surface-2 text-ink-3">
        <X aria-hidden className="size-3" strokeWidth={3} />
      </span>
    );
  if (state === "today" || state === "upcoming") return <span className="size-4 rounded-full border-2 border-line" />;
  return <span className="size-4" />;
}

function SessionDetail({ day }: { day: WeekDay }) {
  const s = day.session;
  if (!s) return <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm text-ink-2">На этот день в плане ничего нет.</p>;
  const rest = s.kind === "rest";
  return (
    <div className="mt-3 rounded-xl bg-surface-2 p-3.5">
      <div className="flex items-start gap-3">
        <span aria-hidden className="text-2xl leading-none">
          {KIND_LABELS[s.kind].emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug">{s.title}</p>
          {!rest && (
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-2">
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden className="size-3.5" />
                {s.duration_min} мин
              </span>
              <span className="inline-flex items-center gap-1">
                <Gauge aria-hidden className="size-3.5" />
                {INTENSITY_LABELS[s.intensity]}
              </span>
              {s.hr_low && s.hr_high && (
                <span className="inline-flex items-center gap-1">
                  <HeartPulse aria-hidden className="size-3.5" />
                  пульс {s.hr_low}–{s.hr_high}
                </span>
              )}
            </p>
          )}
          {s.revised && <p className="mt-1 text-xs text-accent-ink">Изменено на итогах недели</p>}
        </div>
      </div>

      {s.details && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed">{s.details}</p>}

      {s.exercises.length > 0 && (
        <ol className="mt-3 divide-y divide-line rounded-xl bg-surface">
          {s.exercises.map((e, i) => (
            <li key={i} className="flex gap-3 px-3 py-2.5">
              <span className="tabular w-4 shrink-0 text-sm text-ink-3">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-[15px] font-medium">{e.name}</span>
                  <span className="tabular text-sm text-ink-2">
                    {e.sets ? `${e.sets} × ${e.reps}` : e.reps}
                    {e.rest_s ? ` · отдых ${e.rest_s >= 60 ? `${Math.round((e.rest_s / 60) * 10) / 10} мин`.replace(".", ",") : `${e.rest_s} с`}` : ""}
                  </span>
                </div>
                {e.note && <p className="mt-0.5 text-xs text-ink-2">{e.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}

      {!rest && <SessionStatus day={day} />}
    </div>
  );
}

function SessionStatus({ day }: { day: WeekDay }) {
  const s = day.session!;
  const [mark, setMark] = useOptimistic<PlanSession["mark"], PlanSession["mark"]>(s.mark, (_, next) => next);
  const [pending, startTransition] = useTransition();
  const set = (next: PlanSession["mark"]) =>
    startTransition(async () => {
      setMark(next);
      await markSession(s.id, next);
    });
  const autoDone = day.state === "done" && !s.mark;
  const due = day.state !== "upcoming";

  if (autoDone) {
    return (
      <p className="mt-3 flex items-center gap-2 text-sm text-good-ink">
        <Check aria-hidden className="size-4" strokeWidth={3} />
        Выполнено по данным часов{day.recorded ? `: ${day.recorded}` : ""}
      </p>
    );
  }
  if (mark) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className={clsx("inline-flex items-center gap-1.5", mark === "done" ? "text-good-ink" : "text-ink-2")}>
          {mark === "done" ? <Check aria-hidden className="size-4" strokeWidth={3} /> : <X aria-hidden className="size-4" />}
          {mark === "done" ? "Отмечено: выполнено" : "Отмечено: пропущено"}
        </span>
        <button type="button" disabled={pending} onClick={() => set(null)} className="inline-flex items-center gap-1 text-accent-ink">
          <RotateCcw aria-hidden className="size-3.5" />
          отменить
        </button>
      </div>
    );
  }
  if (!due) return <p className="mt-3 text-xs text-ink-2">Тренировка засчитается сама, если часы её запишут. Без часов отметьте вручную в этот день.</p>;
  return (
    <div className="mt-3 space-y-2">
      {day.state === "partial" && day.recorded && <p className="text-sm text-ink-2">Часы записали: {day.recorded}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={pending} onClick={() => set("done")} className={clsx(buttonClass("primary"), "min-h-10 flex-1 text-sm")}>
          <Check aria-hidden className="size-4" />
          Сделал(а)
        </button>
        <button type="button" disabled={pending} onClick={() => set("skipped")} className={clsx(buttonClass("secondary"), "min-h-10 flex-1 text-sm")}>
          Пропускаю
        </button>
      </div>
      <p className="text-xs text-ink-3">Если часы запишут тренировку, она засчитается сама.</p>
    </div>
  );
}

export function RetryPlanButton() {
  const [state, action] = useActionState<FormState, FormData>(retryPlan, {});
  return (
    <form action={action} className="space-y-2">
      <SubmitButton pendingText="Запускаю…">Попробовать ещё раз</SubmitButton>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </form>
  );
}

export function ArchivePlanButton() {
  const [confirm, setConfirm] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!confirm) {
    return (
      <button type="button" onClick={() => setConfirm(true)} className="text-sm text-ink-2 underline">
        Остановить план
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>Остановить текущий план? История останется.</span>
      <button type="button" disabled={pending} onClick={() => startTransition(() => archivePlan())} className={clsx(buttonClass("danger"), "min-h-9 text-sm")}>
        Остановить
      </button>
      <button type="button" onClick={() => setConfirm(false)} className="text-ink-2 underline">
        Отмена
      </button>
    </div>
  );
}

export function InsightActions({ id, vote }: { id: string; vote: number | null }) {
  const [v, setV] = useOptimistic<number | null, number | null>(vote, (_, next) => next);
  const [hidden, setHidden] = useState(false);
  const [, startTransition] = useTransition();
  if (hidden) return <p className="text-xs text-ink-3">Скрыто: больше не будет учитываться в советах.</p>;
  return (
    <div className="flex items-center gap-3 text-xs">
      <button
        type="button"
        aria-pressed={v === 1}
        onClick={() =>
          startTransition(async () => {
            setV(v === 1 ? null : 1);
            await rateInsight(id, v === 1 ? "clear" : "up");
          })
        }
        className={clsx("rounded-full border px-2.5 py-1", v === 1 ? "border-good bg-good/10 text-good-ink" : "border-line text-ink-2")}
      >
        👍 Похоже на правду
      </button>
      <button
        type="button"
        onClick={() =>
          startTransition(async () => {
            setHidden(true);
            await rateInsight(id, "down");
          })
        }
        className="rounded-full border border-line px-2.5 py-1 text-ink-2"
      >
        Не про меня
      </button>
    </div>
  );
}
