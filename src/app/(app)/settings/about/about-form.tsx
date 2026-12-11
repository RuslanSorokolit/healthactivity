"use client";

import clsx from "clsx";
import { useActionState, useRef, useState, useSyncExternalStore, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { dismissAbout, saveAbout } from "@/app/actions/about";
import type { FormState } from "@/app/actions/auth";
import { buttonClass } from "@/components/button-class";
import { Spinner, SubmitButton } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { GOAL_LABELS, PLAN_GOALS, type PlanGoal } from "@/lib/plan/types";
import {
  ACTIVITY_LABELS,
  ACTIVITY_LEVELS,
  DEVICES,
  DEVICE_LABELS,
  TRAINING_FREQS,
  TRAINING_LABELS,
  type ActivityLevel,
  type Device,
  type HealthNotes,
  type TrainingFreq,
} from "@/lib/profile/about";
import { HealthFields } from "@/components/health-fields";

export interface AboutDefaults {
  display_name: string;
  sex: "male" | "female" | null;
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  goal: PlanGoal | null;
  target_weight_kg: number | null;
  activity_level: ActivityLevel | null;
  training_freq: TrainingFreq | null;
  device: Device | null;
  timezone: string;
  cycle_len: number | null;
  period_len: number | null;
  contraception: "none" | "hormonal" | null;
  cycle_off: boolean;
  health: HealthNotes;
}

type StepKey = "you" | "goal" | "move" | "health" | "watch" | "cycle";
const STEP_TITLES: Record<StepKey, string> = {
  you: "О вас",
  goal: "Главная цель",
  move: "Движение",
  health: "Здоровье и особенности",
  watch: "Часы",
  cycle: "Женское здоровье",
};

const noSubscribe = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || null;

function Label({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 block text-sm text-ink-2">{children}</span>;
}

/** A radio option as a card with an emoji, a title and a hint. */
function ChoiceCard({
  name,
  value,
  checked,
  onChange,
  emoji,
  title,
  hint,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  emoji?: string;
  title: string;
  hint?: string;
}) {
  return (
    <label className="cursor-pointer">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="peer sr-only" />
      <span className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-surface-2 p-3 transition peer-checked:border-accent peer-checked:bg-accent-wash peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
        {emoji && (
          <span aria-hidden className="text-2xl">
            {emoji}
          </span>
        )}
        <span className="min-w-0">
          <span className="block font-medium">{title}</span>
          {hint && <span className="block text-sm text-ink-2">{hint}</span>}
        </span>
      </span>
    </label>
  );
}

/** A row of pill-shaped radio options. */
function Pills<T extends string>({ name, options, value, onChange }: { name: string; options: Array<{ value: T; label: string }>; value: T | null; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label key={o.value} className="cursor-pointer">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="peer sr-only" />
          <span className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface-2 px-4 text-[15px] transition peer-checked:border-accent peer-checked:bg-accent-wash peer-checked:font-semibold peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
            {o.label}
          </span>
        </label>
      ))}
    </div>
  );
}

export function AboutForm({
  defaults,
  welcome,
  detectTimezone,
  timezones,
  today,
  minPeriodStart,
}: {
  defaults: AboutDefaults;
  welcome: boolean;
  detectTimezone: boolean;
  timezones: string[];
  today: string;
  minPeriodStart: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(saveAbout, {});
  const [sex, setSex] = useState(defaults.sex);
  const [goal, setGoal] = useState(defaults.goal);
  const [activity, setActivity] = useState(defaults.activity_level);
  const [training, setTraining] = useState(defaults.training_freq);
  const [device, setDevice] = useState(defaults.device);
  const [contraception, setContraception] = useState(defaults.contraception);
  const [cycleOff, setCycleOff] = useState(defaults.cycle_off);
  // A new account starts in the app's default zone: suggest the one this phone or laptop is in.
  const browserTz = useSyncExternalStore(noSubscribe, browserTimeZone, () => null);
  const [tzChoice, setTz] = useState<string | null>(null);
  const tz = tzChoice ?? (detectTimezone && browserTz ? browserTz : defaults.timezone);
  const tzList = [...new Set([tz, defaults.timezone, ...(browserTz ? [browserTz] : []), ...timezones])];
  const [step, setStep] = useState(0);
  const [nameError, setNameError] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const steps: StepKey[] = ["you", "goal", "move", "health", "watch", ...(sex === "female" ? (["cycle"] as const) : [])];
  const current = steps[Math.min(step, steps.length - 1)];
  const last = step >= steps.length - 1;
  const weightGoal = goal === "lose_weight" || goal === "gain_muscle";

  const go = (to: number) => {
    if (to > step && current === "you" && !nameRef.current?.value.trim()) {
      setNameError(true);
      nameRef.current?.focus();
      return;
    }
    setNameError(false);
    setStep(Math.max(0, Math.min(to, steps.length - 1)));
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Enter in a field moves on instead of sending the form early.
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === "Enter" && !last && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      go(step + 1);
    }
  };

  // Every step stays in the form (only hidden), so one tap on «Готово» sends all answers.
  const show = (key: StepKey) => clsx("space-y-5", current !== key && "hidden");

  return (
    <form action={action} onKeyDown={onKeyDown} className="space-y-4">
      <div ref={topRef} className="scroll-mt-4" />
      {welcome && <input type="hidden" name="welcome" value="1" />}

      <div className="flex items-center gap-1.5" aria-hidden>
        {steps.map((s, i) => (
          <span key={s} className={clsx("h-1.5 flex-1 rounded-full transition", i <= step ? "bg-accent" : "bg-white/10")} />
        ))}
      </div>

      <section className="card rounded-3xl p-4 sm:p-6">
        <p className="mb-1 text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">
          Шаг {step + 1} из {steps.length}
        </p>
        <h2 className="mb-4 text-[20px] font-bold tracking-tight">{STEP_TITLES[current]}</h2>

        <div className={show("you")}>
          <label className="block">
            <Label>Как к вам обращаться</Label>
            <input ref={nameRef} className="field" name="display_name" defaultValue={defaults.display_name} maxLength={60} autoComplete="given-name" onChange={() => setNameError(false)} />
            {nameError && <span className="mt-1 block text-sm text-critical-ink">Напишите имя: так вас будут видеть друзья в рейтинге.</span>}
          </label>
          <div>
            <Label>Пол</Label>
            <Pills
              name="sex"
              value={sex}
              onChange={setSex}
              options={[
                { value: "female", label: "Женщина" },
                { value: "male", label: "Мужчина" },
              ]}
            />
            <span className="mt-1.5 block text-xs text-ink-3">Нужен для калорий и пульсовых зон. Для женщин приложение учитывает цикл (это видно только вам).</span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <Label>Год рождения</Label>
              <input className="field" name="birth_year" inputMode="numeric" maxLength={4} defaultValue={defaults.birth_year ?? ""} placeholder="1990" />
            </label>
            <label className="block">
              <Label>Рост, см</Label>
              <input className="field" name="height_cm" inputMode="decimal" defaultValue={defaults.height_cm ?? ""} placeholder="170" />
            </label>
            <label className="block">
              <Label>Вес, кг</Label>
              <input className="field" name="weight_kg" inputMode="decimal" defaultValue={defaults.weight_kg ?? ""} placeholder="70" />
            </label>
          </div>
        </div>

        <div className={show("goal")}>
          <p className="text-sm text-ink-2">Что для вас сейчас важнее всего? Под это подстроятся советы, калории и план.</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PLAN_GOALS.map((g) => (
              <ChoiceCard key={g} name="goal" value={g} checked={goal === g} onChange={() => setGoal(g)} emoji={GOAL_LABELS[g].emoji} title={GOAL_LABELS[g].title} hint={GOAL_LABELS[g].hint} />
            ))}
          </div>
          {weightGoal && (
            <label className="block">
              <Label>Целевой вес, кг (можно пропустить)</Label>
              <input className="field max-w-40" name="target_weight_kg" inputMode="decimal" defaultValue={defaults.target_weight_kg ?? ""} placeholder={goal === "lose_weight" ? "например, 65" : "например, 75"} />
              <span className="mt-1.5 block text-xs text-ink-3">
                {goal === "lose_weight" ? "Безопасный темп — около 0,5% веса в неделю, приложение быстрее не поведёт." : "Мышцы растут медленно: 0,25–0,5% веса в месяц."}
              </span>
            </label>
          )}
        </div>

        <div className={show("move")}>
          <div>
            <Label>Обычный день, без тренировок</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ACTIVITY_LEVELS.map((a) => (
                <ChoiceCard key={a} name="activity_level" value={a} checked={activity === a} onChange={() => setActivity(a)} title={ACTIVITY_LABELS[a].title} hint={ACTIVITY_LABELS[a].hint} />
              ))}
            </div>
          </div>
          <div>
            <Label>Тренировки сейчас</Label>
            <Pills name="training_freq" value={training} onChange={setTraining} options={TRAINING_FREQS.map((t) => ({ value: t, label: TRAINING_LABELS[t] }))} />
          </div>
        </div>

        <div className={show("health")}>
          <p className="text-sm text-ink-2">Если есть травмы, болезни, постоянные лекарства или аллергии, напишите коротко: советы, план и подсказки к еде будут их учитывать. Если ничего нет, просто нажмите «Далее».</p>
          <HealthFields health={defaults.health} />
        </div>

        <div className={show("watch")}>
          <div>
            <Label>Какие у вас часы или браслет</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEVICES.map((d) => (
                <ChoiceCard key={d} name="device" value={d} checked={device === d} onChange={() => setDevice(d)} emoji={DEVICE_LABELS[d].emoji} title={DEVICE_LABELS[d].title} hint={DEVICE_LABELS[d].hint} />
              ))}
            </div>
            {device === "other" && (
              <span className="mt-2 block text-sm text-ink-2">
                Подойдут любые часы, которые пишут данные в «Здоровье» на iPhone или в Health Connect на Android. Подключение покажем на следующем экране.
              </span>
            )}
          </div>
          <label className="block">
            <Label>Часовой пояс</Label>
            <select className="field" name="timezone" value={tz} onChange={(e) => setTz(e.target.value)}>
              {tzList.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
            <span className="mt-1.5 block text-xs text-ink-3">По нему приложение понимает, где у вас утро, и вовремя готовит совет.</span>
          </label>
        </div>

        {sex === "female" && (
          <div className={show("cycle")}>
            <p className="text-sm text-ink-2">
              Сон, пульс, силы и аппетит меняются по фазам цикла. С этими ответами советы по тренировкам, питанию и восстановлению будут точнее. Это видно только вам: ни друзьям, ни в
              рейтинге, ни в уведомлениях.
            </p>
            <div className={clsx("space-y-5", cycleOff && "opacity-50")}>
              <label className="block">
                <Label>Первый день последних месячных (если помните)</Label>
                <input className="field max-w-56" type="date" name="last_start" min={minPeriodStart} max={today} disabled={cycleOff} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <Label>Обычная длина цикла, дней</Label>
                  <input className="field" name="cycle_len" inputMode="numeric" maxLength={2} defaultValue={defaults.cycle_len ?? ""} placeholder="например, 28" disabled={cycleOff} />
                </label>
                <label className="block">
                  <Label>Сколько дней идут месячные</Label>
                  <input className="field" name="period_len" inputMode="numeric" maxLength={2} defaultValue={defaults.period_len ?? ""} placeholder="например, 5" disabled={cycleOff} />
                </label>
              </div>
              <div>
                <Label>Контрацепция</Label>
                <Pills
                  name="contraception"
                  value={contraception}
                  onChange={setContraception}
                  options={[
                    { value: "none", label: "Без гормонов" },
                    { value: "hormonal", label: "Гормональная" },
                  ]}
                />
                <span className="mt-1.5 block text-xs text-ink-3">
                  Гормональная — таблетки, кольцо, пластырь, гормональная спираль, имплант или укол. С ней фазы почти не выражены, и советы не будут на них опираться.
                </span>
              </div>
            </div>
            <label className="flex items-start gap-2.5">
              <input type="checkbox" name="cycle_off" checked={cycleOff} onChange={(e) => setCycleOff(e.target.checked)} className="mt-1 size-4 accent-[var(--accent)]" />
              <span className="text-sm">
                Не учитывать цикл
                <span className="block text-xs text-ink-2">Например, при беременности или менопаузе. Включить снова можно в Настройках.</span>
              </span>
            </label>
          </div>
        )}
      </section>

      {state.error && <Notice tone="error">{state.error}</Notice>}

      <div className="flex items-center gap-3">
        {step > 0 && (
          <button type="button" onClick={() => go(step - 1)} className={clsx(buttonClass("secondary"), "px-3")} aria-label="Назад">
            <ChevronLeft aria-hidden className="size-5" />
          </button>
        )}
        {last ? (
          <SubmitButton className="flex-1" pendingText="Сохраняю…">
            Готово
          </SubmitButton>
        ) : (
          <button type="button" onClick={() => go(step + 1)} className={clsx(buttonClass("primary"), "flex-1")}>
            Далее
          </button>
        )}
      </div>
      <p className="pb-2 text-center text-xs text-ink-3">Не хотите отвечать на вопрос — просто нажмите «{last ? "Готово" : "Далее"}».</p>
    </form>
  );
}

/** «Не сейчас» on the «Сегодня» card: stop asking. */
export function DismissAboutButton() {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(() => dismissAbout())} className={clsx(buttonClass("ghost"), "min-h-10 px-3 text-sm")}>
      {pending && <Spinner />}
      Не сейчас
    </button>
  );
}
