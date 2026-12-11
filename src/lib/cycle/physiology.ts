/**
 * How the cycle shows in the body, and what that means for advice. Pure. Built on:
 * - Resting heart rate is lowest around the end of the period (~day 5) and highest in the
 *   late luteal phase (~day 26); HRV (RMSSD) mirrors it. The swing is about 2–3 bpm and
 *   4–5 ms on average, with big differences between women (Shilaih/Alzueta-type wearable
 *   studies; PMC11666598). So readiness compares a day with what is normal for that phase.
 * - Exercise performance changes little across the cycle and the evidence is low quality
 *   (McNulty 2020; Colenso-Semple 2023): no universal phase-based training, only a
 *   personal one, from her own data and symptoms.
 * - Normal limits (FIGO): cycle 24–38 days, period up to 8 days, shortest-to-longest
 *   cycle difference up to 7–9 days; no period for 90 days is amenorrhoea (IOC REDs 2023).
 * Strictly private data: nothing here may reach feeds, groups, «Люди» or notifications.
 */
import { addDays, daysBetween } from "../utils/dates";
import { mean, round } from "../utils/num";
import { phaseOn, SYMPTOM_LABEL, isSymptom, type CycleDay, type CycleStats, type Period, type Phase } from "./rules";

/** The natural phases that personal numbers are kept for. */
export const BODY_PHASES = ["menstrual", "follicular", "ovulation", "luteal", "late_luteal"] as const;
export type BodyPhase = (typeof BODY_PHASES)[number];

export interface CyclePosition {
  day: number;
  len: number;
  phase: Phase;
  start: string;
}

/** Cycle day and phase on a past or present date, from logged periods. Null when unknown. */
export function cyclePosition(periods: Period[], stats: Pick<CycleStats, "cycle_len">, date: string): CyclePosition | null {
  let idx = -1;
  for (let i = 0; i < periods.length; i++) if (periods[i].start <= date) idx = i;
  if (idx < 0) return null;
  const p = periods[idx];
  const next = periods[idx + 1];
  const len = next ? daysBetween(p.start, next.start) : stats.cycle_len;
  const day = daysBetween(p.start, date) + 1;
  // Far past the expected next period and nothing logged: the position is a guess, skip it.
  if (!next && day > len + 10) return null;
  if (len < 18 || len > 50) return null;
  const phase = day <= p.days ? "menstrual" : phaseOn(day, len, 0);
  return { day, len, phase, start: p.start };
}

const asBody = (p: Phase): BodyPhase | null => (p === "late" ? "late_luteal" : p === "hormonal" ? null : p);

// Typical shift from a woman's own average, by day of a 28-day cycle (wearable studies).
// Scaled down to 70%: many women have a smaller swing, and her own numbers replace these.
const RHR_POINTS: Array<[number, number]> = [[1, 0.6], [5, -1.8], [10, -1.2], [14, -0.6], [18, 0.4], [22, 1.1], [26, 1.6], [28, 1.2]];
const HRV_PCT_POINTS: Array<[number, number]> = [[1, -1], [5, 7], [10, 5], [14, 2], [18, -2], [22, -5], [26, -7], [28, -5]];
const TYPICAL_SCALE = 0.7;

function interp(points: Array<[number, number]>, x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x0, y0] = points[i - 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points.at(-1)![1];
}

/** Day of the cycle mapped onto 28 days: the luteal phase (~14 days) is fixed, the follicular one stretches. */
export function as28(day: number, len: number): number {
  if (day > len) return 28;
  if (day > len - 14) return 28 - (len - day);
  return Math.max(1, (day * 14) / Math.max(1, len - 14));
}

export function typicalShift(day: number, len: number): { rhr: number; hrvPct: number } {
  const x = as28(day, len);
  return { rhr: round(interp(RHR_POINTS, x) * TYPICAL_SCALE, 1), hrvPct: round(interp(HRV_PCT_POINTS, x) * TYPICAL_SCALE, 1) };
}

export interface BodyDay {
  date: string;
  rhr: number | null;
  hrv: number | null;
  sleep_min: number | null;
  readiness: number | null;
  energy: number | null;
  mood: number | null;
  /** Drive and productivity from the check-in, 1–5 (optional: older callers leave them out). */
  drive?: number | null;
  productivity?: number | null;
}

export interface PhaseNumbers {
  /** Days with data in this phase, and how many different cycles they come from. */
  days: number;
  cycles: number;
  rhr: number | null;
  hrv_pct: number | null;
  sleep_min: number | null;
  readiness: number | null;
  energy: number | null;
  mood: number | null;
  drive?: number | null;
  productivity?: number | null;
  /** Symptoms she logged on at least a third of the logged days of this phase. */
  symptoms: string[];
}

/** Each phase against her own average over the window. Phases with too little data are left out. */
export interface PhaseProfile {
  phases: Partial<Record<BodyPhase, PhaseNumbers>>;
  /** Short facts for her, strongest first ("Перед месячными сон короче на 25 мин"). */
  facts: string[];
}

const MIN_DAYS = 5;
const MIN_CYCLES = 2;

export function phaseProfile(periods: Period[], stats: Pick<CycleStats, "cycle_len">, days: BodyDay[], cycleDays: CycleDay[]): PhaseProfile {
  const avg = (f: (d: BodyDay) => number | null) => mean(days.map(f).filter((v): v is number => v != null));
  const base = { rhr: avg((d) => d.rhr), hrv: avg((d) => d.hrv), sleep: avg((d) => d.sleep_min), readiness: avg((d) => d.readiness), energy: avg((d) => d.energy), mood: avg((d) => d.mood), drive: avg((d) => d.drive ?? null), productivity: avg((d) => d.productivity ?? null) };
  const buckets = new Map<BodyPhase, { rows: BodyDay[]; starts: Set<string> }>();
  for (const d of days) {
    const pos = cyclePosition(periods, stats, d.date);
    const ph = pos ? asBody(pos.phase) : null;
    if (!pos || !ph) continue;
    const b = buckets.get(ph) ?? { rows: [], starts: new Set<string>() };
    b.rows.push(d);
    b.starts.add(pos.start);
    buckets.set(ph, b);
  }
  // Symptoms by phase (from all logged days, with or without watch data).
  const symptomDays = new Map<BodyPhase, { days: number; counts: Map<string, number> }>();
  for (const c of cycleDays) {
    const syms = c.symptoms.filter((s) => isSymptom(s) && s !== "none" && s !== "high_energy");
    const logged = c.symptoms.length > 0;
    if (!logged) continue;
    const pos = cyclePosition(periods, stats, c.date);
    const ph = pos ? asBody(pos.phase) : null;
    if (!ph) continue;
    const s = symptomDays.get(ph) ?? { days: 0, counts: new Map<string, number>() };
    s.days += 1;
    for (const x of syms) s.counts.set(x, (s.counts.get(x) ?? 0) + 1);
    symptomDays.set(ph, s);
  }

  const delta = (rows: BodyDay[], f: (d: BodyDay) => number | null, b: number | null, digits = 0) => {
    const v = mean(rows.map(f).filter((x): x is number => x != null));
    return v != null && b != null && rows.filter((r) => f(r) != null).length >= MIN_DAYS ? round(v - b, digits) : null;
  };
  const phases: PhaseProfile["phases"] = {};
  for (const ph of BODY_PHASES) {
    const b = buckets.get(ph);
    if (!b || b.rows.length < MIN_DAYS || b.starts.size < MIN_CYCLES) continue;
    const hrvMean = mean(b.rows.map((r) => r.hrv).filter((x): x is number => x != null));
    const sd = symptomDays.get(ph);
    phases[ph] = {
      days: b.rows.length,
      cycles: b.starts.size,
      rhr: delta(b.rows, (d) => d.rhr, base.rhr, 1),
      hrv_pct: hrvMean != null && base.hrv ? (b.rows.filter((r) => r.hrv != null).length >= MIN_DAYS ? round(((hrvMean - base.hrv) / base.hrv) * 100, 0) : null) : null,
      sleep_min: delta(b.rows, (d) => d.sleep_min, base.sleep),
      readiness: delta(b.rows, (d) => d.readiness, base.readiness),
      energy: delta(b.rows, (d) => d.energy, base.energy, 1),
      mood: delta(b.rows, (d) => d.mood, base.mood, 1),
      drive: delta(b.rows, (d) => d.drive ?? null, base.drive, 1),
      productivity: delta(b.rows, (d) => d.productivity ?? null, base.productivity, 1),
      symptoms: sd && sd.days >= 3 ? [...sd.counts.entries()].filter(([, n]) => n / sd.days >= 0.34 && n >= 2).sort((a, b2) => b2[1] - a[1]).slice(0, 3).map(([k]) => k) : [],
    };
  }
  return { phases, facts: profileFacts(phases) };
}

const PHASE_WHEN: Record<BodyPhase, string> = {
  menstrual: "Во время месячных",
  follicular: "После месячных",
  ovulation: "Около овуляции",
  luteal: "Во второй половине цикла",
  late_luteal: "За несколько дней до месячных",
};

function profileFacts(phases: PhaseProfile["phases"]): string[] {
  const out: Array<{ text: string; weight: number }> = [];
  for (const ph of BODY_PHASES) {
    const p = phases[ph];
    if (!p) continue;
    const when = PHASE_WHEN[ph];
    if (p.sleep_min != null && Math.abs(p.sleep_min) >= 20) out.push({ text: `${when} вы спите ${p.sleep_min > 0 ? "дольше" : "меньше"} обычного на ${Math.abs(p.sleep_min)} мин.`, weight: Math.abs(p.sleep_min) / 20 });
    if (p.rhr != null && Math.abs(p.rhr) >= 1.5) out.push({ text: `${when} пульс покоя ${p.rhr > 0 ? "выше" : "ниже"} обычного на ${String(Math.abs(p.rhr)).replace(".", ",")} уд/мин.`, weight: Math.abs(p.rhr) / 1.5 });
    if (p.hrv_pct != null && Math.abs(p.hrv_pct) >= 6) out.push({ text: `${when} HRV ${p.hrv_pct > 0 ? "выше" : "ниже"} обычного на ${Math.abs(p.hrv_pct)}%.`, weight: Math.abs(p.hrv_pct) / 6 });
    if (p.energy != null && Math.abs(p.energy) >= 0.4) out.push({ text: `${when} энергия по вашим отметкам ${p.energy > 0 ? "выше" : "ниже"} обычного.`, weight: Math.abs(p.energy) / 0.4 });
    if (p.productivity != null && Math.abs(p.productivity) >= 0.4)
      out.push({ text: `${when} продуктивность по вашим отметкам ${p.productivity > 0 ? "выше" : "ниже"} обычного на ${String(Math.abs(p.productivity)).replace(".", ",")} из 5.`, weight: Math.abs(p.productivity) / 0.4 });
    else if (p.drive != null && Math.abs(p.drive) >= 0.4) out.push({ text: `${when} драйв по вашим отметкам ${p.drive > 0 ? "выше" : "ниже"} обычного.`, weight: Math.abs(p.drive) / 0.4 });
    if (p.readiness != null && Math.abs(p.readiness) >= 6) out.push({ text: `${when} готовность в среднем ${p.readiness > 0 ? "выше" : "ниже"} на ${Math.abs(p.readiness)}.`, weight: Math.abs(p.readiness) / 6 });
    if (p.symptoms.length) out.push({ text: `${when} чаще всего отмечаете: ${p.symptoms.map((s) => SYMPTOM_LABEL[s as keyof typeof SYMPTOM_LABEL].toLowerCase()).join(", ")}.`, weight: 1.2 });
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 6).map((x) => x.text);
}

export interface DayShift {
  rhr: number;
  hrvPct: number;
  phase: Phase;
  /** From her own data (else typical numbers). */
  personal: boolean;
}

/** What is normal for her on this date because of the cycle (null: no adjustment). */
export function shiftOn(
  date: string,
  ctx: { periods: Period[]; stats: Pick<CycleStats, "cycle_len">; hormonal: boolean; profile?: PhaseProfile["phases"] | null },
): DayShift | null {
  if (ctx.hormonal) return null;
  const pos = cyclePosition(ctx.periods, ctx.stats, date);
  if (!pos) return null;
  const ph = asBody(pos.phase);
  const own = ph ? ctx.profile?.[ph] : null;
  const typical = typicalShift(pos.day, pos.len);
  const clip = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
  return {
    rhr: own?.rhr != null ? clip(own.rhr, 5) : typical.rhr,
    hrvPct: own?.hrv_pct != null ? clip(own.hrv_pct, 20) : typical.hrvPct,
    phase: pos.phase,
    personal: own?.rhr != null || own?.hrv_pct != null,
  };
}

export interface CycleFlag {
  key: "short" | "long" | "irregular" | "long_period" | "heavy" | "absent" | "very_late";
  /** For her (calm, with what to do). */
  text: string;
  /** For Claude. */
  rule: string;
}

/** Signs worth a word with a doctor, against normal limits (FIGO) and REDs (IOC 2023). */
export function cycleFlags(periods: Period[], stats: CycleStats, days: CycleDay[], today: string, opts: { losingWeight?: boolean; hormonal?: boolean } = {}): CycleFlag[] {
  const out: CycleFlag[] = [];
  if (opts.hormonal) return out;
  const last3 = stats.lengths.slice(-3);
  const recent = stats.lengths.slice(-6);
  const energyNote = opts.losingWeight ? " Если вы худеете, частая причина — слишком большой дефицит калорий: стоит его уменьшить." : "";
  if (last3.length >= 2 && last3.filter((l) => l < 24).length >= 2) {
    out.push({ key: "short", text: "Последние циклы короче 24 дней. Это стоит обсудить с гинекологом при следующем визите.", rule: "циклы короче 24 дней: один раз мягко посоветуй обсудить с гинекологом" });
  }
  if (last3.length >= 2 && last3.filter((l) => l > 38).length >= 2) {
    out.push({
      key: "long",
      text: `Последние циклы длиннее 38 дней. Так бывает из-за стресса, недосыпа или нехватки энергии; стоит обсудить с гинекологом.${energyNote}`,
      rule: "циклы длиннее 38 дней: возможна нехватка энергии (REDs) или гормональная причина; не урезай калории, мягко посоветуй врача",
    });
  }
  if (recent.length >= 3 && Math.max(...recent) - Math.min(...recent) > 9) {
    out.push({ key: "irregular", text: "Длина цикла заметно меняется (разница больше 9 дней). Прогноз будет примерным; если это ново для вас, расскажите врачу.", rule: "нерегулярный цикл: прогноз фаз ненадёжен, опирайся на симптомы и данные часов" });
  }
  if (periods.slice(-3).some((p) => p.days > 8)) {
    out.push({ key: "long_period", text: "Месячные шли дольше 8 дней. Если это повторяется, стоит показаться гинекологу.", rule: "месячные дольше 8 дней: мягко посоветуй гинеколога, следи за железом" });
  }
  const heavyPeriods = periods.slice(-3).filter((p) => days.filter((d) => d.flow === "heavy" && d.date >= p.start && d.date <= p.end).length >= 2).length;
  if (heavyPeriods >= 2) {
    out.push({
      key: "heavy",
      text: "Обильные месячные повторяются: из-за них часто не хватает железа (усталость, одышка, хуже тренировки). Стоит сдать анализ на ферритин и обсудить результат с врачом.",
      rule: "обильные месячные повторяются: риск дефицита железа; в питании железо + витамин C, чай и кофе не вместе с едой; при усталости мягко предложи анализ на ферритин",
    });
  }
  const last = periods.at(-1);
  if (last) {
    const since = daysBetween(last.start, today);
    if (since >= 90 && periods.length >= 2) {
      out.push({
        key: "absent",
        text: `Месячных не было больше 90 дней. Это повод сходить к врачу.${energyNote}`,
        rule: "нет месячных больше 90 дней (аменорея): нехватка энергии или другая причина; никаких дефицитов калорий и тяжёлых блоков, посоветуй врача",
      });
    } else if (since >= stats.cycle_len + 10 && since < 90) {
      out.push({ key: "very_late", text: "Месячные задерживаются больше чем на 10 дней. Если возможна беременность, сделайте тест; иначе стоит обратиться к врачу.", rule: "задержка больше 10 дней: один раз спокойно предложи тест или врача" });
    }
  }
  return out;
}

/** Predicted phase for each of the next `n` days (for planning a week). */
export function upcomingPhases(periods: Period[], stats: Pick<CycleStats, "cycle_len" | "period_len">, today: string, n: number, hormonal: boolean): Array<{ date: string; phase: Phase }> {
  const last = periods.filter((p) => p.start <= today).at(-1);
  if (!last || hormonal) return [];
  const out: Array<{ date: string; phase: Phase }> = [];
  // Already late: the next period may start any day, nothing more can be predicted.
  const lateNow = daysBetween(last.start, today) + 1 > stats.cycle_len;
  for (let i = 0; i < n; i++) {
    const date = addDays(today, i);
    if (lateNow) {
      out.push({ date, phase: "late" });
      continue;
    }
    // Past the predicted start: count from the predicted next period.
    const day = ((daysBetween(last.start, date) % stats.cycle_len) + stats.cycle_len) % stats.cycle_len + 1;
    out.push({ date, phase: phaseOn(day, stats.cycle_len, stats.period_len) });
  }
  return out;
}

/** Consecutive days with the same phase merged into ranges ("12–15 дек: перед месячными"). */
export function phaseRanges(list: Array<{ date: string; phase: Phase }>): Array<{ from: string; to: string; phase: Phase }> {
  const out: Array<{ from: string; to: string; phase: Phase }> = [];
  for (const d of list) {
    const last = out.at(-1);
    if (last && last.phase === d.phase && addDays(last.to, 1) === d.date) last.to = d.date;
    else out.push({ from: d.date, to: d.date, phase: d.phase });
  }
  return out;
}

const NUM_KEYS = ["rhr", "hrv_pct", "sleep_min", "readiness", "energy", "mood", "drive", "productivity"] as const;

/** Her own numbers for one phase, only the ones that differ from her average noticeably. */
export function personalPhase(p: PhaseNumbers | undefined | null) {
  if (!p) return null;
  const lim: Record<(typeof NUM_KEYS)[number], number> = { rhr: 1, hrv_pct: 4, sleep_min: 15, readiness: 4, energy: 0.3, mood: 0.3, drive: 0.3, productivity: 0.3 };
  const out: Record<string, unknown> = {};
  for (const k of NUM_KEYS) {
    const v = p[k];
    if (v != null && Math.abs(v) >= lim[k]) out[k] = v;
  }
  if (p.symptoms.length) out.symptoms = p.symptoms.map((s) => SYMPTOM_LABEL[s as keyof typeof SYMPTOM_LABEL] ?? s);
  if (!Object.keys(out).length) return { note: "в этой фазе показатели почти как обычно" };
  return { ...out, cycles: p.cycles };
}

/**
 * Everything beyond today's phase that the advice needs: what readiness already allows for,
 * her own pattern in this phase, signs for a doctor, and the phases of the coming days.
 */
export function cycleExtras(
  input: { days: CycleDay[]; hormonal: boolean; stats: CycleStats; periods: Period[]; phase: Phase | null },
  today: string,
  opts: { profile?: PhaseProfile["phases"] | null; facts?: string[]; losingWeight?: boolean; ahead?: number; mentionDoctor?: boolean } = {},
) {
  const { periods, stats, hormonal } = input;
  const shift = shiftOn(today, { periods, stats, hormonal, profile: opts.profile });
  const ph = input.phase ? asBody(input.phase) : null;
  const flags = cycleFlags(periods, stats, input.days, today, { losingWeight: opts.losingWeight, hormonal });
  const next = phaseRanges(upcomingPhases(periods, stats, today, opts.ahead ?? 7, hormonal));
  return {
    readiness_adjusted_for_phase: shift
      ? { rhr_bpm: shift.rhr, hrv_pct: shift.hrvPct, from: shift.personal ? "её собственные данные" : "средние данные исследований" }
      : null,
    personal_this_phase: ph ? personalPhase(opts.profile?.[ph]) : null,
    personal_facts: opts.facts?.length ? opts.facts.slice(0, 4) : null,
    red_flags: flags.length ? flags.map((f) => f.rule) : null,
    // A word about a doctor at most once a week (the «Цикл» page shows the signs all the time).
    mention_doctor_today: flags.length && opts.mentionDoctor ? true : undefined,
    coming_days: next.length > 1 ? next.map((r) => ({ from: r.from, to: r.to, phase: r.phase })) : null,
  };
}
