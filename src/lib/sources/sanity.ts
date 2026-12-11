/**
 * Last check of any source's batch before it is saved (Garmin, Apple, Android).
 *
 * A value that cannot be true is dropped instead of being shown; a value that is clearly
 * off in a known way is corrected (pounds stored as kilograms, a night that lost its main
 * sleep stage). Every change leaves a short code in `warnings`, so the settings card and the
 * sync log say what happened instead of the app silently showing a strange number.
 */
import type { SourceBatch } from "./types";

export interface SanityContext {
  /** The person's latest stored weight before this batch, to spot pounds. */
  lastWeightKg?: number | null;
}

export interface SanityResult {
  batch: SourceBatch;
  warnings: string[];
}

/** Highest believable values for one day. */
const DAY_MAX = {
  steps: 150_000,
  distance_m: 300_000,
  active_kcal: 10_000,
  total_kcal: 15_000,
  intensity_moderate_min: 1_440,
  intensity_vigorous_min: 1_440,
  floors: 1_000,
} as const;

const LB = 0.45359237;

export function sanitizeBatch(batch: SourceBatch, ctx: SanityContext = {}): SanityResult {
  const warnings = new Set<string>();

  const daily = batch.daily.map((d) => {
    const row = { ...d };
    for (const [col, max] of Object.entries(DAY_MAX) as Array<[keyof typeof DAY_MAX, number]>) {
      const v = row[col];
      if (typeof v === "number" && (v < 0 || v > max)) {
        row[col] = null;
        warnings.add(`${col}_implausible`);
      }
    }
    if (typeof row.resting_hr === "number" && (row.resting_hr < 25 || row.resting_hr > 150)) {
      row.resting_hr = null;
      warnings.add("resting_hr_implausible");
    }
    if (typeof row.hrv_ms === "number" && (row.hrv_ms <= 0 || row.hrv_ms > 400)) {
      row.hrv_ms = null;
      warnings.add("hrv_implausible");
    }
    const vo2 = row.extras?.vo2max;
    if (typeof vo2 === "number" && (vo2 < 10 || vo2 > 95)) {
      row.extras = { ...row.extras };
      delete row.extras.vo2max;
      warnings.add("vo2max_implausible");
    }
    return row;
  });

  const sleep = batch.sleep.map((n) => {
    const row = { ...n, extras: { ...(n.extras ?? {}) } };
    const total = row.total_min;
    const s = row.start_at ? Date.parse(row.start_at) : NaN;
    const e = row.end_at ? Date.parse(row.end_at) : NaN;
    const windowMin = Number.isFinite(s) && Number.isFinite(e) && e > s ? Math.round((e - s) / 60_000) : null;
    if (typeof total !== "number" || windowMin == null) return row;
    const awake = row.awake_min ?? 0;
    if (total > windowMin + 30) {
      // More sleep than time between falling asleep and waking up.
      row.total_min = Math.max(0, windowMin - awake);
      row.extras.total_capped_from = total;
      warnings.add("sleep_longer_than_night");
    } else if (windowMin >= 180 && total < 0.5 * (windowMin - awake)) {
      // Most of the night is missing from the stages: one stage was not recognised.
      // The time between falling asleep and waking up is closer to the truth.
      const fixed = Math.max(0, windowMin - awake);
      row.total_min = fixed;
      if (row.light_min != null || row.deep_min != null || row.rem_min != null) {
        row.light_min = Math.max(0, fixed - (row.deep_min ?? 0) - (row.rem_min ?? 0));
      }
      row.extras.estimated = "stages_incomplete";
      row.extras.stages_total_min = total;
      warnings.add("sleep_stages_incomplete");
    }
    return row;
  });

  const last = ctx.lastWeightKg ?? null;
  const body = batch.body.map((b) => {
    const w = b.weight_kg;
    if (typeof w !== "number" || !last || last <= 0) return b;
    // Pounds stored as kilograms: 2.2 times the person's last weight, and right once divided.
    const ratio = w / last;
    if (ratio > 2.0 && ratio < 2.45 && Math.abs((w * LB) / last - 1) < 0.1) {
      warnings.add("weight_in_pounds");
      return { ...b, weight_kg: Math.round(w * LB * 100) / 100 };
    }
    return b;
  });

  return { batch: { ...batch, daily, sleep, body }, warnings: [...warnings] };
}

/** What a sanity code means, in plain Russian for the settings card; null for other codes. */
export function sanityText(code: string): string | null {
  if (code === "sleep_unknown_stage") return "Телефон назвал стадию сна незнакомым словом. Мы посчитали её как обычный сон и уже знаем об этом.";
  if (code === "sleep_stages_incomplete") return "В одной из ночей не хватало части стадий сна, поэтому сон посчитан по времени от засыпания до пробуждения.";
  if (code === "sleep_longer_than_night") return "Сна пришло больше, чем длилась ночь: сон ограничен временем от засыпания до пробуждения.";
  if (code === "weight_in_pounds") return "Вес пришёл в фунтах, мы перевели его в килограммы.";
  if (code.endsWith("_too_fast")) return "Часть данных пришла с невозможной скоростью (например, тысячи шагов за минуту), её не сохранили.";
  if (code.endsWith("_implausible")) return "Одно из значений было невозможным (например, слишком много шагов за день), его не сохранили.";
  return null;
}
