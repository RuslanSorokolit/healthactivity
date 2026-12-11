import clsx from "clsx";
import { Card } from "@/components/ui";
import { MIN_EACH, MIN_RATED_DAYS, OUTCOME_LABEL, recipeSentence, resultSentence, valuesText, type FactorResult, type Verdict, type WorkDrivers, type WorkSummary } from "@/lib/work/drivers";
import type { WeekGoal } from "@/lib/work/server";
import { GOAL_STATUS_LABEL } from "@/lib/work/rules";
import { formatDayRu, plural, shortDateRu, weekdayIndex, weekdayShortRu } from "@/lib/utils/dates";
import { WeekGoalEditor } from "./work-client";

const n1 = (v: number | null) => (v == null ? "—" : String(v).replace(".", ","));

const VERDICT: Record<Verdict, { text: string; className: string }> = {
  clear: { text: "заметно", className: "bg-good/15 text-good-ink" },
  hint: { text: "намечается", className: "bg-warning/15 text-warning" },
  none: { text: "не видно", className: "bg-surface-3 text-ink-2" },
  few: { text: "мало данных", className: "text-ink-3" },
};

const GOAL_MARK: Record<string, string> = { "1": "✅", "0.5": "🌓", "0": "✖️" };

/** «Энергия и дела»: the week's goal, the last two weeks, and what drives productivity. */
export function WorkSection({
  today,
  drivers,
  summary,
  thisWeek,
  lastWeek,
  pastGoals,
}: {
  today: string;
  drivers: WorkDrivers;
  summary: WorkSummary;
  thisWeek: WeekGoal | null;
  lastWeek: WeekGoal | null;
  pastGoals: WeekGoal[];
}) {
  // Last week's goal can be answered until Wednesday, if it still has no answer.
  const askLast = lastWeek && !lastWeek.status && weekdayIndex(today) <= 2;
  const history = pastGoals.filter((g) => g.week_of !== (askLast ? lastWeek!.week_of : "")).slice(0, 4);
  const anyRated = summary.days.some((d) => d.productivity != null || d.drive != null || d.energy != null);
  const g = summary.goals;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Цель недели и ваши дни" eyebrow={<span>⚡ Энергия и дела</span>}>
        <p className="mb-1.5 text-sm text-ink-2">Одна главная цель на неделю, ради которой стоит держать энергию.</p>
        <WeekGoalEditor which="this" text={thisWeek?.text ?? null} status={thisWeek?.status ?? null} placeholder="Например: запустить лендинг" />
        {askLast && (
          <div className="mt-3 rounded-xl bg-surface-2 p-3">
            <p className="mb-2 text-sm">
              Прошлая неделя: «<span className="font-semibold">{lastWeek!.text}</span>» — получилось?
            </p>
            <WeekGoalEditor which="last" text={lastWeek!.text} status={null} placeholder="Цель прошлой недели" />
          </div>
        )}

        <div className="mt-4 border-t border-line pt-4">
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-2">Последние 14 дней</p>
          {anyRated || g.set > 0 ? (
            <>
              <DaysStrip summary={summary} today={today} />
              <p className="mt-2 text-sm">
                Продуктивность <b className="tabular">{n1(summary.productivity)}</b> · драйв <b className="tabular">{n1(summary.drive)}</b> · энергия{" "}
                <b className="tabular">{n1(summary.energy)}</b> <span className="text-ink-2">из 5 в среднем</span>
              </p>
              {g.answered > 0 && (
                <p className="mt-1 text-sm text-ink-2">
                  Главное дело дня: сделано {g.done} из {g.answered}
                  {g.partly > 0 && `, ещё ${g.partly} частично`}.
                </p>
              )}
            </>
          ) : (
            <p className="mt-1.5 text-sm text-ink-2">Пока нет отметок. Они делаются на экране «Сегодня» в карточке «Самочувствие и дела»: утром энергия, настроение и драйв, вечером — итог дня.</p>
          )}
        </div>

        {history.length > 0 && (
          <div className="mt-4 border-t border-line pt-3">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-2">Прошлые цели</p>
            <ul className="mt-1.5 space-y-1.5 text-sm">
              {history.map((h) => (
                <li key={h.week_of} className="flex gap-2">
                  <span aria-hidden className="w-5 shrink-0">
                    {h.status ? GOAL_STATUS_LABEL[h.status].emoji : "·"}
                  </span>
                  <span className="tabular w-12 shrink-0 text-ink-3">{shortDateRu(h.week_of)}</span>
                  <span className="min-w-0 text-ink-2">{h.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title="Что влияет на вашу продуктивность">
        <DriversList drivers={drivers} />
      </Card>
    </div>
  );
}

/** Productivity as bars, drive as a dot, and the main task's result under each day. */
function DaysStrip({ summary, today }: { summary: WorkSummary; today: string }) {
  return (
    <div className="mt-2" aria-label="Продуктивность и драйв за 14 дней">
      <div className="grid grid-cols-14 gap-1">
        {summary.days.map((d) => (
          <div key={d.date} className="flex flex-col items-center gap-1">
            <div className="relative h-14 w-full rounded-md bg-surface-2" title={`${formatDayRu(d.date)}: продуктивность ${d.productivity ?? "—"}, драйв ${d.drive ?? "—"}`}>
              {d.productivity != null && (
                <div className={clsx("absolute inset-x-0 bottom-0 rounded-md", d.date === today ? "bg-accent" : "bg-accent/45")} style={{ height: `${(d.productivity / 5) * 100}%` }} />
              )}
              {d.drive != null && (
                <span aria-hidden className="absolute left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-[var(--m-focus)] ring-2 ring-surface" style={{ bottom: `max(2px, calc(${(d.drive / 5) * 100}% - 8px))` }} />
              )}
            </div>
            <span aria-hidden className="h-4 text-[10px] leading-4">
              {d.goal_done != null ? GOAL_MARK[String(d.goal_done)] : d.has_goal ? "·" : ""}
            </span>
            <span className="text-[9px] text-ink-3">{weekdayShortRu(d.date).slice(0, 2)}</span>
          </div>
        ))}
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-3">
        <span>
          <span aria-hidden className="mr-1 inline-block size-2 rounded-sm bg-accent/60" />
          продуктивность
        </span>
        <span>
          <span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-[var(--m-focus)]" />
          драйв
        </span>
        <span>✅ главное сделано</span>
      </p>
    </div>
  );
}

function FactorRow({ r }: { r: FactorResult }) {
  const v = VERDICT[r.verdict];
  const s = r.stats;
  let detail: string;
  if (r.verdict === "clear") detail = resultSentence(r);
  else if (r.verdict === "hint") detail = `${resultSentence(r)} Пока может быть случайностью — нужно больше дней.`;
  else if (r.verdict === "none" && s) {
    detail = `Разницы пока не видно: ${OUTCOME_LABEL[r.outcome].toLowerCase()} ${valuesText(r)} (${s.nA} и ${s.nB} ${plural(s.nB, ["день", "дня", "дней"])}).`;
  } else {
    detail = `Пока мало дней для сравнения: ${s?.nA ?? 0} и ${s?.nB ?? 0} (нужно хотя бы по ${MIN_EACH}).`;
  }
  return (
    <li className={clsx("rounded-xl p-3", r.verdict === "clear" ? "bg-surface-2" : "bg-surface-2/60")}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold">{r.short}</p>
        <span className={clsx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", v.className)}>{v.text}</span>
      </div>
      <p className={clsx("mt-0.5 text-sm", r.verdict === "few" || r.verdict === "none" ? "text-ink-3" : "text-ink-2")}>{detail}</p>
    </li>
  );
}

function DriversList({ drivers }: { drivers: WorkDrivers }) {
  const { ratedDays, factors, recipe } = drivers;
  const progress = (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span>Собираю ваши отметки</span>
        <span className="tabular text-ink-2">
          {Math.min(ratedDays, MIN_RATED_DAYS)} из {MIN_RATED_DAYS} дней
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (ratedDays / MIN_RATED_DAYS) * 100)}%` }} />
      </div>
    </div>
  );
  if (ratedDays < 7) {
    return (
      <div className="space-y-3 text-sm">
        {progress}
        <p>
          Отмечайте на «Сегодня» драйв утром и продуктивность вечером. Через пару недель здесь будет видно, как сон, время отбоя, тренировки,
          алкоголь, вода и готовность влияют именно на ваши дела. Например: «после сна 7+ часов продуктивность выше на 30%».
        </p>
        <p className="text-ink-2">Выводы честные: только то, что повторяется в ваших днях, а не случайные совпадения.</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {ratedDays < MIN_RATED_DAYS && progress}
      {recipe && (
        <div className="rounded-xl border border-accent/30 bg-accent-wash p-3">
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">Ваш рецепт продуктивного дня</p>
          <p className="mt-1 text-sm">{recipeSentence(recipe)}</p>
        </div>
      )}
      <ul className="space-y-2">
        {factors.map((r) => (
          <FactorRow key={r.key} r={r} />
        ))}
      </ul>
      <p className="text-xs text-ink-3">
        По вашим отметкам за 9 недель. «Заметно» — разница повторяется и вряд ли случайна (не меньше {MIN_EACH} дней с каждой стороны и статистическая
        проверка). «Намечается» — нужно больше дней. Это связь в ваших данных, а не доказанная причина; заметные связи попадают в «Итоги» и в
        утренний совет.
      </p>
    </div>
  );
}
