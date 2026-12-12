"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { describeAiError, hasAiKey } from "@/lib/ai/client";
import { GOAL_KINDS, KIND_INFO, currentValue, planPath } from "@/lib/goals/model";
import { cleanDeadline, draftOf, plainText, suggestTarget, type GoalDraft } from "@/lib/goals/draft";
import { previewCard, type GoalCardModel } from "@/lib/goals/card";
import { parseGoalWords } from "@/lib/goals/parse";
import { GOAL_COLS, goalRowOf, loadGoalData, loadGoals, saveLast, viewOf } from "@/lib/goals/server";
import { refreshGame } from "@/lib/game/refresh";

/** At most this many active goals (custom ones included). */
const MAX_GOALS = 8;
const MAX_CUSTOM = 4;

export interface ParseResult {
  cards?: GoalCardModel[];
  question?: string;
  error?: string;
}

const DraftSchema = z.object({
  kind: z.enum(GOAL_KINDS),
  title: z.string().max(200),
  target: z.number().finite().nullable(),
  deadline: z.string().nullable(),
  unit: z.string().max(60).nullable(),
  lowerIsBetter: z.boolean().nullable(),
  wording: z.string().max(600),
  suggested: z.boolean(),
});

function cleanDraft(raw: unknown, today: string): GoalDraft | null {
  const p = DraftSchema.safeParse(raw);
  if (!p.success) return null;
  const d = p.data;
  const info = KIND_INFO[d.kind];
  const target = d.target != null && d.target >= info.min && d.target <= info.max ? d.target : null;
  return {
    kind: d.kind,
    title: plainText(d.title, 80) || "Моя цель",
    target,
    deadline: cleanDeadline(d.deadline, today),
    unit: d.kind === "custom" && d.unit ? plainText(d.unit, 30) : null,
    lowerIsBetter: d.kind === "custom" ? Boolean(d.lowerIsBetter) : null,
    wording: plainText(d.wording, 300),
    suggested: d.suggested,
  };
}

/** Reads a goal written in words (Claude) and returns cards with the app's own forecast. Saves nothing. */
export async function parseGoalText(text: string): Promise<ParseResult> {
  const { supabase, userId, profile, today } = await requireUser();
  const words = plainText(String(text ?? ""), 300);
  if (words.length < 3) return { error: "Напишите цель хотя бы парой слов." };
  if (!hasAiKey()) return { error: "Claude пока не подключён. Выберите показатель вручную ниже." };
  try {
    const [parsed, data] = await Promise.all([
      parseGoalWords({ userId, settings: profile.ai_settings, text: words, today, birthYear: profile.birth_year ?? null }),
      loadGoalData(supabase, userId, profile, today),
    ]);
    const drafts = parsed.goals
      .slice(0, 3)
      .map((g) => draftOf(g, data, words))
      .filter((d): d is GoalDraft => d != null);
    if (!drafts.length) return { question: parsed.question ?? "Что именно хочется изменить? Например: «возраст тела 35», «похудеть до 80 кг», «спать по 7,5 часа»." };
    return { cards: drafts.map((d) => previewCard(d, data)) };
  } catch (err) {
    console.error("[goals] parse", err);
    return { error: `Не получилось разобрать цель: ${describeAiError(err)} Можно выбрать показатель вручную ниже.` };
  }
}

/** The forecast for an edited draft (no Claude). */
export async function previewGoal(raw: unknown): Promise<GoalCardModel | { error: string }> {
  const { supabase, userId, profile, today } = await requireUser();
  const draft = cleanDraft(raw, today);
  if (!draft) return { error: "Проверьте число и дату." };
  const data = await loadGoalData(supabase, userId, profile, today);
  // A measure picked by hand: propose a realistic number to start from.
  if (draft.target == null && draft.kind !== "custom") {
    draft.target = suggestTarget(draft.kind, data);
    draft.suggested = draft.target != null;
  }
  return previewCard(draft, data);
}

/** Saves a goal; `replaceId` (an edited goal) or an active goal of the same measure is replaced. */
export async function saveGoal(raw: unknown, replaceId?: string | null): Promise<{ ok?: string; error?: string }> {
  const { supabase, userId, profile, today } = await requireUser();
  const draft = cleanDraft(raw, today);
  if (!draft) return { error: "Проверьте число и дату." };
  if (draft.kind !== "custom" && draft.target == null) return { error: "Укажите число цели." };

  const goals = await loadGoals(supabase, userId);
  const replaces = (replaceId ? goals.find((g) => g.id === replaceId) : null) ?? (draft.kind === "custom" ? null : goals.find((g) => g.kind === draft.kind));
  // Editing one measure into another: the other measure's goal goes too (one goal per measure).
  const clash = replaces && draft.kind !== "custom" ? goals.find((g) => g.kind === draft.kind && g.id !== replaces.id) : null;
  if (!replaces && goals.length >= MAX_GOALS) return { error: `Можно держать до ${MAX_GOALS} целей. Уберите одну, чтобы добавить новую.` };
  if (draft.kind === "custom" && replaces?.kind !== "custom" && goals.filter((g) => g.kind === "custom").length >= MAX_CUSTOM) return { error: `Своих целей можно держать до ${MAX_CUSTOM}.` };

  const data = await loadGoalData(supabase, userId, profile, today);
  const now = draft.kind === "custom" ? null : currentValue(draft.kind, data);
  const spec = { kind: draft.kind, target: draft.target, deadline: draft.deadline, lowerIsBetter: draft.lowerIsBetter };
  const params = {
    v: 1 as const,
    ...(draft.kind === "custom" ? { unit: draft.unit, lower: draft.lowerIsBetter, log: [] } : {}),
    plan: planPath(spec, data),
  };

  if (clash) await supabase.from("goals").update({ active: false }).eq("id", clash.id).eq("user_id", userId);
  if (replaces) await supabase.from("goals").update({ active: false }).eq("id", replaces.id).eq("user_id", userId);
  const { data: inserted, error } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      kind: draft.kind,
      target_value: draft.target,
      start_value: now != null ? Number(now.toFixed(KIND_INFO[draft.kind].digits + 1)) : null,
      start_date: today,
      target_date: draft.deadline,
      wording: draft.wording || null,
      title: draft.title,
      params,
    })
    .select(GOAL_COLS)
    .single();
  if (error || !inserted) {
    // Put the old goal back if the new one could not be saved.
    if (replaces) await supabase.from("goals").update({ active: true }).eq("id", replaces.id).eq("user_id", userId);
    return { error: error?.message ?? "Не получилось сохранить цель." };
  }
  const row = goalRowOf(inserted as Record<string, unknown>);
  if (row) await saveLast(supabase, [viewOf(row, data)], today);
  // A weight goal also drives the weight page, calories and awards.
  if (draft.kind === "weight") await refreshGame(userId, today).catch(() => undefined);
  refresh();
  return { ok: replaces ? "Цель обновлена." : "Цель поставлена." };
}

export async function archiveGoal(id: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await supabase.from("goals").update({ active: false }).eq("id", id).eq("user_id", userId);
  refresh();
}

/** A custom goal: the person marks today's result. */
export async function logGoalResult(id: string, value: number): Promise<{ error?: string }> {
  const { supabase, userId, today } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isFinite(value) || Math.abs(value) > 1e9) return { error: "Проверьте число." };
  const { data } = await supabase.from("goals").select(GOAL_COLS).eq("id", id).eq("user_id", userId).eq("active", true).maybeSingle();
  const row = data ? goalRowOf(data as Record<string, unknown>) : null;
  if (!row || row.kind !== "custom") return { error: "Цель не найдена." };
  const log = (row.params.log ?? []).filter((e) => e.d !== today);
  log.push({ d: today, v: value });
  const params = { ...row.params, log: log.slice(-120) };
  const { error } = await supabase.from("goals").update({ params }).eq("id", id).eq("user_id", userId);
  if (error) return { error: error.message };
  refresh();
  return {};
}

