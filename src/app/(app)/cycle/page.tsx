import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronLeft, Lock } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadCycle } from "@/lib/cycle/server";
import { PHASES, calendarMarks, cycleStats, periodsFrom, type CycleToday, type Phase } from "@/lib/cycle/rules";
import { addDays, daysBetween, formatDayRu, isIsoDate, plural, weekdayIndex } from "@/lib/utils/dates";
import { Card, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { CycleEnableButton, CycleSettingsForm, DeleteCycleButton, FlowPicker, PeriodButtons, SymptomChips } from "./cycle-client";

export const metadata: Metadata = { title: "Цикл" };

export default function CyclePage({ searchParams }: PageProps<"/cycle">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Cycle searchParams={searchParams} />
    </Suspense>
  );
}

const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const PERIOD = "#ff6b81";
const FERTILE = "#c084fc";

const days = (n: number) => `${n} ${plural(n, ["день", "дня", "дней"])}`;

function PrivacyLine() {
  return (
    <p className="flex items-start gap-1.5 text-xs text-ink-3">
      <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      Видно только вам. Не попадает в ленту, группы, «Люди» и уведомления. Claude получает только фазу и симптомы, чтобы подстроить советы.
    </p>
  );
}

async function Cycle({ searchParams }: { searchParams: PageProps<"/cycle">["searchParams"] }) {
  const { supabase, userId, today, profile } = await requireUser();
  const sp = await searchParams;
  const state = await loadCycle(supabase, userId, today, { includeDisabled: true, sex: profile.sex ?? null });
  const back = (
    <Link href="/" className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-ink-2 lg:hidden">
      <ChevronLeft aria-hidden className="size-4" />
      Сегодня
    </Link>
  );

  // Not set up yet, or turned off.
  if (!state || !state.settings.enabled) {
    return (
      <div className="space-y-4 lg:max-w-2xl">
        {back}
        <PageHeader title="Цикл" subtitle="Тренировки, питание и восстановление с учётом фазы" />
        {state && !state.settings.enabled && state.days.length > 0 && (
          <Card title="Учёт цикла выключен">
            <p className="mb-3 text-sm text-ink-2">Записи сохранены ({state.days.length}), но советы их не учитывают.</p>
            <div className="flex flex-wrap gap-2">
              <CycleEnableButton enabled label="Включить снова" variant="secondary" />
              <DeleteCycleButton />
            </div>
          </Card>
        )}
        <Card title="Зачем это нужно">
          <ul className="space-y-2 text-sm">
            <li>🌒 После месячных энергии больше: хорошее время для тяжёлых тренировок и новых рекордов.</li>
            <li>🌖 Во второй половине цикла пульс покоя выше, а HRV ниже. Приложение не примет это за переутомление.</li>
            <li>🌘 Перед месячными советы станут мягче, а прибавку веса из-за воды приложение не посчитает жиром.</li>
            <li>🍽️ Калории и питание подстроятся под фазу: аппетит во второй половине цикла выше.</li>
          </ul>
          <div className="mt-3">
            <PrivacyLine />
          </div>
        </Card>
        <Card title="Включить учёт цикла">
          <p className="mb-3 text-sm text-ink-2">Достаточно отметить начало последних месячных. Длину цикла можно не указывать: приложение посчитает её само через 2–3 цикла.</p>
          <CycleSettingsForm setup today={today} initial={state?.settings ?? { cycle_len: null, period_len: null, hormonal: false }} />
        </Card>
      </div>
    );
  }

  const { settings, today: c } = state;
  const selected = typeof sp.date === "string" && isIsoDate(sp.date) && sp.date <= today && sp.date >= addDays(today, -400) ? sp.date : today;
  const selectedRow = state.days.find((d) => d.date === selected) ?? null;
  const periods = periodsFrom(state.days.filter((d) => d.date <= today));
  const stats = cycleStats(periods, settings);
  const phase: Phase | null = c?.phase ?? null;
  const info = phase ? PHASES[phase] : null;

  // Three months: the previous one, this one and the next one.
  const monthStart = `${today.slice(0, 8)}01`;
  const prevMonth = `${addDays(monthStart, -1).slice(0, 8)}01`;
  const nextMonth = `${addDays(monthStart, 32).slice(0, 8)}01`;
  const months = [prevMonth, monthStart, nextMonth];
  const lastDay = addDays(`${addDays(nextMonth, 32).slice(0, 8)}01`, -1);
  const marks = new Map(calendarMarks(state.days, c, prevMonth, lastDay, today).map((m) => [m.date, m]));

  return (
    <div className="space-y-4 lg:space-y-5">
      {back}
      <PageHeader title="Цикл" subtitle={settings.hormonal ? "С учётом гормональной контрацепции" : "Фаза, прогноз и самочувствие"} />

      <Split
        aside={
          <>
            <Card title={selected === today ? "Сегодня" : formatDayRu(selected, { weekday: true })}>
              {selected !== today && (
                <Link href="/cycle" className="-mt-2 mb-3 inline-block text-sm text-accent-ink">
                  ← к сегодняшнему дню
                </Link>
              )}
              <p className="mb-1.5 text-sm font-semibold">Выделения</p>
              <FlowPicker key={`f-${selected}`} date={selected} flow={selectedRow?.flow ?? null} />
              <p className="mb-1.5 mt-4 text-sm font-semibold">Самочувствие</p>
              <SymptomChips key={`s-${selected}`} date={selected} selected={selectedRow?.symptoms ?? []} />
              <p className="mt-3 text-xs text-ink-3">Симптомы сегодня и вчера Claude учтёт в утреннем совете.</p>
            </Card>

            <Card title="Ваш цикл">
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-surface-2 p-3">
                  <dt className="text-ink-2">Длина цикла</dt>
                  <dd className="mt-0.5 text-lg font-bold">{days(stats.cycle_len)}</dd>
                  <dd className="text-xs text-ink-3">{stats.source === "logged" ? `по ${stats.lengths.slice(-6).length} ${plural(stats.lengths.slice(-6).length, ["циклу", "циклам", "циклам"])}` : stats.source === "settings" ? "как вы указали" : "обычная, пока нет данных"}</dd>
                </div>
                <div className="rounded-xl bg-surface-2 p-3">
                  <dt className="text-ink-2">Месячные</dt>
                  <dd className="mt-0.5 text-lg font-bold">{days(stats.period_len)}</dd>
                  <dd className="text-xs text-ink-3">{stats.spread != null ? (stats.spread <= 3 ? "цикл регулярный" : `разброс ±${String(stats.spread).replace(".", ",")} дн.`) : "в среднем"}</dd>
                </div>
              </dl>
              {periods.length > 0 && (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {periods
                    .slice(-6)
                    .reverse()
                    .map((p, i, arr) => {
                      const next = i > 0 ? arr[i - 1] : null;
                      return (
                        <li key={p.start} className="flex items-center justify-between gap-2 py-2">
                          <span>
                            {formatDayRu(p.start)} · {days(p.days)}
                          </span>
                          <span className="tabular text-ink-2">{next ? `цикл ${daysBetween(p.start, next.start)} дн.` : "текущий"}</span>
                        </li>
                      );
                    })}
                </ul>
              )}
            </Card>

            <Card title="Настройки">
              {state.implicit && <p className="mb-3 text-xs text-ink-3">Учёт включён автоматически, потому что в профиле указан женский пол. Всё можно поправить здесь.</p>}
              <CycleSettingsForm today={today} initial={settings} />
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                <CycleEnableButton enabled={false} label="Выключить учёт цикла" />
                <DeleteCycleButton />
              </div>
              <div className="mt-3">
                <PrivacyLine />
              </div>
            </Card>
          </>
        }
      >
        <StatusCard c={c} today={today} />

        {info && phase && (
          <Card title="Как подстроиться" eyebrow={<span style={{ color: info.color }}>{info.emoji} {info.label}</span>}>
            <ul className="space-y-3 text-sm">
              <li>
                <p className="font-semibold">🏃 Тренировки</p>
                <p className="mt-0.5 text-ink-2">{info.training}</p>
              </li>
              <li>
                <p className="font-semibold">🍽️ Питание</p>
                <p className="mt-0.5 text-ink-2">{info.food}</p>
              </li>
              <li>
                <p className="font-semibold">😴 Восстановление</p>
                <p className="mt-0.5 text-ink-2">{info.recovery}</p>
              </li>
            </ul>
            {!settings.hormonal && (
              <details className="group mt-4 border-t border-line pt-3">
                <summary className="cursor-pointer list-none text-sm font-semibold text-accent-ink">Все фазы цикла →</summary>
                <ul className="mt-3 space-y-3 text-sm">
                  {(["menstrual", "follicular", "ovulation", "luteal", "late_luteal"] as const).map((p) => (
                    <li key={p}>
                      <p className="font-semibold">
                        {PHASES[p].emoji} {PHASES[p].label}
                      </p>
                      <p className="mt-0.5 text-ink-2">{PHASES[p].short}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
        )}

        <Card title="Календарь">
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {months.map((m) => (
              <Month key={m} first={m} marks={marks} today={today} selected={selected} />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-full" style={{ background: PERIOD }} /> месячные
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-full border-2 border-dashed" style={{ borderColor: PERIOD }} /> прогноз
            </span>
            {!settings.hormonal && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-full" style={{ background: `${FERTILE}55` }} /> овуляция (примерно)
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-ink-2" /> симптомы
            </span>
          </div>
          <p className="mt-2 text-xs text-ink-3">Нажмите на прошедший день, чтобы отметить выделения или самочувствие. Прогноз не заменяет контрацепцию.</p>
        </Card>
      </Split>
    </div>
  );
}

function StatusCard({ c, today }: { c: CycleToday | null; today: string }) {
  if (!c) {
    return (
      <Card title="Отметьте начало месячных">
        <p className="mb-3 text-sm text-ink-2">
          Когда начнутся месячные, нажмите кнопку ниже. Если они были недавно, нажмите на их первый день в календаре и выберите выделения, или укажите дату в «Настройках». С этого дня приложение начнёт считать фазы и прогноз. Если на iPhone месячные отмечаются в «Здоровье», они подтянутся сами.
        </p>
        <PeriodButtons inPeriod={false} />
      </Card>
    );
  }
  const info = PHASES[c.phase];
  const late = c.days_to_next < 0;
  return (
    <section className="card overflow-hidden rounded-3xl p-4 sm:p-5 lg:p-6" style={{ background: `linear-gradient(135deg, ${info.color}22, transparent 65%)` }}>
      <p className="text-xs font-bold uppercase tracking-[0.08em]" style={{ color: info.color }}>
        {info.emoji} {info.label}
      </p>
      <h2 className="mt-1 text-[26px] font-bold leading-tight tracking-tight">День {c.day}</h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{info.short}</p>
      <p className="mt-3 text-sm">
        {c.in_period ? (
          <>Месячные идут. Когда закончатся, отметьте это: так прогноз будет точнее.</>
        ) : late ? (
          <>
            Месячные ожидались {formatDayRu(c.next_start)}, задержка {days(-c.days_to_next)}.
          </>
        ) : (
          <>
            Следующие месячные примерно <b>{formatDayRu(c.next_start)}</b>
            {c.days_to_next === 0 ? " (сегодня)" : `, через ${days(c.days_to_next)}`} ±{c.window} дн.
          </>
        )}
      </p>
      {c.confidence === "low" && !c.in_period && <p className="mt-1 text-xs text-ink-3">Прогноз примерный: после 2–3 отмеченных циклов он станет точнее.</p>}
      {c.ovulation && !c.in_period && c.ovulation >= today && daysBetween(today, c.ovulation) <= 10 && (
        <p className="mt-1 text-xs text-ink-3">Овуляция ожидается около {formatDayRu(c.ovulation)}.</p>
      )}
      <div className="mt-4">
        <PeriodButtons inPeriod={c.in_period} />
      </div>
    </section>
  );
}

function Month({
  first,
  marks,
  today,
  selected,
}: {
  first: string;
  marks: Map<string, { flow: string | null; predicted: boolean; fertile: boolean; symptoms: number; today: boolean }>;
  today: string;
  selected: string;
}) {
  const month = Number(first.slice(5, 7)) - 1;
  const cells: Array<string | null> = Array.from({ length: weekdayIndex(first) }, () => null);
  for (let d = first; d.slice(5, 7) === first.slice(5, 7); d = addDays(d, 1)) cells.push(d);
  return (
    <div>
      <p className="mb-2 text-sm font-semibold">
        {MONTHS[month]} {first.slice(0, 4)}
      </p>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-ink-3">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const m = marks.get(d);
          const flow = m?.flow;
          const style: React.CSSProperties = flow
            ? { background: PERIOD, opacity: flow === "spotting" ? 0.45 : flow === "light" ? 0.7 : 1, color: "#fff" }
            : m?.predicted
              ? { border: `2px dashed ${PERIOD}` }
              : m?.fertile
                ? { background: `${FERTILE}40` }
                : {};
          const content = (
            <span
              className={clsx(
                "relative flex aspect-square items-center justify-center rounded-full text-[13px] tabular",
                d === today && "font-bold ring-2 ring-ink/70",
                d === selected && d !== today && "ring-2 ring-accent",
                d > today && !m?.predicted && !m?.fertile && "text-ink-3",
              )}
              style={style}
            >
              {Number(d.slice(8))}
              {(m?.symptoms ?? 0) > 0 && <span className="absolute bottom-0.5 size-1 rounded-full bg-current" />}
            </span>
          );
          return d <= today ? (
            <Link key={d} href={d === today ? "/cycle" : `/cycle?date=${d}`} scroll={false} aria-label={formatDayRu(d)}>
              {content}
            </Link>
          ) : (
            <span key={d}>{content}</span>
          );
        })}
      </div>
    </div>
  );
}
