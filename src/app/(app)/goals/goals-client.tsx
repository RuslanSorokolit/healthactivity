"use client";

import clsx from "clsx";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Info, Pencil, Plus, Sparkles, X } from "lucide-react";
import { archiveGoal, logGoalResult, parseGoalText, previewGoal, saveGoal } from "@/app/actions/goals";
import type { GoalCardModel } from "@/lib/goals/card";
import type { GoalDraft } from "@/lib/goals/draft";
import type { GoalKind } from "@/lib/goals/model";
import { buttonClass } from "@/components/button-class";
import { Spinner } from "@/components/submit-button";
import { Card } from "@/components/ui";

const EXAMPLES = ["Возраст тела 35 лет", "Похудеть до 85 кг к лету", "10 000 шагов в день", "Спать по 7,5 часа", "Подтягиваться 10 раз"];

const KIND_OPTIONS: Array<{ kind: GoalKind; label: string; title: string }> = [
  { kind: "body_age", label: "Возраст тела", title: "Омолодить тело" },
  { kind: "weight", label: "Вес", title: "Прийти к весу" },
  { kind: "body_fat", label: "Жир в теле", title: "Снизить процент жира" },
  { kind: "vo2max", label: "Выносливость (VO2max)", title: "Поднять выносливость" },
  { kind: "rhr", label: "Пульс покоя", title: "Снизить пульс покоя" },
  { kind: "steps", label: "Шаги в день", title: "Больше ходить" },
  { kind: "sleep", label: "Сон за ночь", title: "Спать дольше" },
  { kind: "training", label: "Тренировки в неделю", title: "Тренироваться регулярно" },
  { kind: "alcohol", label: "Алкоголь в неделю", title: "Пить меньше алкоголя" },
  { kind: "water", label: "Вода в день", title: "Пить больше воды" },
  { kind: "hrv", label: "HRV", title: "Поднять HRV" },
  { kind: "custom", label: "Своя цель", title: "Своя цель" },
];

/** What the number field means for each measure. */
const NUMBER_HINT: Record<GoalKind, string> = {
  body_age: "лет",
  weight: "кг",
  body_fat: "%",
  vo2max: "мл/кг/мин",
  rhr: "уд/мин",
  hrv: "мс",
  steps: "шагов в день",
  sleep: "часов за ночь, например 7,5",
  training: "тренировок в неделю",
  alcohol: "порций в неделю",
  water: "литров в день",
  custom: "",
};

const TONE: Record<GoalCardModel["tone"], { fg: string; bg: string }> = {
  good: { fg: "var(--good-ink)", bg: "rgba(61, 220, 151, 0.12)" },
  accent: { fg: "var(--m-hrv)", bg: "rgba(34, 211, 238, 0.12)" },
  warning: { fg: "var(--warning)", bg: "rgba(251, 191, 36, 0.12)" },
  bad: { fg: "var(--critical-ink)", bg: "rgba(248, 113, 113, 0.12)" },
  muted: { fg: "var(--ink-2)", bg: "var(--surface-3)" },
};

const toNumber = (s: string): number | null => {
  const v = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() !== "" && Number.isFinite(v) ? v : null;
};
const numText = (v: number | null) => (v == null ? "" : String(v).replace(".", ","));

export function GoalsClient({ cards, prefill, ai, aside }: { cards: GoalCardModel[]; prefill: string; ai: boolean; aside: ReactNode }) {
  const [drafts, setDrafts] = useState<Array<{ key: number; card: GoalCardModel; replaceId: string | null }>>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const keyRef = useRef(1);
  const add = (card: GoalCardModel, replaceId: string | null = null) => setDrafts((d) => [...d, { key: keyRef.current++, card, replaceId }]);
  const drop = (key: number) => setDrafts((d) => d.filter((x) => x.key !== key));

  // Phones: the form, the goals, then «Как считаем». Laptops: the form and «Как считаем» side by side,
  // the goals in two columns under them.
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] lg:gap-5">
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1 lg:space-y-5">
        <NewGoal ai={ai} prefill={prefill} hasGoals={cards.length > 0} onCards={(cs) => cs.forEach((c) => add(c))} />
        {drafts.map((d) => (
          <DraftEditor key={d.key} initial={d.card} replaceId={d.replaceId} onDone={() => drop(d.key)} />
        ))}
      </div>

      {cards.length > 0 && (
        <div className="min-w-0 lg:col-span-2 lg:row-start-2">
          <h2 className="mb-3 px-1 pt-1 text-xs font-bold uppercase tracking-[0.08em] text-ink-head">{cards.length === 1 ? "Ваша цель" : "Ваши цели"}</h2>
          <div className="gap-5 lg:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid lg:[&>*]:mb-5">
            {cards.map((c) =>
              editing === c.id ? (
                <DraftEditor key={c.id} initial={c} replaceId={c.id} onDone={() => setEditing(null)} />
              ) : (
                <SavedGoal key={c.id} card={c} onEdit={() => setEditing(c.id)} />
              ),
            )}
          </div>
        </div>
      )}

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-1">{aside}</div>
    </div>
  );
}

function NewGoal({ ai, prefill, hasGoals, onCards }: { ai: boolean; prefill: string; hasGoals: boolean; onCards: (cards: GoalCardModel[]) => void }) {
  const [text, setText] = useState(prefill);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [manual, setManual] = useState(!ai);
  const [pending, start] = useTransition();

  const read = (value = text) =>
    start(async () => {
      setError(null);
      setQuestion(null);
      const r = await parseGoalText(value);
      if (r.error) {
        setError(r.error);
        setManual(true);
      } else if (r.question) setQuestion(r.question);
      else if (r.cards?.length) {
        onCards(r.cards);
        setText("");
      }
    });

  const pick = (kind: GoalKind) =>
    start(async () => {
      setError(null);
      const opt = KIND_OPTIONS.find((o) => o.kind === kind)!;
      const r = await previewGoal({ kind, title: opt.title, target: null, deadline: null, unit: null, lowerIsBetter: kind === "custom" ? false : null, wording: "", suggested: false });
      if ("error" in r) setError(r.error);
      else onCards([r]);
    });

  return (
    <Card title={hasGoals ? "Новая цель" : "Чего хотите добиться?"} eyebrow={<Sparkles aria-hidden className="size-3.5" />}>
      {ai && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            read();
          }}
        >
          <textarea
            className="field min-h-24 w-full resize-y"
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Например: хочу возраст тела 30 лет"
            aria-label="Цель своими словами"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" onClick={() => setText(ex)} className="rounded-full bg-surface-2 px-3 py-1.5 text-[13px] text-ink-2 transition hover:bg-surface-3 hover:text-ink">
                {ex}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending || text.trim().length < 3} className={buttonClass("primary")}>
              {pending ? (
                <>
                  <Spinner /> Разбираю
                </>
              ) : (
                "Разобрать цель"
              )}
            </button>
            <button type="button" onClick={() => setManual((m) => !m)} className="text-sm font-semibold text-accent-ink">
              {manual ? "Скрыть список" : "Выбрать показатель из списка"}
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-3">Можно написать несколько целей сразу. Сначала покажем, как поняли, и только потом цель сохранится.</p>
        </form>
      )}
      {question && <p className="mt-3 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-sm">{question}</p>}
      {error && <p className="mt-3 text-sm text-critical-ink">{error}</p>}
      {manual && (
        <div className={clsx(ai && "mt-4 border-t border-line pt-4")}>
          <p className="mb-2 text-sm font-semibold">Выберите показатель:</p>
          <div className="flex flex-wrap gap-1.5">
            {KIND_OPTIONS.map((o) => (
              <button key={o.kind} type="button" disabled={pending} onClick={() => pick(o.kind)} className="rounded-full border border-line-2 bg-surface-2 px-3 py-1.5 text-[13px] font-medium transition hover:bg-surface-3 disabled:opacity-60">
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** A goal that is not saved yet: the forecast updates as the number or the date change. */
function DraftEditor({ initial, replaceId, onDone }: { initial: GoalCardModel; replaceId: string | null; onDone: () => void }) {
  const [card, setCard] = useState(initial);
  const [draft, setDraft] = useState<GoalDraft>(initial.draft);
  const [number, setNumber] = useState(numText(initial.draft.target));
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [loading, startPreview] = useTransition();
  const first = useRef(true);

  // Re-check the forecast a moment after the number, the date or the measure change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      startPreview(async () => {
        const r = await previewGoal(draft);
        if ("error" in r) setError(r.error);
        else {
          setError(null);
          setCard(r);
        }
      });
    }, 450);
    return () => clearTimeout(t);
  }, [draft]);

  const setTarget = (s: string) => {
    setNumber(s);
    const v = toNumber(s);
    setDraft((d) => {
      // Keep the number in the title in step: «Сбросить вес до 85 кг» → «… до 80 кг».
      const old = d.target != null ? numText(d.target) : null;
      const title = old && v != null && d.title.includes(old) ? d.title.replace(old, numText(v)) : d.title;
      return { ...d, target: v, title, suggested: false };
    });
  };

  const save = () =>
    startSave(async () => {
      const r = await saveGoal(draft, replaceId);
      if (r.error) setError(r.error);
      else onDone();
    });

  return (
    <section className="card rounded-3xl border border-accent/30 p-4 sm:p-5 lg:p-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">{replaceId ? "Изменить цель" : "Как поняли цель"}</span>
        {loading && (
          <span className="flex items-center gap-1.5 text-xs text-ink-3">
            <Spinner /> пересчитываю
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-ink-2">Название</span>
          <input className="field w-full" value={draft.title} maxLength={80} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-ink-2">
            {card.label}
            {draft.kind === "custom" ? ", число (если есть)" : ", цель"}
          </span>
          <input className="field w-full" inputMode="decimal" value={number} onChange={(e) => setTarget(e.target.value)} placeholder={draft.kind === "custom" ? "необязательно" : ""} />
          {NUMBER_HINT[draft.kind] && <span className="mt-1 block text-xs text-ink-3">{NUMBER_HINT[draft.kind]}</span>}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-ink-2">Срок (необязательно)</span>
          <input type="date" className="field w-full" value={draft.deadline ?? ""} onChange={(e) => setDraft((d) => ({ ...d, deadline: e.target.value || null }))} />
          {draft.deadline && (
            <button type="button" onClick={() => setDraft((d) => ({ ...d, deadline: null }))} className="mt-1 text-xs font-semibold text-accent-ink">
              Без срока
            </button>
          )}
        </label>
        {draft.kind === "custom" && (
          <>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-2">Единица после числа</span>
              <input className="field w-full" maxLength={30} value={draft.unit ?? ""} onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value || null }))} placeholder="раз, минут, км" />
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={Boolean(draft.lowerIsBetter)} onChange={(e) => setDraft((d) => ({ ...d, lowerIsBetter: e.target.checked }))} className="size-4 accent-[var(--accent)]" />
              Меньше — лучше (например, время)
            </label>
          </>
        )}
      </div>

      {card.suggested && <p className="mt-3 text-sm text-ink-2">В тексте не было числа, поэтому предлагаем реальное на ближайшее время. Его можно поменять.</p>}

      <div className="mt-4 border-t border-line pt-4">
        <GoalBody card={card} />
      </div>

      {error && <p className="mt-3 text-sm text-critical-ink">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={saving || loading || (draft.kind !== "custom" && draft.target == null)} className={buttonClass("primary")}>
          {saving ? (
            <>
              <Spinner /> Сохраняю
            </>
          ) : replaceId ? (
            "Сохранить"
          ) : (
            "Поставить цель"
          )}
        </button>
        <button type="button" onClick={onDone} className={buttonClass("secondary")}>
          Отмена
        </button>
      </div>
    </section>
  );
}

function SavedGoal({ card, onEdit }: { card: GoalCardModel; onEdit: () => void }) {
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  return (
    <section className="card rounded-3xl p-4 sm:p-5 lg:p-6">
      <GoalBody card={card} saved />
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {card.kind === "custom" && card.id && <LogResult id={card.id} unit={card.draft.unit} />}
        <button type="button" onClick={onEdit} className={clsx(buttonClass("ghost"), "min-h-9 px-2 text-sm")}>
          <Pencil aria-hidden className="size-4" /> Изменить
        </button>
        {sure ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => start(() => archiveGoal(card.id!))}
              className={clsx(buttonClass("danger"), "min-h-9 px-3 text-sm")}
            >
              {pending ? <Spinner /> : null} Да, убрать цель
            </button>
            <button type="button" onClick={() => setSure(false)} className="text-sm text-ink-2">
              Оставить
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setSure(true)} className={clsx(buttonClass("ghost"), "min-h-9 px-2 text-sm !text-ink-2")}>
            <X aria-hidden className="size-4" /> Убрать
          </button>
        )}
      </div>
    </section>
  );
}

function LogResult({ id, unit }: { id: string; unit: string | null }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={clsx(buttonClass("secondary"), "min-h-9 px-3 text-sm")}>
        <Plus aria-hidden className="size-4" /> Отметить результат
      </button>
    );
  }
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const v = toNumber(value);
        if (v == null) return setError("Введите число.");
        start(async () => {
          const r = await logGoalResult(id, v);
          if (r.error) setError(r.error);
          else {
            setOpen(false);
            setValue("");
          }
        });
      }}
    >
      <input className="field w-32" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="сегодня" aria-label="Результат сегодня" />
      {unit && <span className="text-sm text-ink-2">{unit}</span>}
      <button type="submit" disabled={pending} className={clsx(buttonClass("primary"), "min-h-9 px-3 text-sm")}>
        {pending ? <Spinner /> : "Записать"}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-sm text-ink-2">
        Отмена
      </button>
      {error && <span className="w-full text-sm text-critical-ink">{error}</span>}
    </form>
  );
}

/** The forecast part of a goal card (the same for a draft and a saved goal). */
export function GoalBody({ card, saved = false }: { card: GoalCardModel; saved?: boolean }) {
  const tone = TONE[card.tone];
  return (
    <div>
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-xl">
          {card.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="text-[17px] font-bold leading-snug">{card.title}</p>
            <span className="shrink-0 rounded-full px-2.5 py-0.5 text-[13px] font-bold" style={{ color: tone.fg, background: tone.bg }}>
              {card.verdictLabel}
            </span>
          </div>
          {saved && card.wording && <p className="mt-0.5 truncate text-sm text-ink-3">«{card.wording}»</p>}
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-surface-2 px-3.5 py-2.5">
          <p className="text-xs text-ink-2">{card.kind === "custom" ? "Последний результат" : "Сейчас"}</p>
          <p className="tabular mt-0.5 text-[17px] font-bold">{card.nowText}</p>
        </div>
        <div className="rounded-2xl bg-surface-2 px-3.5 py-2.5">
          <p className="text-xs text-ink-2">Цель{card.deadlineText ? ` к ${card.deadlineText}` : ""}</p>
          <p className="tabular mt-0.5 text-[17px] font-bold text-accent-ink">{card.targetText}</p>
        </div>
      </div>

      {card.share != null && card.share >= 0.01 && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, Math.round(card.share * 100))}%` }} />
          </div>
          <p className="mt-1 text-xs text-ink-2">Пройдено {Math.round(card.share * 100)} % пути</p>
        </div>
      )}

      {card.verdictText && <p className="mt-3 text-[15px] leading-relaxed">{card.verdictText}</p>}
      {card.paceText && <p className="mt-1.5 text-sm font-semibold" style={{ color: card.paceText.startsWith("Отста") ? "var(--warning)" : "var(--good-ink)" }}>{card.paceText}</p>}

      {card.milestones.length > 0 && (
        <div className="mt-3.5">
          <p className="mb-1.5 text-xs font-bold uppercase tracking-[0.08em] text-ink-3">Вехи спокойным темпом</p>
          <ol className="flex flex-wrap gap-1.5">
            {card.milestones.map((m, i) => (
              <li key={m.date} className={clsx("rounded-xl px-3 py-1.5 text-[13px]", i === 0 ? "bg-accent-wash" : "bg-surface-2")}>
                <span className="text-ink-2">{m.when}</span> <b className="tabular">{m.value}</b>
              </li>
            ))}
          </ol>
        </div>
      )}

      {card.contributions.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-[0.08em] text-ink-3">Что даст больше всего</p>
          <ul className="space-y-2.5">
            {card.contributions.map((c) => (
              <li key={c.label} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{c.label}</p>
                  <p className="text-xs leading-relaxed text-ink-2">{c.action}</p>
                </div>
                <span className="tabular shrink-0 rounded-full bg-accent-wash px-2 py-0.5 text-sm font-bold text-accent-ink">{c.years}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {card.actions.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-bold uppercase tracking-[0.08em] text-ink-3">Что делать</p>
          <ul className="space-y-1.5 text-sm leading-relaxed">
            {card.actions.map((a) => (
              <li key={a} className="flex gap-2">
                <span aria-hidden className="text-accent-ink">•</span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {card.note && (
        <p className="mt-3 flex gap-2 text-xs leading-relaxed text-ink-2">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{card.note}</span>
        </p>
      )}
    </div>
  );
}
