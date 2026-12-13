/**
 * Pure mappers from Garmin Personal API JSON to the unified model.
 * Garmin's field names differ between single-day and range endpoints, so each mapper
 * accepts both shapes and ignores anything it doesn't recognise. The raw JSON is kept
 * separately (raw_records), so a mapping fix can be re-applied to history.
 */
import type { ActivityRow, ActivityType, BodyRow, DailyMetricRow, SleepRow } from "../types";
import { isIsoDate } from "../../utils/dates";

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** First value found at any of the dotted paths. */
export function pick(obj: unknown, ...paths: string[]): unknown {
  for (const path of paths) {
    let cur: unknown = obj;
    for (const key of path.split(".")) {
      if (!isObj(cur)) {
        cur = undefined;
        break;
      }
      cur = cur[key];
    }
    if (cur !== undefined && cur !== null) return cur;
  }
  return undefined;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Garmin marks "no data" with negative numbers (-1, -2) in many gauges. */
function gauge(v: unknown): number | null {
  const n = num(v);
  return n == null || n < 0 ? null : n;
}

function int(v: unknown): number | null {
  const n = num(v);
  return n == null ? null : Math.round(n);
}

function minutesFromSeconds(v: unknown): number | null {
  const n = num(v);
  return n == null ? null : Math.round(n / 60);
}

function minutesFromMillis(v: unknown): number | null {
  const n = num(v);
  return n == null ? null : Math.round(n / 60000);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function dateOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const d = s.slice(0, 10);
  return isIsoDate(d) ? d : null;
}

/** Garmin timestamps: epoch ms, "2026-12-09 23:12:33" (GMT) or ISO strings. */
export function toIsoInstant(v: unknown, assumeUtc = true): string | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v < 1e11 ? v * 1000 : v;
    return new Date(ms).toISOString();
  }
  const s = str(v);
  if (!s) return null;
  let iso = s.includes("T") ? s : s.replace(" ", "T");
  if (assumeUtc && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso)) iso += "Z";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Local wall-clock "HH:MM" from Garmin "local" timestamps (epoch ms of local time, or text). */
export function localClock(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v < 1e11 ? v * 1000 : v;
    return new Date(ms).toISOString().slice(11, 16);
  }
  const s = str(v);
  if (!s) return null;
  const m = /(\d{2}):(\d{2})/.exec(s.includes("T") ? s.split("T")[1] : s.split(" ")[1] ?? s);
  return m ? `${m[1]}:${m[2]}` : null;
}

function compact<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k];
  return o;
}

// ---------------------------------------------------------------------------
// Daily summary (steps, calories, resting HR, stress, Body Battery)
// ---------------------------------------------------------------------------

export function mapDailySummary(row: unknown): DailyMetricRow | null {
  if (!isObj(row)) return null;
  const date = dateOf(pick(row, "calendarDate", "summaryDate", "date"));
  if (!date) return null;

  const out: DailyMetricRow = {
    date,
    source: "garmin",
    steps: int(pick(row, "totalSteps", "movement.steps.value", "steps.value", "steps")),
    step_goal: int(pick(row, "dailyStepGoal", "movement.steps.goal", "steps.goal", "stepGoal")),
    distance_m: num(
      pick(row, "totalDistanceMeters", "movement.steps.distanceInMeters", "movement.distance.value", "distance.value",
        "totalDistance"),
    ),
    active_kcal: int(
      pick(row, "activeKilocalories", "calories.burnedActive", "calories.active.value", "calories.active", "energy.active.value"),
    ),
    total_kcal: int(
      pick(row, "totalKilocalories", "calories.burnedTotal", "calories.total.value", "calories.total", "energy.total.value"),
    ),
    intensity_moderate_min: int(
      pick(row, "moderateIntensityMinutes", "intensityMinutes.moderate.value", "intensityMinutes.moderate",
        "movement.intensityMinutes.moderate"),
    ),
    intensity_vigorous_min: int(
      pick(row, "vigorousIntensityMinutes", "intensityMinutes.vigorous.value", "intensityMinutes.vigorous",
        "movement.intensityMinutes.vigorous"),
    ),
    floors: int(pick(row, "floorsAscended", "movement.floorsAscended.value", "floors.ascended")),
    resting_hr: gauge(pick(row, "restingHeartRate", "heartRate.restingValue", "heartRate.resting")),
    min_hr: gauge(pick(row, "minHeartRate", "heartRate.minValue", "heartRate.min")),
    max_hr: gauge(pick(row, "maxHeartRate", "heartRate.maxValue", "heartRate.max")),
    stress_avg: gauge(pick(row, "averageStressLevel", "stress.avgLevel", "stress.averageLevel", "stress.overallStressLevel")),
    body_battery_high: gauge(pick(row, "bodyBatteryHighestValue", "bodyBattery.maxValue", "bodyBattery.highest")),
    body_battery_low: gauge(pick(row, "bodyBatteryLowestValue", "bodyBattery.minValue", "bodyBattery.lowest")),
    body_battery_charged: gauge(pick(row, "bodyBatteryChargedValue", "bodyBattery.chargedValue", "bodyBattery.charged")),
    body_battery_drained: gauge(pick(row, "bodyBatteryDrainedValue", "bodyBattery.drainedValue", "bodyBattery.drained")),
    spo2_avg: gauge(pick(row, "averageSpo2", "spo2.avgValue", "spo2.average", "pulseOx.avgValue")),
    respiration_avg: gauge(
      pick(row, "avgWakingRespirationValue", "respiration.avgWakingValue", "respiration.avgValue"),
    ),
  };

  const extras = compact({
    body_battery_at_wake: gauge(pick(row, "bodyBatteryAtWakeTime", "bodyBattery.atWakeValue", "bodyBattery.wakeValue")),
    body_battery_latest: gauge(pick(row, "bodyBatteryMostRecentValue", "bodyBattery.mostRecentValue", "bodyBattery.latestValue")),
    // Up to when the watch has uploaded this day (the watch syncs through the Garmin Connect phone app).
    data_until: toIsoInstant(pick(row, "wellnessChronology.endTimestampGmt", "wellnessEndTimeGmt")),
    stress_high_min:
      minutesFromMillis(pick(row, "stress.highStressDurationInMillis")) ??
      minutesFromSeconds(pick(row, "highStressDuration", "stress.highDuration")),
    stress_rest_min:
      minutesFromMillis(pick(row, "stress.restDurationInMillis")) ??
      minutesFromSeconds(pick(row, "restStressDuration", "stress.restDuration")),
    resting_kcal: int(pick(row, "bmrKilocalories", "calories.burnedResting")),
    stress_qualifier: str(pick(row, "stressQualifier", "stress.qualifier")),
  });
  out.extras = extras;

  // Drop rows that carry nothing (Garmin returns empty shells for days without the watch).
  const hasData = Object.entries(out).some(
    ([k, v]) => !["date", "source", "extras", "step_goal"].includes(k) && v !== null && v !== undefined,
  );
  return hasData || Object.keys(extras).length > 0 ? out : null;
}

export function dailySummaryRows(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (isObj(json)) {
    for (const key of ["data", "dailySummaries", "summaries", "items"]) {
      const v = json[key];
      if (Array.isArray(v)) return v;
    }
    if (pick(json, "calendarDate")) return [json];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Sleep
// ---------------------------------------------------------------------------

export function sleepRows(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (isObj(json)) {
    for (const key of ["data", "sleeps", "dailySleepSummaries", "items"]) {
      const v = json[key];
      if (Array.isArray(v)) return v;
    }
    return [json];
  }
  return [];
}

export function mapSleep(night: unknown): SleepRow | null {
  if (!isObj(night)) return null;
  const n = isObj(night.dailySleepDTO) ? (night.dailySleepDTO as Json) : night;
  const date = dateOf(pick(n, "calendarDate", "sleepNeed.calendarDate")) ?? dateOf(pick(night, "calendarDate"));
  if (!date) return null;

  const total = minutesFromSeconds(pick(n, "sleepTimeSeconds", "durationInSeconds", "totalSleepSeconds"));
  if (!total) return null; // no sleep recorded for this date

  return {
    date,
    source: "garmin",
    start_at: toIsoInstant(pick(n, "sleepStartTimestampGMT", "startTimeGMT", "startTimeInSeconds")),
    end_at: toIsoInstant(pick(n, "sleepEndTimestampGMT", "endTimeGMT")),
    bedtime_local: localClock(pick(n, "sleepStartTimestampLocal", "startTimeLocal")),
    wake_local: localClock(pick(n, "sleepEndTimestampLocal", "endTimeLocal")),
    total_min: total,
    deep_min: minutesFromSeconds(pick(n, "deepSleepSeconds", "deepSleepDurationInSeconds")),
    light_min: minutesFromSeconds(pick(n, "lightSleepSeconds", "lightSleepDurationInSeconds")),
    rem_min: minutesFromSeconds(pick(n, "remSleepSeconds", "remSleepInSeconds")),
    awake_min: minutesFromSeconds(pick(n, "awakeSleepSeconds", "awakeDurationInSeconds")),
    score: int(pick(n, "sleepScores.overall.value", "sleepScore.value", "overallSleepScore.value", "sleepScore")),
    need_min: int(pick(n, "sleepNeed.actual", "sleepNeed.baseline")),
    avg_hr: gauge(pick(n, "avgHeartRate", "averageHeartRate")),
    avg_spo2: gauge(pick(n, "averageSpO2Value", "avgSpo2", "averageSpO2")),
    lowest_spo2: gauge(pick(n, "lowestSpO2Value", "lowestSpo2")),
    avg_respiration: gauge(pick(n, "averageRespirationValue", "avgRespirationValue")),
    avg_stress: gauge(pick(n, "avgSleepStress", "averageSleepStress")),
    awake_count: int(pick(n, "awakeCount")),
    extras: compact({
      quality: str(pick(n, "sleepScores.overall.qualifierKey")),
      feedback: str(pick(n, "sleepScoreFeedback")),
      insight: str(pick(n, "sleepScoreInsight")),
      overnight_hrv: gauge(pick(n, "avgOvernightHrv", "hrvData.avg")),
      body_battery_change: num(pick(n, "bodyBatteryChange")),
      resting_hr: gauge(pick(n, "restingHeartRate")),
    }),
  };
}

// ---------------------------------------------------------------------------
// HRV
// ---------------------------------------------------------------------------

export function hrvRows(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (isObj(json)) {
    if (Array.isArray(json.hrvSummaries)) return json.hrvSummaries;
    if (isObj(json.hrvSummary)) return [json.hrvSummary];
    if (pick(json, "calendarDate")) return [json];
  }
  return [];
}

export function mapHrv(summary: unknown): DailyMetricRow | null {
  if (!isObj(summary)) return null;
  const date = dateOf(pick(summary, "calendarDate"));
  const avg = gauge(pick(summary, "lastNightAvg", "lastNightAverage"));
  if (!date || avg == null) return null;
  return {
    date,
    source: "garmin",
    hrv_ms: avg,
    hrv_method: "rmssd",
    hrv_status: str(pick(summary, "status")),
    hrv_weekly_avg: gauge(pick(summary, "weeklyAvg", "weeklyAverage")),
    hrv_baseline_low: gauge(pick(summary, "baseline.balancedLow")),
    hrv_baseline_high: gauge(pick(summary, "baseline.balancedUpper")),
    extras: compact({ hrv_5min_high: gauge(pick(summary, "lastNight5MinHigh")) }),
  };
}

// ---------------------------------------------------------------------------
// Body Battery daily reports
// ---------------------------------------------------------------------------

export function mapBodyBattery(report: unknown): DailyMetricRow | null {
  if (!isObj(report)) return null;
  const date = dateOf(pick(report, "date", "calendarDate"));
  if (!date) return null;
  const charged = gauge(pick(report, "charged", "chargedValue"));
  const drained = gauge(pick(report, "drained", "drainedValue"));

  // bodyBatteryValuesArray: [[timestamp, level], ...] or [[timestamp, status, level, version], ...]
  let high: number | null = null;
  let low: number | null = null;
  // The last point and its time: Garmin works Body Battery out on its servers some minutes after
  // the watch uploads, so this time shows how far the value has caught up.
  let last: { at: number; level: number } | null = null;
  const values = pick(report, "bodyBatteryValuesArray");
  if (Array.isArray(values)) {
    for (const entry of values) {
      if (!Array.isArray(entry)) continue;
      const level = entry.length >= 3 ? num(entry[2]) : num(entry[1]);
      if (level == null || level < 0 || level > 100) continue;
      high = high == null ? level : Math.max(high, level);
      low = low == null ? level : Math.min(low, level);
      const at = num(entry[0]);
      if (at != null && at > 1e11 && (!last || at >= last.at)) last = { at, level };
    }
  }
  if (charged == null && drained == null && high == null) return null;
  return {
    date,
    source: "garmin",
    body_battery_charged: charged,
    body_battery_drained: drained,
    body_battery_high: high,
    body_battery_low: low,
    extras: last ? { body_battery_latest: last.level, body_battery_latest_at: new Date(last.at).toISOString() } : {},
  };
}

// ---------------------------------------------------------------------------
// One day's summary in the older format (usersummary/daily): the few fields the v2 summary lacks
// ---------------------------------------------------------------------------

/**
 * Body Battery at waking (Garmin's own number; the day's high is often later, after a rest) and
 * when the phone last uploaded the watch's data to Garmin.
 */
export function mapDayDetails(json: unknown, date: string): DailyMetricRow | null {
  if (!isObj(json)) return null;
  const extras = compact({
    body_battery_at_wake: gauge(pick(json, "bodyBatteryAtWakeTime")),
    garmin_upload_at: toIsoInstant(pick(json, "lastSyncTimestampGMT")),
  });
  if (!Object.keys(extras).length) return null;
  return { date, source: "garmin", extras };
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

export function normalizeActivityType(typeKey: string | null | undefined): ActivityType {
  const t = (typeKey ?? "").toLowerCase();
  if (!t) return "other";
  if (t.includes("run") || t.includes("treadmill")) return "run";
  if (t.includes("cycl") || t.includes("bik") || t.includes("ride") || t.includes("spin")) return "ride";
  if (t.includes("hik") || t.includes("mountaineer")) return "hike";
  if (t.includes("walk")) return "walk";
  if (t.includes("swim")) return "swim";
  if (t.includes("strength") || t.includes("weight")) return "strength";
  if (t.includes("hiit") || t.includes("crossfit") || t.includes("boxing")) return "hiit";
  if (t.includes("yoga") || t.includes("pilates") || t.includes("stretch") || t.includes("breath") || t.includes("mobility"))
    return "mobility";
  if (t.includes("cardio") || t.includes("elliptical") || t.includes("rowing") || t.includes("stair")) return "cardio";
  return "other";
}

export function activityRows(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (isObj(json)) {
    for (const key of ["activities", "activityList", "data", "items"]) {
      const v = json[key];
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

export function mapActivity(a: unknown): ActivityRow | null {
  if (!isObj(a)) return null;
  const id = pick(a, "activityId", "summaryId");
  if (id === undefined) return null;
  const startLocal = str(pick(a, "startTimeLocal"));
  const startAt = toIsoInstant(pick(a, "startTimeGMT", "startTimeInSeconds"));
  const localDate = dateOf(startLocal) ?? (startAt ? startAt.slice(0, 10) : null);
  if (!localDate) return null;
  const typeKey = str(pick(a, "activityType.typeKey", "activityType"));

  const zones = [1, 2, 3, 4, 5].map((z) => num(a[`hrTimeInZone_${z}`]));
  const hasZones = zones.some((z) => z != null);

  return {
    source: "garmin",
    source_record_id: String(id),
    type: normalizeActivityType(typeKey),
    source_type: typeKey,
    name: str(pick(a, "activityName")),
    start_at: startAt,
    local_date: localDate,
    duration_s: int(pick(a, "duration", "durationInSeconds", "elapsedDuration")),
    moving_s: int(pick(a, "movingDuration")),
    distance_m: num(pick(a, "distance", "distanceInMeters")),
    kcal: int(pick(a, "calories", "activeKilocalories")),
    avg_hr: int(pick(a, "averageHR", "averageHeartRateInBeatsPerMinute")),
    max_hr: int(pick(a, "maxHR", "maxHeartRateInBeatsPerMinute")),
    hr_zones_s: hasZones ? zones.map((z) => Math.round(z ?? 0)) : null,
    training_load: num(pick(a, "activityTrainingLoad")),
    aerobic_te: num(pick(a, "aerobicTrainingEffect")),
    anaerobic_te: num(pick(a, "anaerobicTrainingEffect")),
    elevation_gain_m: num(pick(a, "elevationGain", "totalElevationGainInMeters")),
    extras: compact({
      steps: int(pick(a, "steps")),
      moderate_min: int(pick(a, "moderateIntensityMinutes")),
      vigorous_min: int(pick(a, "vigorousIntensityMinutes")),
      body_battery_delta: num(pick(a, "differenceBodyBattery")),
      avg_speed_mps: num(pick(a, "averageSpeed")),
      avg_power_w: num(pick(a, "avgPower")),
      te_label: str(pick(a, "trainingEffectLabel")),
      sets: int(pick(a, "activeSets", "totalSets")),
      reps: int(pick(a, "totalReps")),
    }),
  };
}

// ---------------------------------------------------------------------------
// Weight (Index scale or manual entries in Garmin Connect)
// ---------------------------------------------------------------------------

export function mapWeights(json: unknown): BodyRow[] {
  const out = new Map<string, BodyRow>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isObj(node)) return;
    const w = num(node.weight);
    if (w != null && w > 0) {
      const kg = w > 1000 ? w / 1000 : w; // Garmin stores grams
      const measuredAt =
        toIsoInstant(pick(node, "timestampGMT", "date", "measurementTimestampGMT")) ??
        (dateOf(pick(node, "calendarDate", "summaryDate")) ? `${dateOf(pick(node, "calendarDate", "summaryDate"))}T00:00:00.000Z` : null);
      const date = dateOf(pick(node, "calendarDate", "summaryDate")) ?? measuredAt?.slice(0, 10) ?? null;
      if (date && measuredAt && kg >= 20 && kg <= 400) {
        const id = String(pick(node, "samplePk", "version") ?? `${date}-${measuredAt}`);
        const fat = num(node.bodyFat);
        const muscle = num(node.muscleMass);
        out.set(id, {
          source: "garmin",
          source_record_id: id,
          measured_at: measuredAt,
          date,
          weight_kg: Math.round(kg * 100) / 100,
          body_fat_pct: fat != null && fat > 0 ? fat : null,
          muscle_mass_kg: muscle != null && muscle > 0 ? Math.round((muscle > 1000 ? muscle / 1000 : muscle) * 100) / 100 : null,
        });
        return;
      }
    }
    for (const v of Object.values(node)) if (typeof v === "object") visit(v);
  };
  visit(json);
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// VO2max and Garmin's «fitness age»
// ---------------------------------------------------------------------------

/**
 * /metrics-service/metrics/maxmet/daily/{a}/{b}: one entry per day with a «generic»
 * (running and walking) and a «cycling» VO2max. The generic value is preferred; cycling fills in.
 * Shapes vary between Garmin endpoints, so any object with a date and a VO2max value is accepted.
 */
export function mapVo2Max(json: unknown): DailyMetricRow[] {
  const items: unknown[] = Array.isArray(json)
    ? json
    : isObj(json)
      ? ((Object.values(json).find(Array.isArray) as unknown[] | undefined) ?? [json])
      : [];
  const byDate = new Map<string, { generic: number | null; cycling: number | null; fitnessAge: number | null }>();
  const take = (date: string | null, sport: "generic" | "cycling", o: unknown) => {
    if (!date || !isObj(o)) return;
    const v = num(pick(o, "vo2MaxPreciseValue", "vo2MaxValue", "vo2Max", "value"));
    const cur = byDate.get(date) ?? { generic: null, cycling: null, fitnessAge: null };
    if (v != null && v >= 10 && v <= 95 && cur[sport] == null) cur[sport] = Math.round(v * 10) / 10;
    const fa = num(pick(o, "fitnessAge"));
    if (fa != null && fa >= 10 && fa <= 110 && cur.fitnessAge == null) cur.fitnessAge = Math.round(fa * 10) / 10;
    byDate.set(date, cur);
  };
  for (const item of items) {
    if (!isObj(item)) continue;
    const date = dateOf(pick(item, "calendarDate", "generic.calendarDate", "cycling.calendarDate", "date"));
    if (isObj(item.generic) || isObj(item.cycling)) {
      take(dateOf(pick(item, "generic.calendarDate")) ?? date, "generic", item.generic);
      take(dateOf(pick(item, "cycling.calendarDate")) ?? date, "cycling", item.cycling);
    } else {
      const sport = String(pick(item, "sport") ?? "").toLowerCase().includes("cycl") ? "cycling" : "generic";
      take(date, sport, item);
    }
  }
  const rows: DailyMetricRow[] = [];
  for (const [date, v] of byDate) {
    const value = v.generic ?? v.cycling;
    if (value == null && v.fitnessAge == null) continue;
    rows.push({
      date,
      source: "garmin",
      extras: compact({
        vo2max: value,
        vo2max_sport: value == null ? null : v.generic != null ? "running" : "cycling",
        vo2max_cycling: v.generic != null ? v.cycling : null,
        garmin_fitness_age: v.fitnessAge,
      }),
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * /fitnessage-service/fitnessage/v2/{date}: Garmin's fitness age, the age it says is achievable
 * and the parts it is built from (vigorous days and minutes, resting pulse, BMI or body fat).
 */
export function mapFitnessAge(json: unknown, date: string): DailyMetricRow | null {
  if (!isObj(json)) return null;
  const fa = num(pick(json, "fitnessAge", "currentFitnessAge", "fitnessAgeValue"));
  if (fa == null || fa < 10 || fa > 110) return null;
  const components: Record<string, unknown> = {};
  const comps = pick(json, "components");
  if (isObj(comps)) {
    for (const [k, v] of Object.entries(comps)) {
      if (isObj(v)) components[k] = compact({ value: num(v.value), target: num(pick(v, "targetValue", "target")), improvement: num(pick(v, "improvementValue")) });
      else if (num(v) != null) components[k] = { value: num(v) };
    }
  }
  return {
    date: dateOf(pick(json, "calendarDate", "date")) ?? date,
    source: "garmin",
    extras: compact({
      garmin_fitness_age: Math.round(fa * 10) / 10,
      garmin_fitness_age_achievable: num(pick(json, "achievableFitnessAge")),
      garmin_fitness_age_components: Object.keys(components).length ? components : null,
    }),
  };
}
