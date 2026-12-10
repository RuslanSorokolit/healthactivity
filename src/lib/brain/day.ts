/**
 * "Голова сегодня": how fresh the brain is likely to be and how to lay out the day.
 *
 * - State: from last night's sleep against the person's need, sleep debt over three
 *   nights, how regular bedtimes are, HRV, Body Battery at wake and today's reaction test.
 *   Every factor is shown, so the verdict is never a black box.
 * - Day shape: alertness follows the time since waking. After sleep inertia (about an
 *   hour) it climbs to a late-morning peak, dips after lunch, rises again in the late
 *   afternoon and falls before bed. Windows are placed from today's wake time (or the usual
 *   one) and the usual bedtime; with enough rated focus sessions the peak follows the
 *   person's own best hours instead.
 * - Caffeine: half-life is 5–6 hours, and even 6 hours before bed it shortens sleep, so the
 *   cut-off is 8 hours before the usual bedtime.
 * Pure: no I/O.
 */
import { formatMinutes } from "../utils/dates";
import { stdev } from "../utils/num";
import type { BestHours } from "./focus";
import type { ReactionComparison } from "./reaction";

export interface NightLite {
  /** The date the night ended (the morning). */
  date: string;
  bedtime_local: string | null;
  wake_local: string | null;
  total_min: number | null;
  need_min: number | null;
}

export interface BrainDayInput {
  today: string;
  /** Local time now as a decimal hour (14:30 → 14.5). */
  nowHour: number;
  /** Recent nights, any order; today's night (ended this morning) if synced. */
  nights: NightLite[];
  hrv_status: string | null;
  hrv_ms: number | null;
  hrv_baseline_low: number | null;
  body_battery_wake: number | null;
  reaction: (ReactionComparison & { median_ms: number }) | null;
  bestHours: BestHours | null;
}

export type FactorStatus = "good" | "ok" | "low";

export interface BrainFactor {
  key: "sleep" | "debt" | "regularity" | "hrv" | "battery" | "reaction";
  label: string;
  status: FactorStatus;
  text: string;
}

export type BrainLevel = "clear" | "normal" | "tired";

export type PhaseKey = "inertia" | "peak" | "dip" | "second" | "wind_down";

export interface Phase {
  key: PhaseKey;
  /** Decimal hours; may exceed 24 for times after midnight. */
  from: number;
  to: number;
  title: string;
  hint: string;
}

export interface BrainDay {
  level: BrainLevel | null;
  title: string;
  advice: string;
  factors: BrainFactor[];
  wake: string;
  wakeSource: "today" | "usual" | "default";
  bedtime: string;
  bedSource: "usual" | "default";
  phases: Phase[];
  /** The phase the clock is in now (null between phases or outside the day). */
  now: PhaseKey | null;
  caffeineCutoff: string;
  lightBy: string;
  /** Peak placed from the person's own focus ratings. */
  personalPeak: boolean;
}

const DEFAULT_WAKE = 7;
const DEFAULT_BED = 23;
const DEFAULT_NEED_MIN = 450;

/** "07:30" → 7.5; null when not a time. */
export function clockToHour(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h + m / 60;
}

/** 7.5 → "07:30" (rounded to 5 minutes; hours ≥ 24 wrap past midnight). */
export function hourToClock(hour: number): string {
  const total = Math.round((hour * 60) / 5) * 5;
  const wrapped = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/** Bedtime as an hour on a continuous evening scale: 23:30 → 23.5, 00:30 → 24.5. */
function bedHour(hhmm: string | null | undefined): number | null {
  const h = clockToHour(hhmm);
  if (h == null) return null;
  return h < 15 ? h + 24 : h;
}

function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const floorTo = (hour: number, step: number) => Math.floor(hour / step) * step;

export function brainDay(input: BrainDayInput): BrainDay {
  const nights = [...input.nights].sort((a, b) => (a.date < b.date ? 1 : -1));
  const recent = nights.filter((n) => n.date <= input.today).slice(0, 14);
  const lastNight = recent.find((n) => n.date === input.today) ?? null;

  // --- Clock: wake and bedtime.
  const wakes = recent.map((n) => clockToHour(n.wake_local)).filter((v): v is number => v != null && v >= 3 && v <= 14);
  const beds = recent.map((n) => bedHour(n.bedtime_local)).filter((v): v is number => v != null && v >= 19 && v <= 30);
  const todayWake = clockToHour(lastNight?.wake_local);
  const usualWake = wakes.length >= 3 ? medianOf(wakes)! : null;
  const wake = todayWake != null && todayWake >= 3 && todayWake <= 14 ? todayWake : usualWake ?? DEFAULT_WAKE;
  const wakeSource = todayWake != null && todayWake >= 3 && todayWake <= 14 ? "today" : usualWake != null ? "usual" : "default";
  const usualBed = beds.length >= 3 ? medianOf(beds)! : null;
  let bed = usualBed ?? DEFAULT_BED;
  if (bed - wake < 13) bed = wake + 16;

  // --- Phases (from the wake time rounded to a quarter hour, so windows read cleanly).
  const w = Math.round(wake * 4) / 4;
  let peakFrom = w + 2;
  let peakTo = w + 5;
  const personal = input.bestHours && input.bestHours.from >= w + 1 && input.bestHours.to <= bed - 2;
  if (personal) {
    peakFrom = input.bestHours!.from;
    peakTo = input.bestHours!.to;
  }
  const phases: Phase[] = [
    { key: "inertia", from: w, to: w + 1, title: "Разгон", hint: "Дневной свет, вода, движение. Сложные решения подождут." },
    {
      key: "peak",
      from: peakFrom,
      to: peakTo,
      title: "Пик фокуса",
      hint: personal ? "По вашим оценкам фокуса это ваши лучшие часы. Самая сложная задача — сюда." : "Самая сложная задача дня: без почты и мессенджеров.",
    },
    { key: "dip", from: w + 6, to: w + 8, title: "Спад", hint: "Рутина, почта, прогулка. Если устали — 10–20 минут NSDR или короткий сон до 20 минут." },
    { key: "second", from: w + 8.5, to: Math.min(w + 11, bed - 2), title: "Второе дыхание", hint: "Встречи, общение, творческие задачи, тренировка." },
    { key: "wind_down", from: bed - 1.5, to: bed, title: "Отключение", hint: "Без работы и ярких экранов, тёплый свет. Мозг готовится ко сну." },
  ];
  // After midnight the clock continues the evening scale (00:30 → 24.5).
  const nowH = input.nowHour < wake - 2 ? input.nowHour + 24 : input.nowHour;
  const now = phases.find((p) => nowH >= p.from && nowH < p.to)?.key ?? null;

  // --- State.
  const factors: BrainFactor[] = [];
  const need = lastNight?.need_min ?? DEFAULT_NEED_MIN;
  if (lastNight?.total_min != null) {
    const gap = need - lastNight.total_min;
    factors.push({
      key: "sleep",
      label: "Сон",
      status: gap <= 30 ? "good" : gap <= 90 ? "ok" : "low",
      text: `${formatMinutes(lastNight.total_min)} из нужных ${formatMinutes(need)}`,
    });
  }
  const last3 = recent.slice(0, 3).filter((n) => n.total_min != null);
  if (last3.length === 3) {
    const debt = last3.reduce((s, n) => s + Math.max(0, (n.need_min ?? DEFAULT_NEED_MIN) - n.total_min!), 0);
    factors.push({
      key: "debt",
      label: "Недосып за 3 ночи",
      status: debt < 90 ? "good" : debt < 180 ? "ok" : "low",
      text: debt < 15 ? "нет" : formatMinutes(debt),
    });
  }
  const beds7 = recent.slice(0, 7).map((n) => bedHour(n.bedtime_local)).filter((v): v is number => v != null);
  if (beds7.length >= 4) {
    const sd = Math.round((stdev(beds7) ?? 0) * 60);
    factors.push({
      key: "regularity",
      label: "Режим",
      status: sd <= 30 ? "good" : sd <= 60 ? "ok" : "low",
      text: sd <= 30 ? "отбой в одно время" : `отбой гуляет на ±${sd} мин`,
    });
  }
  const hs = (input.hrv_status ?? "").toUpperCase();
  if (hs === "BALANCED" || hs === "UNBALANCED" || hs === "LOW" || hs === "POOR") {
    factors.push({
      key: "hrv",
      label: "HRV",
      status: hs === "BALANCED" ? "good" : hs === "UNBALANCED" ? "ok" : "low",
      text: hs === "BALANCED" ? "в вашей норме" : hs === "UNBALANCED" ? "немного вне нормы" : "ниже нормы",
    });
  } else if (input.hrv_ms != null && input.hrv_baseline_low != null) {
    const low = input.hrv_ms < input.hrv_baseline_low;
    factors.push({ key: "hrv", label: "HRV", status: low ? "low" : "good", text: low ? "ниже нормы" : "в вашей норме" });
  }
  if (input.body_battery_wake != null) {
    const b = input.body_battery_wake;
    factors.push({ key: "battery", label: "Body Battery утром", status: b >= 60 ? "good" : b >= 35 ? "ok" : "low", text: String(b) });
  }
  if (input.reaction) {
    const lv = input.reaction.level;
    factors.push({
      key: "reaction",
      label: "Реакция",
      status: lv === "better" || lv === "usual" ? "good" : lv === "slower" ? "ok" : "low",
      text: `${input.reaction.median_ms} мс, ${Math.abs(input.reaction.delta_pct) < 5 ? "как обычно" : `${input.reaction.delta_pct > 0 ? "+" : "−"}${Math.round(Math.abs(input.reaction.delta_pct))}% к норме`}`,
    });
  }

  let level: BrainLevel | null = null;
  if (factors.length) {
    const lows = factors.filter((f) => f.status === "low").length;
    const oks = factors.filter((f) => f.status === "ok").length;
    const reactionLow = factors.some((f) => f.key === "reaction" && f.status === "low");
    level = reactionLow || lows >= 2 ? "tired" : lows === 1 || oks >= 2 ? "normal" : "clear";
  }
  const TEXT: Record<BrainLevel, [string, string]> = {
    clear: ["Ясная голова", "Хороший день для самой сложной задачи: поставьте её на пик фокуса."],
    normal: ["Обычный день", "Сложное — на пик фокуса, рутину — на послеобеденный спад."],
    tired: [
      "Голова устала",
      "Сегодня лучше рутина и короткие блоки по 25 минут. Важные решения по возможности перенесите; днём поможет NSDR или сон до 20 минут, вечером — ранний отбой.",
    ],
  };
  const [title, advice] = level ? TEXT[level] : ["Пока мало данных", "Наденьте часы на ночь или пройдите тест реакции, и здесь появится оценка."];

  return {
    level,
    title,
    advice,
    factors,
    wake: hourToClock(wake),
    wakeSource,
    bedtime: hourToClock(bed),
    bedSource: usualBed != null ? "usual" : "default",
    phases,
    now,
    caffeineCutoff: hourToClock(floorTo(bed - 8, 0.5)),
    lightBy: hourToClock(wake + 1),
    personalPeak: Boolean(personal),
  };
}
