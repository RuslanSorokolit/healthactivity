/**
 * Menstrual cycle: periods from logged days, typical lengths, today's phase and the next
 * period. Pure (no I/O), safe on the client and the server. Strictly private data: nothing
 * from here may reach feeds, groups, «Люди» or notifications.
 */
import { addDays, daysBetween } from "../utils/dates";
import { mean, round, stdev } from "../utils/num";

export const FLOWS = ["spotting", "light", "medium", "heavy"] as const;
export type Flow = (typeof FLOWS)[number];

export const FLOW_LABEL: Record<Flow, string> = {
  spotting: "Мажущие",
  light: "Слабые",
  medium: "Средние",
  heavy: "Обильные",
};

export const SYMPTOMS = [
  "cramps",
  "headache",
  "bloating",
  "fatigue",
  "cravings",
  "mood",
  "breast",
  "back",
  "acne",
  "bad_sleep",
  "high_energy",
  "none",
] as const;
export type Symptom = (typeof SYMPTOMS)[number];

export const SYMPTOM_LABEL: Record<Symptom, string> = {
  cramps: "Спазмы",
  headache: "Головная боль",
  bloating: "Вздутие",
  fatigue: "Усталость",
  cravings: "Тяга к сладкому",
  mood: "Перепады настроения",
  breast: "Чувствительность груди",
  back: "Боль в пояснице",
  acne: "Высыпания",
  bad_sleep: "Плохой сон",
  high_energy: "Много энергии",
  none: "Всё хорошо",
};

export function isFlow(v: unknown): v is Flow {
  return typeof v === "string" && (FLOWS as readonly string[]).includes(v);
}
export function isSymptom(v: unknown): v is Symptom {
  return typeof v === "string" && (SYMPTOMS as readonly string[]).includes(v);
}

export interface CycleDay {
  date: string;
  flow: Flow | null;
  symptoms: string[];
  /** The person marked this day as the last day of the period («Закончились»). */
  ended?: boolean;
}

export interface CycleSettings {
  enabled: boolean;
  cycle_len: number | null;
  period_len: number | null;
  hormonal: boolean;
}

export interface Period {
  start: string;
  end: string;
  days: number;
}

export const DEFAULT_CYCLE = 28;
export const DEFAULT_PERIOD = 5;
/** Bleeding days at most this far apart belong to the same period. */
const MERGE_GAP = 2;

/**
 * Periods from logged days. Spotting alone never starts a period (it is common around
 * ovulation or before a period), but spotting days next to a period are part of it.
 */
export function periodsFrom(days: CycleDay[]): Period[] {
  const bleed = days.filter((d) => d.flow).sort((a, b) => (a.date < b.date ? -1 : 1));
  const groups: CycleDay[][] = [];
  for (const d of bleed) {
    const last = groups.at(-1);
    if (last && daysBetween(last.at(-1)!.date, d.date) <= MERGE_GAP) last.push(d);
    else groups.push([d]);
  }
  const out: Period[] = [];
  for (const g of groups) {
    // Leading spotting is not part of the period; trailing spotting is.
    const first = g.find((d) => d.flow !== "spotting");
    if (!first) continue;
    const end = g.at(-1)!.date;
    out.push({ start: first.date, end, days: daysBetween(first.date, end) + 1 });
  }
  return out;
}

export interface CycleStats {
  /** Average cycle length used for predictions (logged cycles, else settings, else 28). */
  cycle_len: number;
  period_len: number;
  /** Cycle lengths between logged period starts (newest last), plausible ones only. */
  lengths: number[];
  /** Standard deviation of the logged lengths (null with fewer than 3). */
  spread: number | null;
  source: "logged" | "settings" | "default";
}

export function cycleStats(periods: Period[], settings: Pick<CycleSettings, "cycle_len" | "period_len">): CycleStats {
  const lengths: number[] = [];
  for (let i = 1; i < periods.length; i++) {
    const len = daysBetween(periods[i - 1].start, periods[i].start);
    if (len >= 18 && len <= 50) lengths.push(len);
  }
  const recent = lengths.slice(-6);
  const periodDays = periods
    .slice(-6)
    .map((p) => p.days)
    .filter((d) => d >= 2 && d <= 10);
  const cycle_len = recent.length >= 1 ? Math.round(mean(recent)!) : (settings.cycle_len ?? DEFAULT_CYCLE);
  const period_len = periodDays.length >= 2 ? Math.round(mean(periodDays)!) : (settings.period_len ?? DEFAULT_PERIOD);
  return {
    cycle_len,
    period_len,
    lengths,
    spread: recent.length >= 3 ? round(stdev(recent)!, 1) : null,
    source: recent.length >= 1 ? "logged" : settings.cycle_len ? "settings" : "default",
  };
}

export type Phase = "menstrual" | "follicular" | "ovulation" | "luteal" | "late_luteal" | "late" | "hormonal";

export interface CycleToday {
  /** Day of the cycle, 1 = first day of the last period. */
  day: number;
  phase: Phase;
  cycle_len: number;
  period_len: number;
  last_start: string;
  /** Predicted start of the next period. */
  next_start: string;
  days_to_next: number;
  /** ± days around the prediction. */
  window: number;
  confidence: "low" | "medium" | "high";
  /** Bleeding logged today or yesterday and the period is still going. */
  in_period: boolean;
  /** Predicted ovulation day (null with hormonal contraception: no natural cycle). */
  ovulation: string | null;
}

/** The phase on a given cycle day for a cycle of `len` days. */
export function phaseOn(day: number, len: number, periodLen: number): Phase {
  if (day <= periodLen) return "menstrual";
  if (day > len) return "late";
  const ov = len - 14;
  if (day >= ov - 2 && day <= ov + 1) return "ovulation";
  if (day < ov - 2) return "follicular";
  if (day > len - 5) return "late_luteal";
  return "luteal";
}

/** Where the person is today. Null without any logged period. */
export function cycleToday(days: CycleDay[], settings: CycleSettings, today: string): CycleToday | null {
  const periods = periodsFrom(days.filter((d) => d.date <= today));
  const last = periods.at(-1);
  if (!last) return null;
  const stats = cycleStats(periods, settings);
  const day = daysBetween(last.start, today) + 1;
  // Only the first day logged ("Начались"): the period is assumed to last its usual length.
  // Several days logged: it goes on while bleeding was logged today or yesterday.
  // «Закончились» on the last day ends it at once.
  // (Bleeding logged after the mark means it was not over after all.)
  const ended = days.some((d) => d.ended && d.date >= last.end && d.date <= today);
  const assumedOngoing = !ended && last.days === 1 && day <= stats.period_len;
  const loggedOngoing = !ended && last.days > 1 && last.end >= addDays(today, -1) && day <= 10;
  const in_period = assumedOngoing || loggedOngoing;
  let phase: Phase = in_period ? "menstrual" : phaseOn(day, stats.cycle_len, 0);
  // Hormonal contraception: no natural ovulation, so no phases besides the bleed.
  if (settings.hormonal && phase !== "menstrual") phase = "hormonal";
  const next_start = addDays(last.start, stats.cycle_len);
  const cycles = stats.lengths.length;
  const confidence: CycleToday["confidence"] =
    cycles >= 3 && (stats.spread ?? 99) <= 3 ? "high" : cycles >= 1 || stats.source === "settings" ? "medium" : "low";
  const window = confidence === "high" ? Math.max(1, Math.round(stats.spread ?? 1)) : confidence === "medium" ? 3 : 4;
  return {
    day,
    phase,
    cycle_len: stats.cycle_len,
    period_len: stats.period_len,
    last_start: last.start,
    next_start,
    days_to_next: daysBetween(today, next_start),
    window,
    confidence,
    in_period,
    ovulation: settings.hormonal ? null : addDays(last.start, stats.cycle_len - 14 - 1),
  };
}

export interface PhaseInfo {
  label: string;
  emoji: string;
  color: string;
  /** One line for the Today card. */
  short: string;
  training: string;
  food: string;
  recovery: string;
}

export const PHASES: Record<Phase, PhaseInfo> = {
  menstrual: {
    label: "Менструация",
    emoji: "🌑",
    color: "#ff6b81",
    short: "Энергии может быть меньше: нагрузка по самочувствию.",
    training: "Если самочувствие хорошее, тренироваться можно как обычно. При спазмах и слабости лучше прогулка, лёгкое кардио, йога или растяжка.",
    food: "Больше продуктов с железом (красное мясо, печень, бобовые, шпинат) вместе с витамином C. Пейте больше воды.",
    recovery: "Тепло на живот и лёгкое движение уменьшают спазмы. Ложитесь пораньше.",
  },
  follicular: {
    label: "Фолликулярная фаза",
    emoji: "🌒",
    color: "#3ddc97",
    short: "Хорошее время для интенсивных тренировок и новых целей.",
    training: "Энергия и восстановление обычно лучше: подходят силовые с прогрессией, интервалы и новые рекорды.",
    food: "Обычный режим питания. Белок в каждом приёме пищи помогает растить силу.",
    recovery: "Восстановление обычно быстрее, можно ставить более плотную неделю.",
  },
  ovulation: {
    label: "Овуляция",
    emoji: "🌕",
    color: "#c084fc",
    short: "Пик энергии. Разминайтесь тщательнее перед нагрузкой.",
    training: "Сил обычно много. Делайте хорошую разминку, особенно перед прыжками и резкими сменами направления.",
    food: "Обычный режим, достаточно белка и воды.",
    recovery: "Сон и восстановление обычно хорошие.",
  },
  luteal: {
    label: "Лютеиновая фаза",
    emoji: "🌖",
    color: "#facc15",
    short: "Пульс чуть выше, HRV чуть ниже обычного: это нормально.",
    training: "Умеренные тренировки и выносливость в зоне 2 идут хорошо. Жара переносится хуже, пейте больше.",
    food: "Аппетит растёт: расход энергии выше примерно на 100–200 ккал. Сытный белок и клетчатка спасают от тяги к сладкому.",
    recovery: "Пульс покоя может быть на 2–4 удара выше, а HRV ниже: это гормоны, а не перетренированность.",
  },
  late_luteal: {
    label: "Перед менструацией",
    emoji: "🌘",
    color: "#fb923c",
    short: "Возможны ПМС, вздутие и плохой сон: снижайте нагрузку по самочувствию.",
    training: "Если тяжело, замените интенсивную тренировку на умеренную, прогулку или йогу.",
    food: "Меньше соли и сахара против вздутия, больше магния (орехи, бобовые, тёмный шоколад) и воды.",
    recovery: "Сон может быть хуже: ложитесь раньше, меньше кофеина после обеда. Вес может временно вырасти на 0,5–2 кг из-за воды.",
  },
  hormonal: {
    label: "Гормональная контрацепция",
    emoji: "💊",
    color: "#9aa3b0",
    short: "Фазы цикла выражены слабо: советы строятся по самочувствию и данным часов.",
    training: "Тренируйтесь по плану и самочувствию.",
    food: "Обычный режим питания.",
    recovery: "Отмечайте симптомы, если они есть: советы их учтут.",
  },
  late: {
    label: "Задержка",
    emoji: "⏳",
    color: "#9aa3b0",
    short: "Месячные ожидались раньше. Цикл бывает разным, отметьте, когда начнутся.",
    training: "Тренируйтесь по самочувствию.",
    food: "Обычный режим питания.",
    recovery: "Стресс, недосып, перелёты и резкие изменения нагрузки часто сдвигают цикл.",
  },
};

/** Compact block for the morning advice (only for people who turned cycle tracking on). */
export function cycleForPrompt(c: CycleToday | null, days: CycleDay[], settings: CycleSettings, today: string) {
  const recent = days.filter((d) => d.date >= addDays(today, -1) && d.date <= today);
  const symptoms = [...new Set(recent.flatMap((d) => d.symptoms))].filter(isSymptom).filter((s) => s !== "none");
  const flowToday = days.find((d) => d.date === today)?.flow ?? null;
  if (!c) {
    return symptoms.length || flowToday
      ? { phase: null, note: "цикл ещё не отмечен", symptoms_today: symptoms.map((s) => SYMPTOM_LABEL[s]), flow_today: flowToday }
      : null;
  }
  return {
    day: c.day,
    phase: c.phase,
    phase_label: PHASES[c.phase].label,
    cycle_len: c.cycle_len,
    days_to_next_period: c.days_to_next,
    confidence: c.confidence,
    in_period: c.in_period,
    flow_today: flowToday,
    symptoms_today: symptoms.map((s) => SYMPTOM_LABEL[s]),
    hormonal_contraception: settings.hormonal,
  };
}

/** Whether today's weight is likely inflated by water (before and early in a period). */
export function waterRetentionLikely(c: CycleToday | null): boolean {
  if (!c) return false;
  return c.phase === "late_luteal" || (c.phase === "menstrual" && c.day <= 3) || c.phase === "late";
}

/** Day-by-day marks for a calendar: logged bleeding, predicted period, ovulation window. */
export function calendarMarks(days: CycleDay[], c: CycleToday | null, from: string, to: string, today: string) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const out: Array<{ date: string; flow: Flow | null; predicted: boolean; fertile: boolean; symptoms: number; today: boolean }> = [];
  const predicted = new Set<string>();
  const fertile = new Set<string>();
  if (c) {
    // The next two cycles ahead.
    for (let k = 0; k < 2; k++) {
      const start = addDays(c.next_start, k * c.cycle_len);
      for (let i = 0; i < c.period_len; i++) if (addDays(start, i) > today) predicted.add(addDays(start, i));
      if (c.ovulation) {
        const ov = addDays(c.ovulation, k * c.cycle_len);
        for (let i = -3; i <= 1; i++) if (addDays(ov, i) > today) fertile.add(addDays(ov, i));
      }
    }
    if (c.ovulation && c.ovulation >= addDays(today, -3)) for (let i = -3; i <= 1; i++) fertile.add(addDays(c.ovulation, i));
  }
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const row = byDate.get(d);
    out.push({
      date: d,
      flow: row?.flow ?? null,
      predicted: !row?.flow && predicted.has(d),
      fertile: !row?.flow && fertile.has(d),
      symptoms: row?.symptoms.filter((s) => s !== "none").length ?? 0,
      today: d === today,
    });
  }
  return out;
}

/** Row to write for «Начались» today (keeps a flow already logged today). */
export function startPeriodRow(days: CycleDay[], today: string): CycleDay {
  const row = days.find((d) => d.date === today);
  return { date: today, flow: row?.flow && row.flow !== "spotting" ? row.flow : "medium", symptoms: row?.symptoms ?? [], ended: false };
}

/**
 * Rows to write for «Закончились»: the last day is today if bleeding was logged today, else
 * yesterday. Days between the start and the last day get the flow of the day before them
 * (so a period logged only by its first day keeps its real length), and the last day is marked.
 * Empty when there is no period to end.
 */
export function endPeriodRows(days: CycleDay[], today: string): CycleDay[] {
  const periods = periodsFrom(days.filter((d) => d.date <= today));
  const last = periods.at(-1);
  if (!last || daysBetween(last.start, today) > 14) return [];
  const byDate = new Map(days.map((d) => [d.date, d]));
  let end = byDate.get(today)?.flow ? today : addDays(today, -1);
  if (end < last.start) end = last.start;
  if (end < last.end) end = last.end;
  const out: CycleDay[] = [];
  let flow: Flow = "light";
  for (let d = last.start; d <= end; d = addDays(d, 1)) {
    const row = byDate.get(d);
    if (row?.flow) flow = row.flow;
    const ended = d === end;
    if (!row?.flow || ended || row?.ended) out.push({ date: d, flow: row?.flow ?? flow, symptoms: row?.symptoms ?? [], ended });
  }
  return out;
}
