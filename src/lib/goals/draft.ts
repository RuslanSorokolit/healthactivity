/**
 * Turns what Claude read from the text into goals the app can check: absolute targets, sane
 * ranges, and a realistic number when the person named none. Pure.
 */
import { addDays, isIsoDate } from "../utils/dates";
import { round } from "../utils/num";
import { fatNorm } from "../body-age/model";
import { KIND_INFO, assessGoal, currentValue, healthyWeight, isGoalKind, type GoalData, type GoalKind } from "./model";

export interface GoalDraft {
  kind: GoalKind;
  title: string;
  target: number | null;
  deadline: string | null;
  /** Custom goals. */
  unit: string | null;
  lowerIsBetter: boolean | null;
  /** The person's own words. */
  wording: string;
  /** The number was proposed by the app (the text had none). */
  suggested: boolean;
}

export interface ParsedGoal {
  kind: string;
  title: string;
  value: number | null;
  value_type: "absolute" | "change" | "percent_change";
  deadline: string | null;
  unit: string | null;
  lower_is_better: boolean;
}

/** Plain text only (names and titles never carry markup). */
export function plainText(s: string, max: number): string {
  return s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** A deadline from a week to five years ahead, else none. */
export function cleanDeadline(d: string | null | undefined, today: string): string | null {
  if (!d || !isIsoDate(d)) return null;
  if (d < addDays(today, 7) || d > addDays(today, 5 * 366)) return null;
  return d;
}

/** A realistic number when the text had none: what the realistic pace gives in about 3 months (a year for body age). */
export function suggestTarget(kind: GoalKind, data: GoalData): number | null {
  const now = currentValue(kind, data);
  const age = data.bodyAge?.chronological ?? 40;
  switch (kind) {
    case "body_age": {
      if (now == null) return null;
      const a = assessGoal({ kind, target: 16, deadline: null }, data);
      return a.bestYear != null && a.bestYear < now ? a.bestYear : null;
    }
    case "weight": {
      if (data.weightGoalKg) return data.weightGoalKg;
      const h = healthyWeight(data.input, age);
      return h != null ? round(h, 0) : null;
    }
    case "body_fat":
      return data.input.sex ? fatNorm(data.input.sex, age)[1] : null;
    case "vo2max":
      return now != null ? round(now * 1.1, 0) : null;
    case "rhr":
      return now != null ? Math.max(50, Math.round(now - 4)) : null;
    case "hrv":
      return now != null ? Math.round(now * 1.1) : null;
    case "steps":
      return now != null && now >= 9500 ? Math.round((now + 2000) / 500) * 500 : 10000;
    case "sleep":
      return 7.5;
    case "training":
      return now != null && now >= 3 ? Math.min(5, Math.round(now) + 1) : 3;
    case "alcohol":
      return now != null && now > 7 ? 7 : 0;
    case "water":
      return now != null && now >= 2.5 ? round(now + 0.5, 1) : 2.5;
    case "custom":
      return null;
  }
}

export function draftOf(p: ParsedGoal, data: GoalData, wording: string): GoalDraft | null {
  if (!isGoalKind(p.kind)) return null;
  const kind = p.kind;
  const info = KIND_INFO[kind];
  const now = currentValue(kind, data);
  let target: number | null = null;
  if (p.value != null && Number.isFinite(p.value)) {
    if (p.value_type === "absolute" || kind === "custom") target = p.value;
    else if (now != null) target = p.value_type === "change" ? now + p.value : now * (1 + p.value / 100);
  }
  if (target != null) {
    target = round(target, kind === "custom" ? 2 : info.digits);
    if (target < info.min || target > info.max) target = null;
  }
  let suggested = false;
  if (target == null && kind !== "custom") {
    target = suggestTarget(kind, data);
    suggested = target != null;
  }
  return {
    kind,
    title: plainText(p.title || "", 80) || "Моя цель",
    target,
    deadline: cleanDeadline(p.deadline, data.today),
    unit: kind === "custom" && p.unit ? plainText(p.unit, 30) : null,
    lowerIsBetter: kind === "custom" ? Boolean(p.lower_is_better) : null,
    wording: plainText(wording, 300),
    suggested,
  };
}
