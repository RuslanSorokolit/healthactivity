import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { after } from "next/server";
import { Activity, Clock, Footprints, Heart, HeartPulse, Info, Moon, Scale, Wine, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { bodyAgeState, loadBodyAgeData, saveBodyAgeCache } from "@/lib/body-age/server";
import type { FactorKey, Sex } from "@/lib/body-age/model";
import {
  FACTOR_LABEL,
  LEVER_EMOJI,
  MISSING_TEXT,
  yearsWord,
  YEARS,
  deltaText,
  shownAge,
  factorNote,
  factorValue,
  leverText,
  leverTitle,
  missingFactorNote,
  preliminaryText,
  yearsShort,
} from "@/lib/body-age/texts";
import { formatDayRu } from "@/lib/utils/dates";
import { fmt, round } from "@/lib/utils/num";
import { METRIC_COLORS as M } from "@/lib/metric-colors";
import { Card, IconChip, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { LineBandChart, type SeriesPoint } from "@/components/charts";
import { AgeScale, YearsBar, ageTone } from "@/components/body-age";
import { SexButtons } from "../cycle/cycle-client";

export const metadata: Metadata = { title: "Возраст тела" };

export default function AgePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <BodyAge />
    </Suspense>
  );
}

const FACTOR_ICON: Record<FactorKey, { Icon: LucideIcon; color: string }> = {
  fitness: { Icon: HeartPulse, color: "var(--m-train)" },
  rhr: { Icon: Heart, color: "var(--m-heart)" },
  body: { Icon: Scale, color: "var(--m-weight)" },
  steps: { Icon: Footprints, color: "var(--m-steps)" },
  sleep: { Icon: Moon, color: "var(--m-sleep)" },
  rhythm: { Icon: Clock, color: "var(--m-focus)" },
  alcohol: { Icon: Wine, color: "var(--m-stress)" },
};

async function BodyAge() {
  const { supabase, userId, profile, today } = await requireUser();
  const data = await loadBodyAgeData(supabase, userId, profile, today);
  const state = bodyAgeState(data, today);
  const r = state.result;

  // Keep the cached copy (Today card, awards, advice) in step with what the person sees.
  if (r && hasAdminKey()) {
    after(() => saveBodyAgeCache(createAdminClient(), userId, state).catch((err) => console.error("[body-age] cache", err)));
  }

  const header = (
    <PageHeader
      eyebrow="Оценка по данным часов"
      title="Возраст тела"
      subtitle="Какому возрасту соответствует ваше тело: выносливость, пульс, вес, движение и сон"
    />
  );

  if (!r) {
    return (
      <div className="space-y-4 lg:space-y-5">
        {header}
        <Card title="Чего не хватает для расчёта">
          <ul className="space-y-1.5 text-sm">
            {state.missing.map((m) => (
              <li key={m} className="flex gap-2">
                <span aria-hidden className="text-accent-ink">•</span>
                <span>{m === "body" && data.profile.height_cm ? "вес" : MISSING_TEXT[m]}</span>
              </li>
            ))}
          </ul>
          {state.missing.includes("sex") && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-semibold">Укажите пол:</p>
              <SexButtons />
            </div>
          )}
          {(state.missing.includes("birth_year") || state.missing.includes("body")) && (
            <p className="mt-4 text-sm text-ink-2">
              Год рождения и рост — в{" "}
              <Link href="/settings#profile" className="font-medium text-accent-ink underline">
                Настройки → Профиль
              </Link>
              , вес — на странице{" "}
              <Link href="/body" className="font-medium text-accent-ink underline">
                «Вес»
              </Link>
              .
            </p>
          )}
        </Card>
        <MethodCard />
      </div>
    );
  }

  const sex = state.input.sex as Sex;
  const tone = ageTone(r.delta);
  const passport = Math.floor(r.chronological);
  const measured = r.vo2.method === "measured";
  const chart: SeriesPoint[] = state.series.map((p) => ({
    date: p.date,
    value: round(p.bodyAge, 1),
    low: round(p.bodyAge - p.uncertainty, 1),
    high: round(p.bodyAge + p.uncertainty, 1),
  }));
  const factors = [...r.factors].sort((a, b) => {
    const am = r.missingFactors.includes(a.key) ? 1 : 0;
    const bm = r.missingFactors.includes(b.key) ? 1 : 0;
    return am - bm || Math.abs(b.years) - Math.abs(a.years);
  });

  return (
    <div className="space-y-4 lg:space-y-5">
      {header}

      <Split
        aside={
          <>
            <Card title="Что сделает тело моложе" eyebrow={<span>Рычаги</span>}>
              {state.levers.length ? (
                <>
                  <ul className="space-y-3.5">
                    {state.levers.map((l) => (
                      <li key={l.key} className="flex gap-3">
                        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-lg">
                          {LEVER_EMOJI[l.key]}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold leading-snug">{leverTitle(l)}</p>
                            <span className="tabular shrink-0 rounded-full bg-accent-wash px-2 py-0.5 text-sm font-bold text-accent-ink">
                              −{fmt(l.gain, 1)} {yearsWord(l.gain)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-sm leading-relaxed text-ink-2">{leverText(l, measured)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {state.outlook.length > 0 && (
                    <div className="mt-4 rounded-2xl border border-accent/25 bg-accent-wash px-3.5 py-3 text-sm">
                      <p>Если делать всё это спокойным темпом, возраст тела будет примерно:</p>
                      <ul className="tabular mt-1.5 space-y-0.5">
                        {outlookRows(state.outlook).map((o) => (
                          <li key={o.weeks}>
                            {o.weeks === 13 ? "через 3 месяца" : o.weeks === 26 ? "через полгода" : "через год"} —{" "}
                            <b className="text-accent-ink">
                              {fmt(o.shown)} {YEARS(o.shown)}
                            </b>
                          </li>
                        ))}
                      </ul>
                      {outlookRows(state.outlook).length < state.outlook.length && (
                        <p className="mt-1 text-xs text-ink-2">Дальше возраст тела держится на этом уровне, хотя по паспорту годы идут.</p>
                      )}
                      <Link href={`/goals?text=${encodeURIComponent(goalText(state.outlook.at(-1)!))}`} className="mt-2.5 inline-block font-semibold text-accent-ink">
                        Поставить цель по возрасту тела →
                      </Link>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-ink-2">Явных рычагов сейчас нет: держите режим, тренировки и вес — и возраст тела останется молодым.</p>
              )}
            </Card>

            {state.garmin && (
              <Card title="Фитнес-возраст Garmin">
                <p className="text-sm">
                  Garmin на {formatDayRu(state.garmin.date)}: <b className="tabular">{fmt(state.garmin.value, 1)}</b>.
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                  Garmin считает только по выносливости, пульсу, весу и интенсивным минутам. Наш возраст тела добавляет шаги, сон, режим и алкоголь и переводит всё в
                  годы по риску для здоровья, поэтому числа могут отличаться.
                </p>
              </Card>
            )}

            {state.scale && (
              <Card title="«Возраст» по умным весам">
                <p className="text-sm">
                  Весы на {formatDayRu(state.scale.date)}: <b className="tabular">{fmt(state.scale.value)}</b>.
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                  Весы считают свой «возраст» только по составу тела и обмену веществ. Наш возраст тела берёт с весов жир и висцеральный жир, а ещё учитывает выносливость,
                  пульс, шаги, сон, режим и алкоголь и переводит всё в годы по риску для здоровья, поэтому числа могут отличаться.
                </p>
              </Card>
            )}

            {!measured && (
              <Card title="Как сделать точнее">
                <ul className="space-y-2 text-sm text-ink-2">
                  <li>
                    • <b className="text-ink">VO2max с часов.</b> Garmin и Apple Watch измеряют его после 15–20 минут бега или быстрой ходьбы на улице с GPS. Как только
                    он появится, оценка по формуле заменится измерением.
                  </li>
                  {r.body.by === "bmi" && (
                    <li>
                      • <b className="text-ink">Талия.</b> Измерьте на уровне пупка и внесите вместе с весом на странице{" "}
                      <Link href="/body" className="font-medium text-accent-ink underline">
                        «Вес»
                      </Link>
                      .
                    </li>
                  )}
                  <li>
                    • <b className="text-ink">Тренировки записывайте на часах</b> — так видно, как часто и насколько интенсивно вы занимаетесь.
                  </li>
                </ul>
              </Card>
            )}

            <MethodCard />
          </>
        }
      >
        <section className="hero-card relative overflow-hidden rounded-3xl p-5 sm:p-6 lg:p-7">
          <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full opacity-25 blur-3xl" style={{ background: tone.color }} />
          <div className="relative">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">Возраст тела</span>
              {r.preliminary && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-semibold text-ink-2">предварительно</span>}
            </div>
            <div className="mt-2 flex items-end gap-3">
              <span className="tabular text-[72px] font-bold leading-[0.9] tracking-tighter lg:text-[88px]" style={{ color: tone.color }}>
                {fmt(shownAge(r.bodyAge, r.delta))}
              </span>
              <span className="pb-2 text-lg font-semibold text-ink-2">{YEARS(shownAge(r.bodyAge, r.delta))}</span>
            </div>
            <p className="mt-2 text-[17px] font-semibold leading-snug">
              {deltaText(r.delta)}
              <span className="font-normal text-ink-2"> · по паспорту {passport}</span>
            </p>
            <p className="mt-1 text-sm text-ink-2">
              Точность примерно ±{fmt(Math.round(r.uncertainty))} {YEARS(r.uncertainty)}
              {state.change28 != null && Math.abs(state.change28) >= 0.1 && (
                <>
                  {" "}· за 4 недели{" "}
                  <b className={state.change28 < 0 ? "text-good-ink" : "text-warning"}>
                    {state.change28 < 0 ? "моложе" : "старше"} на {fmt(Math.abs(state.change28), 1)} {yearsWord(state.change28)}
                  </b>
                </>
              )}
            </p>
            <AgeScale className="mt-5" passport={r.chronological} body={r.bodyAge} uncertainty={r.uncertainty} achievable={state.achievable} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: tone.color }} /> ваше тело
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="h-3 w-0.5 rounded bg-ink/80" /> паспорт
              </span>
              {state.achievable != null && (
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2.5 rounded-full border-2 border-accent" /> через полгода
                </span>
              )}
            </div>
            {r.preliminary && <p className="mt-4 text-sm leading-relaxed text-ink-2">{preliminaryText(r, state.input.coverageDays)}</p>}
          </div>
        </section>

        <Card title="Из чего складывается" action={<span className="pt-0.5 text-xs text-ink-2">за 28 дней</span>}>
          <ul className="divide-y divide-line">
            {factors.map((f) => {
              const missing = r.missingFactors.includes(f.key);
              const { Icon, color } = FACTOR_ICON[f.key];
              const yearsColor = missing ? "var(--ink-3)" : f.years <= -0.05 ? "var(--good)" : f.years >= 0.05 ? "var(--warning)" : "var(--ink-2)";
              return (
                <li key={f.key} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3">
                    <IconChip color={color}>
                      <Icon />
                    </IconChip>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{FACTOR_LABEL[f.key]}</span>
                        <span className="tabular shrink-0 text-[15px] font-bold" style={{ color: yearsColor }}>
                          {missing ? "—" : yearsShort(f.years)}
                        </span>
                      </div>
                      <div className="tabular text-sm text-ink-2">{missing ? missingFactorNote(f.key) : factorValue(f.key, r)}</div>
                    </div>
                  </div>
                  {!missing && (
                    <>
                      <div className="mt-2.5 pl-10">
                        <YearsBar years={f.years} />
                      </div>
                      <p className="mt-1.5 pl-10 text-xs leading-relaxed text-ink-3">{factorNote(f.key, r, sex)}</p>
                    </>
                  )}
                </li>
              );
            })}
            {state.input.hrv && (
              <li className="py-3.5 last:pb-0">
                <div className="flex items-center gap-3">
                  <IconChip color="var(--m-hrv)">
                    <Activity />
                  </IconChip>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold">HRV</span>
                      <span className="shrink-0 text-xs font-semibold text-ink-3">не входит</span>
                    </div>
                    <div className="tabular text-sm text-ink-2">в среднем {fmt(state.input.hrv.value)} мс</div>
                  </div>
                </div>
                <p className="mt-1.5 pl-10 text-xs leading-relaxed text-ink-3">
                  HRV очень индивидуален и по-разному меряется разными часами, поэтому в возраст не входит. Следите за своим трендом в «Трендах»: рост — признак
                  лучшего восстановления.
                </p>
              </li>
            )}
          </ul>
        </Card>

        <Card title="Как меняется" eyebrow={<span>Тренд</span>}>
          {chart.length >= 2 ? (
            <>
              <LineBandChart
                color={M.readiness}
                data={chart}
                kind="decimal"
                unit="лет"
                minSpan={6}
                bandLabel="точность"
                label="Возраст тела по дням"
                reference={round(r.chronological, 1)}
                referenceLabel={`паспорт ${passport}`}
              />
              <p className="mt-2 text-xs text-ink-2">Каждая точка — оценка по 28 дням до этой даты. Тёмная полоса вокруг линии — точность оценки.</p>
            </>
          ) : (
            <p className="text-sm text-ink-2">
              Тренд появится, когда наберётся неделя данных с часов. Дальше каждая точка — оценка по 28 дням, видно, как тело молодеет от тренировок, сна и шагов.
            </p>
          )}
        </Card>
      </Split>
    </div>
  );
}

/** The outlook as shown: whole years, a repeated number only once. */
function outlookRows(outlook: Array<{ weeks: number; age: number; delta: number }>) {
  const rows: Array<{ weeks: number; shown: number }> = [];
  for (const o of outlook) {
    const shown = shownAge(o.age, o.delta);
    if (!rows.length || rows[rows.length - 1].shown !== shown) rows.push({ weeks: o.weeks, shown });
  }
  return rows;
}

/** Prefilled text for «Цели»: «Возраст тела 33 года». */
function goalText(o: { age: number; delta: number }): string {
  const age = shownAge(o.age, o.delta);
  return `Возраст тела ${age} ${YEARS(age)}`;
}

function MethodCard() {
  return (
    <Card title="Как считаем" eyebrow={<Info aria-hidden className="size-3.5" />}>
      <div className="space-y-2.5 text-sm leading-relaxed text-ink-2">
        <p>
          Это <b className="text-ink">оценка, а не диагноз</b>. Её часто называют «биологическим» или «фитнес-возрастом». Каждый фактор сдвигает риск для здоровья так,
          как его сдвигают годы: по большим исследованиям, где за людьми следили много лет.
        </p>
        <p>
          Главный фактор — <b className="text-ink">выносливость (VO2max)</b>: его сравниваем со средним у здоровых людей вашего пола и возраста (норвежское исследование
          HUNT, 3 800 человек с лабораторным тестом). Если часы его ещё не измерили, оцениваем по формуле NTNU из пульса покоя, веса и тренировок.
        </p>
        <p>Дальше поправки: пульс покоя, вес или талия, шаги, длительность и режим сна, алкоголь по вашему журналу. Всё за последние 28 дней.</p>
        <p>
          Не учитываются давление, анализы крови, курение и наследственность — по ним точнее скажет врач. Эта страница видна только вам.
        </p>
        <details className="group">
          <summary className="cursor-pointer font-medium text-accent-ink">Источники</summary>
          <ul className="mt-2 space-y-1 text-xs">
            <li>Nes et al., Med Sci Sports Exerc 2011 — оценка VO2max без теста (HUNT)</li>
            <li>Loe et al., PLoS One 2013 — нормы VO2max для здоровых людей 20–90 лет</li>
            <li>Kodama et al., JAMA 2009 — выносливость и смертность (−13% на 1 MET)</li>
            <li>Jensen et al., Heart 2013 — пульс покоя сверх выносливости</li>
            <li>Paluch et al., Lancet Public Health 2022 — шаги</li>
            <li>Cappuccio et al., Sleep 2010; Windred et al., Sleep 2024 — длительность и регулярность сна</li>
            <li>Wood et al., Lancet 2018 — алкоголь</li>
          </ul>
        </details>
      </div>
    </Card>
  );
}

