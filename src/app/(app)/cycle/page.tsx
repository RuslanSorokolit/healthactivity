import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import clsx from "clsx";
import { ChevronLeft, Lock } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { computeCycleProfile, loadCycle, periodsOf, type CycleState } from "@/lib/cycle/server";
import { BODY_PHASES, cycleFlags, shiftOn } from "@/lib/cycle/physiology";
import { PHASES, calendarMarks, cycleStats, periodsFrom, type CycleToday, type Phase } from "@/lib/cycle/rules";
import { addDays, daysBetween, formatDayRu, isIsoDate, plural, weekdayIndex } from "@/lib/utils/dates";
import { Card, Notice, PageHeader, PageSkeleton, Split } from "@/components/ui";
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
      Видно только вам. Не попадает в ленту, группы, «Люди» и уведомления. Claude получает фазу, симптомы и ваши средние по фазам, чтобы подстроить советы.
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
            <li>🫀 Во второй половине цикла пульс покоя выше, а HRV ниже. Готовность сравнивает их с нормой для вашей фазы и не примет гормоны за переутомление.</li>
            <li>📈 Через 2 цикла приложение покажет, как фазы влияют именно на вас: сон, пульс, энергия, симптомы. Советы будут опираться на это, а не на средние цифры.</li>
            <li>🏃 Самые тяжёлые тренировки — на дни, когда вам обычно легче. При спазмах — лёгкое движение: оно уменьшает боль.</li>
            <li>🍽️ Железо в дни месячных, жара и вода во второй половине цикла. Прибавку веса из-за воды перед месячными приложение не посчитает жиром.</li>
            <li>🩺 Приложение подскажет, если что-то в цикле стоит обсудить с врачом.</li>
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
                          <span className="tabular text-ink-2">{next ? `цикл ${days(daysBetween(p.start, next.start))}` : "текущий"}</span>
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

        {c && !settings.hormonal && (
          <Suspense fallback={<Card title="Как цикл влияет на вас"><p className="text-sm text-ink-3">Считаю по вашим данным…</p></Card>}>
            <PersonalCard state={state} today={today} />
          </Suspense>
        )}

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

        <ScienceCard hormonal={settings.hormonal} />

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
            {c.days_to_next === 0 ? " (сегодня)" : `, через ${days(c.days_to_next)}`} ±{days(c.window)}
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

const PHASE_SHORT: Record<(typeof BODY_PHASES)[number], string> = {
  menstrual: "🌑 Месячные",
  follicular: "🌒 После месячных",
  ovulation: "🌕 Овуляция",
  luteal: "🌖 Вторая половина",
  late_luteal: "🌘 Перед месячными",
};

const signed = (v: number | null | undefined, digits = 0, unit = "") =>
  v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${String(Math.abs(Number(v.toFixed(digits)))).replace(".", ",")}${unit}`;

/** Her own pattern by phase, what readiness allows for today, and signs worth a doctor's look. */
async function PersonalCard({ state, today }: { state: CycleState; today: string }) {
  const { supabase, userId } = await requireUser();
  const p = periodsOf(state, today);
  if (!p) return null;
  const [profile, planRes] = await Promise.all([
    computeCycleProfile(supabase, userId, today, state).catch(() => null),
    supabase.from("plans").select("goal").eq("user_id", userId).eq("status", "active").maybeSingle(),
  ]);
  const shift = shiftOn(today, { periods: p.periods, stats: p.stats, hormonal: false, profile: profile?.phases });
  const flags = cycleFlags(p.periods, p.stats, state.days, today, { losingWeight: planRes.data?.goal === "lose_weight" });
  const rows = BODY_PHASES.filter((ph) => profile?.phases[ph]);
  const withWork = rows.some((ph) => profile?.phases[ph]?.productivity != null);
  return (
    <Card title="Как цикл влияет на вас">
      {flags.length > 0 && (
        <div className="mb-4 space-y-2">
          {flags.map((f) => (
            <Notice key={f.key} tone="warn">
              {f.text}
            </Notice>
          ))}
        </div>
      )}
      {profile?.facts.length ? (
        <ul className="space-y-1.5 text-sm">
          {profile.facts.map((f) => (
            <li key={f}>• {f}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">
          {p.periods.length < 2
            ? "Когда будут отмечены хотя бы два цикла, здесь появится, как фазы влияют именно на вас: сон, пульс покоя, HRV, энергия и частые симптомы. Советы будут опираться на это."
            : rows.length
              ? "Заметных различий между фазами у вас пока нет: цикл почти не влияет на сон, пульс и энергию. Это хороший знак."
              : "Пока мало данных часов по фазам. Носите часы и отмечайте самочувствие: через цикл-два здесь появятся ваши личные закономерности."}
        </p>
      )}
      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          {/* Phones: small type and a short header, so the table fits without scrolling (it scrolls only with the extra column). */}
          <table className={clsx("w-full text-xs tabular sm:text-sm", withWork && "min-w-[380px]")}>
            <thead>
              <tr className="text-left text-xs text-ink-3">
                <th className="pb-1.5 font-medium">Фаза</th>
                <th className="pb-1.5 font-medium">
                  Пульс<span className="hidden sm:inline"> покоя</span>
                </th>
                <th className="pb-1.5 font-medium">HRV</th>
                <th className="pb-1.5 font-medium">Сон</th>
                <th className="pb-1.5 font-medium">Энергия</th>
                {withWork && <th className="pb-1.5 pl-2 font-medium">Продуктивность</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((ph) => {
                const n = profile!.phases[ph]!;
                return (
                  <tr key={ph}>
                    <td className="py-1.5 pr-2">{PHASE_SHORT[ph]}</td>
                    <td className="py-1.5 pr-2">{signed(n.rhr, 1)}</td>
                    <td className="py-1.5 pr-2">{signed(n.hrv_pct, 0, "%")}</td>
                    <td className="py-1.5 pr-2">{signed(n.sleep_min, 0, " мин")}</td>
                    <td className="py-1.5">{signed(n.energy, 1)}</td>
                    {withWork && <td className="py-1.5 pl-2">{signed(n.productivity ?? null, 1)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1.5 text-xs text-ink-3">Разница с вашим средним за полгода. Энергия{withWork ? " и продуктивность" : ""} — по вашим отметкам (шкала 1–5).</p>
        </div>
      )}
      {shift && (Math.abs(shift.rhr) >= 0.5 || Math.abs(shift.hrvPct) >= 2) && (
        <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
          Готовность сегодня сравнивает пульс покоя с вашей нормой {signed(shift.rhr, 1, " уд/мин")}, а HRV — с нормой {signed(shift.hrvPct, 0, "%")}: так обычно бывает в этой фазе{" "}
          {shift.personal ? "по вашим прошлым циклам" : "по исследованиям (пока нет ваших данных за 2 цикла)"}. Гормональный сдвиг не снизит готовность, а настоящую усталость приложение заметит.
        </p>
      )}
    </Card>
  );
}

/** What the advice is based on, in plain words, with sources. */
function ScienceCard({ hormonal }: { hormonal: boolean }) {
  return (
    <Card title="На чём основаны советы">
      <details className="group">
        <summary className="cursor-pointer list-none text-sm font-semibold text-accent-ink">Что говорит наука →</summary>
        <ul className="mt-3 space-y-2.5 text-sm text-ink-2">
          <li>
            <b className="text-ink">Сила и выносливость</b> в среднем почти не меняются по фазам, а у разных женщин всё по-разному. Поэтому приложение не режет тренировки по календарю, а смотрит на ваше самочувствие и ваши данные.{" "}
            <a className="text-accent-ink" href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7497427/" target="_blank" rel="noreferrer">
              McNulty 2020
            </a>
            ,{" "}
            <a className="text-accent-ink" href="https://pmc.ncbi.nlm.nih.gov/articles/PMC10076834/" target="_blank" rel="noreferrer">
              Colenso-Semple 2023
            </a>
          </li>
          {!hormonal && (
            <li>
              <b className="text-ink">Пульс покоя и HRV</b> меняются по циклу: пульс ниже всего в конце месячных и выше всего перед ними (в среднем на 2–3 удара), HRV наоборот. Готовность учитывает этот сдвиг.
            </li>
          )}
          <li>
            <b className="text-ink">Спазмы:</b> регулярные упражнения заметно уменьшают менструальную боль.{" "}
            <a className="text-accent-ink" href="https://www.cochranelibrary.com/cdsr/doi/10.1002/14651858.CD004142.pub4/full" target="_blank" rel="noreferrer">
              Cochrane
            </a>
          </li>
          <li>
            <b className="text-ink">Железо:</b> у активных женщин его часто не хватает, особенно при обильных месячных. Помогают продукты с железом вместе с витамином C, а чай и кофе лучше пить отдельно. При постоянной усталости стоит сдать анализ на ферритин.
          </li>
          {!hormonal && (
            <li>
              <b className="text-ink">Вторая половина цикла:</b> температура тела выше на 0,3–0,5 °C, жара переносится хуже, аппетит бывает выше. Расход энергии растёт совсем немного (примерно до 100 ккал), поэтому калории не меняются.
            </li>
          )}
          <li>
            <b className="text-ink">Нормы цикла:</b> 24–38 дней, месячные до 8 дней. Сильно короткие или длинные циклы, отсутствие месячных больше 90 дней или очень обильные месячные — повод поговорить с врачом. При большом дефиците калорий цикл сбивается одним из первых.
          </li>
        </ul>
      </details>
    </Card>
  );
}
