"use client";

import clsx from "clsx";
import { useId, useOptimistic, useRef, useState, useTransition } from "react";
import { setCheckinNote, setCheckinScale, setDayGoal, setGoalStatus, setWeekGoal, setWeekGoalStatus } from "@/app/actions/work";
import { GOAL_MAX, GOAL_STATUSES, GOAL_STATUS_LABEL, SCALE_INFO, eveningBlock, type CheckinDay, type CheckinRow, type GoalStatus, type ScaleKey } from "@/lib/work/rules";

/* ------------------------------------------------------------------------------------------------
 * Small parts
 * ---------------------------------------------------------------------------------------------- */

function ScaleRow({ k, value, onChange }: { k: ScaleKey; value: number | null; onChange: (v: number | null) => void }) {
  const info = SCALE_INFO[k];
  return (
    <fieldset>
      <legend className="flex w-full items-baseline gap-2">
        <span className="text-[15px] font-semibold">{info.label}</span>
        {info.hint && <span className="truncate text-xs text-ink-3">{info.hint}</span>}
      </legend>
      <div className="mt-1.5 grid grid-cols-5 gap-1.5">
        {[1, 2, 3, 4, 5].map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            aria-label={`${info.label}: ${v} из 5${v === 1 ? `, ${info.low}` : v === 5 ? `, ${info.high}` : ""}`}
            onClick={() => onChange(value === v ? null : v)}
            className={clsx(
              "tabular h-10 rounded-xl border text-sm font-semibold transition-colors",
              value === v ? "border-accent bg-accent-wash text-accent-ink" : "border-line bg-surface-2 text-ink-2 hover:bg-surface-3",
            )}
          >
            {v}
          </button>
        ))}
      </div>
      <div aria-hidden className="mt-1 flex justify-between text-[11px] text-ink-3">
        <span>{info.low}</span>
        <span>{info.high}</span>
      </div>
    </fieldset>
  );
}

export function StatusChips({ value, onChange, label }: { value: GoalStatus | null; onChange: (v: GoalStatus | null) => void; label: string }) {
  return (
    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={label}>
      {GOAL_STATUSES.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={value === s}
          onClick={() => onChange(value === s ? null : s)}
          className={clsx(
            "min-h-10 rounded-xl border px-2 text-sm transition-colors",
            value === s ? "border-accent bg-accent-wash font-semibold text-accent-ink" : "border-line bg-surface-2 text-ink-2 hover:bg-surface-3",
          )}
        >
          <span aria-hidden className="mr-1">
            {GOAL_STATUS_LABEL[s].emoji}
          </span>
          {GOAL_STATUS_LABEL[s].label}
        </button>
      ))}
    </div>
  );
}

/** One line of text saved when the field loses focus (or on Enter). */
function GoalField({ initial, placeholder, label, onSave }: { initial: string | null; placeholder: string; label: string; onSave: (text: string) => Promise<{ error?: string }> }) {
  const [saved, setSaved] = useState(initial ?? "");
  const [note, setNote] = useState<{ ok?: boolean; error?: string } | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const save = () => {
    const text = (ref.current?.value ?? "").replace(/\s+/g, " ").trim();
    if (text === saved) return;
    start(async () => {
      const res = await onSave(text);
      if (res.error) setNote({ error: res.error });
      else {
        setSaved(text);
        setNote({ ok: true });
        setTimeout(() => setNote(null), 2000);
      }
    });
  };
  return (
    <div>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        defaultValue={initial ?? ""}
        placeholder={placeholder}
        maxLength={GOAL_MAX}
        enterKeyHint="done"
        className="field"
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      <p className={clsx("mt-1 min-h-4 text-xs", note?.error ? "text-critical-ink" : "text-ink-3")} aria-live="polite">
        {pending ? "Сохраняю…" : note?.error ? note.error : note?.ok ? "Сохранено ✓" : ""}
      </p>
    </div>
  );
}

type Values = Partial<Record<ScaleKey, number | null>> & { goal_status?: GoalStatus | null };

function useValues(initial: Values) {
  const [values, setValues] = useOptimistic<Values, Values>(initial, (cur, patch) => ({ ...cur, ...patch }));
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const run = (patch: Values, action: () => Promise<{ error?: string }>) =>
    start(async () => {
      setValues(patch);
      const res = await action();
      setError(res.error ?? null);
    });
  return { values, error, run };
}

/* ------------------------------------------------------------------------------------------------
 * The daily card on «Сегодня»
 * ---------------------------------------------------------------------------------------------- */

const asStatus = (v: string | null | undefined): GoalStatus | null => (v === "done" || v === "partly" || v === "not" ? v : null);

export function DayCheckin({
  today,
  yesterday,
  tomorrowGoal,
  hour,
}: {
  today: CheckinRow | null;
  yesterday: CheckinRow | null;
  tomorrowGoal: string | null;
  hour: number;
}) {
  const t = useValues({
    energy: today?.energy ?? null,
    mood: today?.mood ?? null,
    drive: today?.drive ?? null,
    productivity: today?.productivity ?? null,
    goal_status: asStatus(today?.goal_status),
  });
  const y = useValues({ productivity: yesterday?.productivity ?? null, goal_status: asStatus(yesterday?.goal_status) });
  const [noteOpen, setNoteOpen] = useState(Boolean(today?.note));
  // Keeps the morning question about yesterday on screen after it is answered.
  const [block] = useState(() => eveningBlock(hour, yesterday));
  const [todayGoal, setTodayGoal] = useState(today?.goal ?? "");
  // In the evening, a morning already answered folds into one line: the card is then a few taps.
  const [morningOpen, setMorningOpen] = useState(() => !(block.kind === "today" && today?.energy != null && today?.mood != null && today?.drive != null));

  const scale = (s: typeof t, day: CheckinDay, k: ScaleKey) => <ScaleRow k={k} value={s.values[k] ?? null} onChange={(v) => s.run({ [k]: v }, () => setCheckinScale(day, k, v))} />;

  return (
    <div>
      {morningOpen ? (
        <div className="space-y-3">
          {scale(t, "today", "energy")}
          {scale(t, "today", "mood")}
          {scale(t, "today", "drive")}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="text-ink-2">Утром: </span>
            энергия <b className="tabular">{t.values.energy}</b> · настроение <b className="tabular">{t.values.mood}</b> · драйв <b className="tabular">{t.values.drive}</b>
          </span>
          <button type="button" onClick={() => setMorningOpen(true)} className="shrink-0 text-xs font-semibold text-accent-ink">
            Изменить
          </button>
        </div>
      )}
      {t.error && <p className="mt-2 text-sm text-critical-ink">{t.error}</p>}

      <div className={clsx("mt-4", !morningOpen && "hidden")}>
        <p className="mb-1.5 text-[15px] font-semibold">
          <span aria-hidden>🎯 </span>Главное сегодня
        </p>
        <GoalField
          initial={today?.goal ?? null}
          label="Главное дело сегодня"
          placeholder="Одно дело, которое двигает вперёд"
          onSave={async (text) => {
            const res = await setDayGoal("today", text);
            if (!res.error) setTodayGoal(text);
            return res;
          }}
        />
        {noteOpen ? (
          <GoalField initial={today?.note ?? null} label="Заметка" placeholder="Заметка: например, болит колено" onSave={setCheckinNote} />
        ) : (
          <button type="button" onClick={() => setNoteOpen(true)} className="text-xs font-semibold text-accent-ink">
            + Заметка о самочувствии
          </button>
        )}
      </div>

      <div className="mt-4 border-t border-line pt-4">
        {block.kind === "today" ? (
          <div className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-2">Итог дня</p>
            {scale(t, "today", "productivity")}
            {todayGoal && (
              <div>
                <p className="mb-1.5 text-sm">
                  Главное дело «<span className="font-semibold">{todayGoal}</span>» сделано?
                </p>
                <StatusChips label="Главное сделано?" value={t.values.goal_status ?? null} onChange={(v) => t.run({ goal_status: v }, () => setGoalStatus("today", v))} />
              </div>
            )}
            <div>
              <p className="mb-1.5 text-sm font-semibold">Главное на завтра</p>
              <GoalField initial={tomorrowGoal} label="Главное дело завтра" placeholder="Одно дело на завтра" onSave={(text) => setDayGoal("tomorrow", text)} />
            </div>
          </div>
        ) : block.kind === "yesterday" ? (
          <div className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-2">Вчерашний день</p>
            {scale(y, "yesterday", "productivity")}
            {block.goal && (
              <div>
                <p className="mb-1.5 text-sm">
                  Вчерашнее главное дело «<span className="font-semibold">{block.goal}</span>» сделано?
                </p>
                <StatusChips label="Вчерашнее главное сделано?" value={y.values.goal_status ?? null} onChange={(v) => y.run({ goal_status: v }, () => setGoalStatus("yesterday", v))} />
              </div>
            )}
            {y.error && <p className="text-sm text-critical-ink">{y.error}</p>}
          </div>
        ) : (
          <p className="text-sm text-ink-2">Вечером здесь появится итог дня: продуктивность, сделано ли главное и главное на завтра.</p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The week's goal on «Фокус»
 * ---------------------------------------------------------------------------------------------- */

export function WeekGoalEditor({
  which,
  text,
  status,
  placeholder,
}: {
  which: "this" | "last";
  text: string | null;
  status: GoalStatus | null;
  placeholder: string;
}) {
  const [goal, setGoal] = useState(text ?? "");
  const s = useValues({ goal_status: status });
  return (
    <div className="space-y-2">
      <GoalField
        initial={text}
        label={which === "this" ? "Цель этой недели" : "Цель прошлой недели"}
        placeholder={placeholder}
        onSave={async (t) => {
          const res = await setWeekGoal(which, t);
          if (!res.error) setGoal(t);
          return res;
        }}
      />
      {goal && (
        <StatusChips
          label={which === "this" ? "Цель недели сделана?" : "Цель прошлой недели сделана?"}
          value={s.values.goal_status ?? null}
          onChange={(v) => s.run({ goal_status: v }, () => setWeekGoalStatus(which, v))}
        />
      )}
      {s.error && <p className="text-sm text-critical-ink">{s.error}</p>}
    </div>
  );
}
