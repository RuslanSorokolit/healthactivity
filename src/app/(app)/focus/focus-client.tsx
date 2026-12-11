"use client";

import clsx from "clsx";
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Play, Square, X, Zap } from "lucide-react";
import { cancelFocus, deleteReactionTest, finishFocus, saveReactionTest, setBrainHabit, startFocus, type SavedTest } from "@/app/actions/focus";
import { FOCUS_PRESETS, MIN_FOCUS_MIN } from "@/lib/brain/focus";
import { BRAIN_HABITS, HABIT_LABELS, type BrainHabit } from "@/lib/brain/habits";
import { MAX_RT_MS, MIN_RT_MS, TEST_SECONDS, nextWait, type Device } from "@/lib/brain/reaction";
import type { PhaseKey } from "@/lib/brain/day";
import { buttonClass } from "@/components/button-class";
import { Card } from "@/components/ui";
import { Spinner } from "@/components/submit-button";

/* ------------------------------------------------------------------------------------------------
 * Focus timer
 * ---------------------------------------------------------------------------------------------- */

interface Running {
  id: string;
  startedAt: string;
  plannedMin: number;
  label: string | null;
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** A soft two-tone chime when the timer ends (the page has to be open). */
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.35);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.35 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.35 + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.35);
      osc.stop(ctx.currentTime + i * 0.35 + 0.65);
    });
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    /* sound is optional */
  }
}

export function FocusTimer({ running, peak, nowPhase }: { running: Running | null; peak: string | null; nowPhase: PhaseKey | null }) {
  const [preset, setPreset] = useState<number>(50);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const start = () =>
    startTransition(async () => {
      setError(null);
      setNotice(null);
      const res = await startFocus(preset, label);
      if (res.error) setError(res.error);
      else setLabel("");
    });

  if (running) return <RunningTimer key={running.id} running={running} onDone={(text) => setNotice(text)} />;

  return (
    <div>
      {notice && <p className="mb-3 rounded-xl bg-good/10 px-3 py-2 text-sm text-good-ink">{notice}</p>}
      <p className="text-sm text-ink-2">
        Одна задача, телефон экраном вниз, уведомления выключены.
        {peak && (nowPhase === "peak" ? " Сейчас ваш пик фокуса — лучшее время для сложного." : ` Лучшее окно сегодня: ${peak}.`)}
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Длительность">
        {FOCUS_PRESETS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={preset === m}
            onClick={() => setPreset(m)}
            className={clsx(
              "min-h-12 rounded-xl border text-[15px]",
              preset === m ? "border-accent bg-accent-wash font-semibold text-accent-ink" : "border-line",
            )}
          >
            {m} мин
          </button>
        ))}
      </div>
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        maxLength={80}
        placeholder="Над чем работаете? (необязательно)"
        className="field mt-2 text-sm"
      />
      <button type="button" onClick={start} disabled={pending} className={clsx(buttonClass("primary"), "mt-2 w-full")}>
        {pending ? <Spinner /> : <Play aria-hidden className="size-4" />}
        Начать фокус
      </button>
      {error && <p className="mt-2 text-sm text-critical-ink">{error}</p>}
    </div>
  );
}

function RunningTimer({ running, onDone }: { running: Running; onDone: (text: string) => void }) {
  const startedMs = Date.parse(running.startedAt);
  const totalS = running.plannedMin * 60;
  const [now, setNow] = useState(() => Date.now());
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [interruptions, setInterruptions] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const chimed = useRef(false);

  const leftS = Math.max(0, totalS - (now - startedMs) / 1000);
  const timeUp = leftS <= 0;
  const asking = endedAt != null || timeUp;

  useEffect(() => {
    if (asking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [asking]);

  useEffect(() => {
    if (timeUp && !chimed.current && Date.now() - (startedMs + totalS * 1000) < 60_000) {
      chimed.current = true;
      chime();
    }
  }, [timeUp, startedMs, totalS]);

  useEffect(() => {
    if (asking) {
      document.title = "Фокус · Health";
      return;
    }
    document.title = `${clock(leftS)} · Фокус`;
  }, [leftS, asking]);
  useEffect(() => () => void (document.title = "Фокус · Health"), []);

  const finish = () =>
    startTransition(async () => {
      setError(null);
      const res = await finishFocus(running.id, { rating, interruptions, endedAtMs: endedAt ?? startedMs + totalS * 1000 });
      if (res.error) return setError(res.error);
      const m = res.minutes ?? 0;
      onDone(m >= MIN_FOCUS_MIN ? `Засчитано ${m} мин глубокой работы. Отлично!` : "Сессия короче 10 минут — не засчитана.");
    });

  const progress = Math.min(1, 1 - leftS / totalS);
  const R = 52;
  const C = 2 * Math.PI * R;

  if (asking) {
    const doneMin = Math.min(running.plannedMin, Math.floor(((endedAt ?? startedMs + totalS * 1000) - startedMs) / 60_000));
    const resume = endedAt != null && !timeUp && (
      <button type="button" onClick={() => setEndedAt(null)} className={clsx(buttonClass("secondary"), "w-full")}>
        <Play aria-hidden className="size-4" />
        Продолжить
      </button>
    );
    if (doneMin < MIN_FOCUS_MIN) {
      return (
        <div>
          <p className="font-medium">Прошло {doneMin} мин</p>
          <p className="mt-1 text-sm text-ink-2">Сессии короче {MIN_FOCUS_MIN} минут не засчитываются как глубокая работа.</p>
          <div className="mt-3 grid gap-2">
            {resume}
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  await cancelFocus(running.id);
                  onDone("Сессия отменена.");
                })
              }
              className={clsx(buttonClass("ghost"), "w-full")}
            >
              Закончить без записи
            </button>
          </div>
        </div>
      );
    }
    return (
      <div>
        <p className="font-medium">{timeUp && endedAt == null ? `Время вышло: ${running.plannedMin} мин фокуса 🎉` : `Остановлено через ${doneMin} мин`}</p>
        {running.label && <p className="text-sm text-ink-2">{running.label}</p>}
        <p className="mt-3 text-sm">Насколько удалось сосредоточиться?</p>
        <div className="mt-1.5 grid grid-cols-5 gap-1.5">
          {[1, 2, 3, 4, 5].map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={rating === v}
              onClick={() => setRating(v)}
              className={clsx("min-h-11 rounded-xl border text-[15px]", rating === v ? "border-accent bg-accent-wash font-semibold text-accent-ink" : "border-line")}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-ink-3">
          <span>всё время отвлекались</span>
          <span>полностью в задаче</span>
        </div>
        <p className="mt-3 text-sm">Сколько раз отвлекались?</p>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          {[
            [0, "Ни разу"],
            [2, "1–2 раза"],
            [4, "3 и больше"],
          ].map(([v, text]) => (
            <button
              key={v}
              type="button"
              aria-pressed={interruptions === v}
              onClick={() => setInterruptions(v as number)}
              className={clsx("min-h-11 rounded-xl border text-sm", interruptions === v ? "border-accent bg-accent-wash font-semibold text-accent-ink" : "border-line")}
            >
              {text}
            </button>
          ))}
        </div>
        <button type="button" onClick={finish} disabled={pending} className={clsx(buttonClass("primary"), "mt-3 w-full")}>
          {pending && <Spinner />}
          Сохранить
        </button>
        {resume && <div className="mt-2">{resume}</div>}
        {error && <p className="mt-2 text-sm text-critical-ink">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <div className="relative size-40">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
          <circle cx="60" cy="60" r={R} fill="none" strokeWidth="8" className="stroke-surface-2" />
          <circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            className="stroke-accent transition-[stroke-dashoffset] duration-1000 ease-linear"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="tabular text-3xl font-semibold" role="timer" aria-live="off">
            {clock(leftS)}
          </span>
          <span className="text-xs text-ink-2">из {running.plannedMin} мин</span>
        </div>
      </div>
      {running.label && <p className="mt-2 text-center font-medium">{running.label}</p>}
      <p className="mt-1 text-center text-xs text-ink-3">Можно закрыть приложение: таймер идёт на сервере.</p>
      <div className="mt-3 grid w-full grid-cols-2 gap-2">
        <button type="button" onClick={() => setEndedAt(Date.now())} className={buttonClass("secondary")}>
          <Square aria-hidden className="size-4" />
          Завершить
        </button>
        <button
          type="button"
          onClick={() => startTransition(() => cancelFocus(running.id))}
          disabled={pending}
          className={buttonClass("ghost")}
        >
          <X aria-hidden className="size-4" />
          Отменить
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Reaction test
 * ---------------------------------------------------------------------------------------------- */

interface TestItem {
  id: string;
  date: string;
  median_ms: number;
  lapses: number;
  device: string;
}

export function ReactionCard({
  tests,
  baselineMs,
  baselineMin,
  todayText,
}: {
  tests: TestItem[];
  baselineMs: number | null;
  baselineMin: number;
  todayText: string | null;
}) {
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SavedTest | null>(null);
  const autoOpened = useRef(false);

  useEffect(() => {
    if (params.get("test") === "1" && !autoOpened.current) {
      autoOpened.current = true;
      setOpen(true);
    }
  }, [params]);

  const history = [...tests].reverse();
  const max = Math.max(...history.map((t) => t.median_ms), baselineMs ?? 0, 1);
  const min = Math.min(...history.map((t) => t.median_ms), baselineMs ?? Infinity);

  return (
    <Card title="Тест реакции" action={<span className="text-xs text-ink-2">+5 очков · 1,5 мин</span>}>
      {result?.summary ? (
        <ResultView result={result} onAgain={() => setResult(null)} />
      ) : (
        <>
          <p className="text-sm text-ink-2">
            Нажимайте на экран, как только загорится круг. Скорость реакции честно показывает усталость мозга: после плохого сна она
            падает раньше, чем вы это замечаете.
          </p>
          {todayText && <p className="mt-2 text-sm font-medium">Сегодня: {todayText}</p>}
          <button type="button" onClick={() => setOpen(true)} className={clsx(buttonClass("primary"), "mt-3 w-full")}>
            <Zap aria-hidden className="size-4" />
            Начать тест
          </button>
        </>
      )}

      {history.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="flex items-baseline justify-between text-sm">
            <span>Последние тесты</span>
            <span className="text-ink-2">{baselineMs ? `ваша норма ${baselineMs} мс` : `норма — после ${baselineMin} тестов`}</span>
          </div>
          <div className="mt-2 flex h-16 items-end gap-1" aria-label="Время реакции по тестам">
            {history.map((t) => {
              const h = max === min ? 60 : 25 + ((t.median_ms - min) / (max - min)) * 75;
              const slow = baselineMs != null && t.median_ms >= baselineMs * 1.1;
              return (
                <div
                  key={t.id}
                  title={`${t.date}: ${t.median_ms} мс`}
                  className={clsx("flex-1 rounded-sm", slow ? "bg-warning" : "bg-accent/60")}
                  style={{ height: `${h}%` }}
                />
              );
            })}
          </div>
          <p className="mt-1 text-[11px] text-ink-3">Выше столбик — медленнее. Сравнивайте тесты на одном устройстве, лучше утром.</p>
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-ink-2">Все результаты</summary>
            <ul className="mt-1 divide-y divide-line">
              {tests.map((t) => (
                <li key={t.id} className="flex items-center justify-between py-1.5">
                  <span className="tabular">
                    {t.date.slice(8, 10)}.{t.date.slice(5, 7)} · {t.median_ms} мс{t.lapses ? ` · медленных: ${t.lapses}` : ""}
                    <span className="ml-1 text-xs text-ink-3">{t.device === "touch" ? "📱" : "🖱️"}</span>
                  </span>
                  <DeleteTest id={t.id} />
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}

      {open && (
        <ReactionTest
          onClose={() => setOpen(false)}
          onSaved={(r) => {
            setOpen(false);
            setResult(r);
          }}
        />
      )}
    </Card>
  );
}

function DeleteTest({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => startTransition(() => deleteReactionTest(id))} className="text-xs text-ink-3 underline">
      удалить
    </button>
  );
}

function ResultView({ result, onAgain }: { result: SavedTest; onAgain: () => void }) {
  const s = result.summary!;
  const c = result.comparison;
  const n = (result.testsBefore ?? 0) + 1;
  const tone = c?.level === "much_slower" ? "text-critical-ink" : c?.level === "slower" ? "text-warning" : c ? "text-good-ink" : "text-ink";
  return (
    <div>
      <p className="text-sm text-ink-2">Ваша реакция</p>
      <p className="tabular text-4xl font-semibold">
        {s.median_ms} <span className="text-lg font-normal text-ink-2">мс</span>
      </p>
      {c ? <p className={clsx("mt-1 font-medium", tone)}>{c.text[0].toUpperCase() + c.text.slice(1)}</p> : (
        <p className="mt-1 text-sm text-ink-2">
          Это тест №{n}. Первые тесты — привыкание; после трёх приложение начнёт сравнивать с вашей личной нормой.
        </p>
      )}
      <p className="mt-2 text-sm text-ink-2">
        Нажатий: {s.trials} · медленных (&gt;500 мс): {s.lapses} · фальстартов: {s.false_starts}
      </p>
      <button type="button" onClick={onAgain} className={clsx(buttonClass("secondary"), "mt-3 w-full")}>
        Готово
      </button>
    </div>
  );
}

type TestPhase = "intro" | "wait" | "stim" | "feedback" | "saving" | "error";

/** Full-screen PVT: a dot lights up after 1–4 s, the person taps as fast as they can. */
function ReactionTest({ onClose, onSaved }: { onClose: () => void; onSaved: (r: SavedTest) => void }) {
  const [phase, setPhase] = useState<TestPhase>("intro");
  const [message, setMessage] = useState<string>("");
  const [remaining, setRemaining] = useState(TEST_SECONDS);
  const counterRef = useRef<HTMLSpanElement>(null);
  const st = useRef({
    phase: "intro" as TestPhase,
    startAt: 0,
    stimAt: 0,
    rts: [] as number[],
    falseStarts: 0,
    timer: 0 as number | ReturnType<typeof setTimeout>,
    raf: 0,
    device: "touch" as Device,
  });

  const setP = (p: TestPhase) => {
    st.current.phase = p;
    setPhase(p);
  };

  const finish = useCallback(async () => {
    const s = st.current;
    setP("saving");
    const res = await saveReactionTest({ rts: s.rts, falseStarts: s.falseStarts, device: s.device, durationS: TEST_SECONDS });
    if (res.error) {
      setMessage(res.error);
      setP("error");
    } else onSaved(res);
  }, [onSaved]);

  // The test loop calls itself through this ref (a callback cannot reference itself).
  const nextRef = useRef<() => void>(() => {});
  const scheduleNext = useCallback(() => {
    const s = st.current;
    if (performance.now() - s.startAt >= TEST_SECONDS * 1000) {
      void finish();
      return;
    }
    setP("wait");
    s.timer = setTimeout(() => {
      s.raf = requestAnimationFrame((ts) => {
        s.stimAt = ts;
        setP("stim");
        const tick = () => {
          const ms = performance.now() - s.stimAt;
          if (counterRef.current) counterRef.current.textContent = String(Math.round(ms));
          if (ms >= MAX_RT_MS) {
            // Missed dot: counted as a very slow response.
            s.rts.push(MAX_RT_MS);
            setMessage("Пропуск");
            setP("feedback");
            s.timer = setTimeout(() => nextRef.current(), 700);
            return;
          }
          s.raf = requestAnimationFrame(tick);
        };
        s.raf = requestAnimationFrame(tick);
      });
    }, nextWait());
  }, [finish]);
  useEffect(() => {
    nextRef.current = scheduleNext;
  }, [scheduleNext]);

  useEffect(() => {
    const s = st.current;
    s.device = window.matchMedia?.("(pointer: coarse)").matches ? "touch" : "mouse";
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(s.timer);
      cancelAnimationFrame(s.raf);
      document.body.style.overflow = prev;
    };
  }, []);

  // Countdown of the test's total time.
  useEffect(() => {
    if (phase === "intro" || phase === "saving" || phase === "error") return;
    const id = setInterval(() => setRemaining(Math.max(0, Math.ceil(TEST_SECONDS - (performance.now() - st.current.startAt) / 1000))), 250);
    return () => clearInterval(id);
  }, [phase]);

  const begin = () => {
    st.current.startAt = performance.now();
    st.current.rts = [];
    st.current.falseStarts = 0;
    scheduleNext();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const s = st.current;
    if ((e.target as HTMLElement).closest("[data-no-tap]")) return;
    e.preventDefault();
    const at = performance.now();
    if (s.phase === "stim") {
      cancelAnimationFrame(s.raf);
      const rt = at - s.stimAt;
      if (rt < MIN_RT_MS) {
        s.falseStarts += 1;
        setMessage("Рано!");
      } else {
        s.rts.push(rt);
        setMessage(`${Math.round(rt)} мс`);
      }
      setP("feedback");
      s.timer = setTimeout(scheduleNext, 600);
    } else if (s.phase === "wait") {
      clearTimeout(s.timer);
      s.falseStarts += 1;
      setMessage("Рано! Ждите круг");
      setP("feedback");
      s.timer = setTimeout(scheduleNext, 900);
    }
  };

  const running = phase === "wait" || phase === "stim" || phase === "feedback";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Тест реакции"
      className="fixed inset-0 z-50 flex select-none flex-col bg-[#0b0b0b] text-white"
      style={{ touchAction: "none", WebkitUserSelect: "none" }}
      onPointerDown={running ? onPointerDown : undefined}
    >
      <div className="flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+12px)]">
        <span className="tabular text-sm text-white/70">{running ? `${clock(remaining)}` : "Тест реакции"}</span>
        <button data-no-tap type="button" onClick={onClose} className="rounded-full bg-white/10 px-3 py-1.5 text-sm">
          {running ? "Прервать" : "Закрыть"}
        </button>
      </div>
      {running && (
        <div className="mx-4 mt-2 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-white/60 transition-[width] duration-200" style={{ width: `${(1 - remaining / TEST_SECONDS) * 100}%` }} />
        </div>
      )}

      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        {phase === "intro" && (
          <div data-no-tap className="max-w-sm">
            <p className="text-xl font-semibold">90 секунд внимания</p>
            <p className="mt-3 text-white/80">
              Держите телефон удобно. Как только в центре загорится оранжевый круг — сразу нажмите в любое место экрана. Не нажимайте
              заранее.
            </p>
            <p className="mt-2 text-sm text-white/60">Лучше проходить утром, в одно и то же время и на этом же устройстве.</p>
            <button type="button" onClick={begin} className="mt-6 min-h-12 w-full rounded-xl bg-white text-[15px] font-semibold text-black">
              Начать
            </button>
          </div>
        )}
        {running && (
          <>
            <div
              className={clsx(
                "flex size-44 items-center justify-center rounded-full transition-none",
                phase === "stim" ? "bg-[#f47230]" : "border-2 border-white/15 bg-white/5",
              )}
            >
              {phase === "stim" && <span ref={counterRef} className="tabular text-3xl font-semibold text-black/80" />}
              {phase === "feedback" && <span className="text-xl font-semibold">{message}</span>}
            </div>
            <p className="mt-6 text-sm text-white/60">{phase === "wait" ? "Ждите…" : " "}</p>
          </>
        )}
        {phase === "saving" && (
          <p className="flex items-center gap-2 text-white/80">
            <Spinner /> Считаю результат…
          </p>
        )}
        {phase === "error" && (
          <div data-no-tap className="max-w-sm">
            <p className="text-white/90">{message}</p>
            <button type="button" onClick={() => setP("intro")} className="mt-4 min-h-12 w-full rounded-xl bg-white text-[15px] font-semibold text-black">
              Ещё раз
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Habits
 * ---------------------------------------------------------------------------------------------- */

export function HabitToggles({ initial, cutoff }: { initial: Partial<Record<BrainHabit, boolean>>; cutoff: string }) {
  const [state, setState] = useOptimistic<Partial<Record<BrainHabit, boolean>>, [BrainHabit, boolean | null]>(initial, (cur, [k, v]) => {
    const next = { ...cur };
    if (v == null) delete next[k];
    else next[k] = v;
    return next;
  });
  const [, startTransition] = useTransition();
  const set = (k: BrainHabit, v: boolean) =>
    startTransition(async () => {
      const value = state[k] === v ? null : v;
      setState([k, value]);
      await setBrainHabit(k, value);
    });
  return (
    <ul className="space-y-3">
      {BRAIN_HABITS.map((k) => {
        const h = HABIT_LABELS[k];
        const v = state[k];
        return (
          <li key={k}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15px]">
                <span aria-hidden className="mr-1.5">
                  {h.emoji}
                </span>
                {h.title(cutoff)}
              </span>
              <div className="flex shrink-0 gap-1" role="group" aria-label={h.title(cutoff)}>
                {[
                  [true, "Да"],
                  [false, "Нет"],
                ].map(([val, text]) => (
                  <button
                    key={String(val)}
                    type="button"
                    aria-pressed={v === val}
                    onClick={() => set(k, val as boolean)}
                    className={clsx(
                      "min-h-9 min-w-12 rounded-lg border px-2 text-sm",
                      v === val ? "border-accent bg-accent-wash font-semibold text-accent-ink" : "border-line text-ink-2",
                    )}
                  >
                    {text as string}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-0.5 text-xs text-ink-3">{h.hint}</p>
          </li>
        );
      })}
    </ul>
  );
}
