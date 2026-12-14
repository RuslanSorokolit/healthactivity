/**
 * Readiness score 0–100, computed from the user's own norms (previous 28 days),
 * so it works the same for any tracker. Each component maps a deviation from the
 * personal baseline to a sub-score; the total is the weighted average of the components
 * that are available today, minus a penalty for a spike in training load.
 */
import { baselineOf, type Baseline } from "./baseline";
import type { LoadSummary } from "./load";
import { clamp, round } from "../utils/num";

export interface ReadinessDay {
  date: string;
  hrv_ms?: number | null;
  hrv_baseline_low?: number | null;
  hrv_baseline_high?: number | null;
  resting_hr?: number | null;
  /** The day isn't over and the tracker's resting heart rate is so far only from the night (Apple). */
  resting_hr_partial?: boolean | null;
  /** HRV from daytime readings only (the watch was off at night): not comparable, left out. */
  hrv_daytime?: boolean | null;
  sleep_score?: number | null;
  sleep_min?: number | null;
  sleep_need_min?: number | null;
  body_battery_wake?: number | null;
}

export type ComponentKey = "hrv" | "rhr" | "sleep" | "body_battery" | "load";

export interface ReadinessComponent {
  key: ComponentKey;
  label: string;
  score: number; // 0..100
  weight: number;
  value: number | null;
  unit: string;
  baseline: number | null;
  deltaPct: number | null;
  note: string;
}

export interface ReadinessResult {
  score: number | null;
  calibrating: boolean;
  components: ReadinessComponent[];
  /** Components that pulled the score down most, worst first. */
  limiting: ComponentKey[];
  /**
   * What the tracker usually gives but hasn't given for this day yet ("sleep": no night,
   * though most recent days had one). The score is then preliminary.
   */
  missing: ComponentKey[];
  baseline: Record<string, Baseline | null>;
}

const WEIGHTS = { hrv: 0.35, rhr: 0.2, sleep: 0.3, body_battery: 0.15 } as const;
const AT_NORM = 72; // sub-score when the metric equals the personal norm
const PER_SD = 16; // points per standard deviation

function fromZ(z: number): number {
  return round(clamp(AT_NORM + PER_SD * z, 5, 100), 0);
}

function pct(value: number, base: number): number {
  return round(((value - base) / base) * 100, 0);
}

/**
 * What is normal today because of the menstrual cycle: resting heart rate a little higher
 * and HRV a little lower in the second half of the cycle, the other way round after the
 * period. Readiness compares the day with that, so a normal hormonal shift is not read as
 * poor recovery. `personal` = from her own data.
 */
export interface CycleShift {
  rhr: number;
  hrvPct: number;
  personal: boolean;
}

export function computeReadiness(
  today: ReadinessDay,
  history: ReadinessDay[],
  load?: LoadSummary | null,
  cycle?: CycleShift | null,
): ReadinessResult {
  const prior = history.filter((d) => d.date < today.date).slice(-28);
  const hrvBase = baselineOf(prior.map((d) => (d.hrv_daytime ? null : d.hrv_ms)), 3);
  const rhrBase = baselineOf(prior.map((d) => (d.resting_hr_partial ? null : d.resting_hr)), 1.5);
  const sleepBase = baselineOf(prior.map((d) => d.sleep_min), 25);
  const bbBase = baselineOf(prior.map((d) => d.body_battery_wake), 6);

  const components: ReadinessComponent[] = [];

  // HRV: higher than usual is good. Falls back to the tracker's own "balanced" range.
  if (today.hrv_ms != null && !today.hrv_daytime) {
    let z: number | null = null;
    let base: number | null = null;
    if (hrvBase) {
      const expected = hrvBase.mean * (1 + (cycle?.hrvPct ?? 0) / 100);
      z = (today.hrv_ms - expected) / hrvBase.sd;
      base = expected;
    } else if (today.hrv_baseline_low != null && today.hrv_baseline_high != null && today.hrv_baseline_high > today.hrv_baseline_low) {
      const mid = (today.hrv_baseline_low + today.hrv_baseline_high) / 2;
      const half = (today.hrv_baseline_high - today.hrv_baseline_low) / 2;
      z = (today.hrv_ms - mid) / Math.max(half, 3);
      base = round(mid, 0);
    }
    if (z != null && base != null) {
      const d = pct(today.hrv_ms, base);
      components.push({
        key: "hrv",
        label: "Вариабельность пульса (HRV)",
        score: fromZ(z),
        weight: WEIGHTS.hrv,
        value: today.hrv_ms,
        unit: "мс",
        baseline: base,
        deltaPct: d,
        note:
          (z <= -1 ? "ниже вашей нормы: нервная система восстанавливается хуже" : z >= 1 ? "выше нормы: хорошее восстановление" : "в пределах нормы") +
          (cycle && hrvBase && Math.abs(cycle.hrvPct) >= 2 ? ` (норма с поправкой на фазу цикла: ${cycle.hrvPct > 0 ? "+" : "−"}${Math.abs(Math.round(cycle.hrvPct))}%)` : ""),
      });
    }
  }

  // Resting heart rate: lower than usual is good.
  if (today.resting_hr != null && rhrBase) {
    const expected = rhrBase.mean + (cycle?.rhr ?? 0);
    const z = (expected - today.resting_hr) / rhrBase.sd;
    const diff = round(today.resting_hr - expected, 0);
    const cycleNote = cycle && Math.abs(cycle.rhr) >= 0.5 ? ` (норма с поправкой на фазу цикла: ${cycle.rhr > 0 ? "+" : "−"}${String(Math.abs(round(cycle.rhr, 1))).replace(".", ",")})` : "";
    // Apple's value for a day that isn't over is only from the night, lower than a whole day's
    // norm: it is shown, but left out of the score until the day is over.
    const partial = Boolean(today.resting_hr_partial);
    components.push({
      key: "rhr",
      label: "Пульс покоя",
      score: fromZ(z),
      weight: partial ? 0 : WEIGHTS.rhr,
      value: today.resting_hr,
      unit: "уд/мин",
      baseline: round(expected, 0),
      deltaPct: pct(today.resting_hr, expected),
      note: partial
        ? "пока только за ночь: часы уточнят его к вечеру, поэтому в оценку он не входит"
        : (diff >= 5 ? `на ${diff} выше нормы: недосып, стресс, алкоголь или начало болезни` : diff >= 3 ? `на ${diff} выше нормы` : diff <= -3 ? "ниже нормы: хороший знак" : "в пределах нормы") + cycleNote,
    });
  }

  // Sleep: tracker score if present, blended with duration against need (or personal norm).
  if (today.sleep_min != null || today.sleep_score != null) {
    const need = today.sleep_need_min ?? (sleepBase ? Math.max(sleepBase.mean, 420) : 450);
    const durScore = today.sleep_min != null ? clamp(100 - (Math.max(0, need - today.sleep_min) / need) * 220, 5, 100) : null;
    const score =
      today.sleep_score != null && durScore != null
        ? 0.65 * today.sleep_score + 0.35 * durScore
        : (today.sleep_score ?? durScore)!;
    const short = today.sleep_min != null ? Math.round(need - today.sleep_min) : 0;
    components.push({
      key: "sleep",
      label: "Сон",
      score: round(clamp(score, 5, 100), 0),
      weight: WEIGHTS.sleep,
      value: today.sleep_min ?? null,
      unit: "мин",
      baseline: Math.round(need),
      deltaPct: today.sleep_min != null ? pct(today.sleep_min, need) : null,
      note: short >= 60 ? `недосып около ${Math.round(short / 6) / 10} ч` : short >= 25 ? "чуть меньше нужного" : "достаточно",
    });
  }

  // Body Battery at wake (Garmin only).
  if (today.body_battery_wake != null) {
    const raw = today.body_battery_wake;
    const personal = bbBase ? fromZ((raw - bbBase.mean) / bbBase.sd) : null;
    const score = personal != null ? 0.5 * raw + 0.5 * personal : raw;
    components.push({
      key: "body_battery",
      label: "Body Battery утром",
      score: round(clamp(score, 5, 100), 0),
      weight: WEIGHTS.body_battery,
      value: raw,
      unit: "",
      baseline: bbBase ? round(bbBase.mean, 0) : null,
      deltaPct: bbBase ? pct(raw, bbBase.mean) : null,
      note: raw < 40 ? "мало энергии на день" : raw >= 75 ? "хороший заряд" : "средний заряд",
    });
  }

  const totalWeight = components.reduce((s, c) => s + c.weight, 0);
  let score: number | null = null;
  if (totalWeight > 0) {
    score = components.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight;

    // Training load spike lowers readiness (acute:chronic ratio).
    if (load?.acwr != null && load.acwr > 1.3) {
      const penalty = load.acwr > 1.5 ? 10 : 5;
      score -= penalty;
      components.push({
        key: "load",
        label: "Нагрузка за неделю",
        score: load.acwr > 1.5 ? 35 : 55,
        weight: 0,
        value: load.acwr,
        unit: "×",
        baseline: 1,
        deltaPct: round((load.acwr - 1) * 100, 0),
        note: `за 7 дней нагрузка в ${String(load.acwr).replace(".", ",")} раза выше обычной: риск перетренированности (−${penalty})`,
      });
    }
    score = round(clamp(score, 1, 100), 0);
  }

  const calibrating = !hrvBase && !rhrBase;
  // No night yet, though the tracker gave one on most of the last 7 days: the score stands on
  // the heart alone and is shown as preliminary (sleep usually arrives later in the morning).
  const missing: ComponentKey[] = [];
  const nightsLately = prior.slice(-7).filter((d) => d.sleep_min != null || d.sleep_score != null).length;
  if (today.sleep_min == null && today.sleep_score == null && nightsLately >= 3) missing.push("sleep");
  const limiting = components
    .filter((c) => c.score < 60 && (c.weight > 0 || c.key === "load"))
    .sort((a, b) => a.score - b.score)
    .map((c) => c.key);

  return {
    score,
    calibrating,
    components,
    limiting,
    missing,
    baseline: { hrv: hrvBase, rhr: rhrBase, sleep: sleepBase, body_battery: bbBase },
  };
}

export function readinessLabel(score: number | null): { text: string; tone: "good" | "ok" | "low" | "none" } {
  if (score == null) return { text: "Нет данных", tone: "none" };
  if (score >= 75) return { text: "Время для нагрузки", tone: "good" };
  if (score >= 55) return { text: "Умеренная нагрузка", tone: "ok" };
  return { text: "День восстановления", tone: "low" };
}
