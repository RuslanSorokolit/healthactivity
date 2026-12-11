import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type * as z from "zod/v4";
import { createAdminClient } from "../supabase/admin";
import { getAppSettings } from "../app-settings-server";
import { aiDefaultsOf } from "../app-settings";
import { appDailyLimit, costUsd, resolveLimit, resolveModel, type AiAccess, type AiDefaults, type AiModel, type AiSettings, type AiTask } from "./models";

let client: Anthropic | null = null;

export class AiNotConfiguredError extends Error {
  constructor() {
    super("Ключ Claude API не настроен: добавьте ANTHROPIC_API_KEY в переменные окружения Vercel.");
    this.name = "AiNotConfiguredError";
  }
}
export class AiBudgetError extends Error {
  constructor(limit: number, isAdmin = true) {
    super(
      isAdmin
        ? `Дневной лимит на Claude ($${limit}) исчерпан. Его можно поднять в настройках.`
        : `Дневной лимит на Claude ($${limit}) исчерпан. Советы и разбор еды заработают снова в течение суток.`,
    );
    this.name = "AiBudgetError";
  }
}
export class AiOffError extends Error {
  constructor() {
    super("Claude для вашего аккаунта выключен владельцем приложения.");
    this.name = "AiOffError";
  }
}
export class AiAppLimitError extends Error {
  constructor() {
    super("Общий дневной лимит приложения на Claude исчерпан. Советы и разбор еды заработают снова в течение суток.");
    this.name = "AiAppLimitError";
  }
}
export class AiRefusalError extends Error {
  constructor() {
    super("Claude отказался обрабатывать этот запрос.");
    this.name = "AiRefusalError";
  }
}

export function hasAiKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function anthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new AiNotConfiguredError();
  client ??= new Anthropic({ maxRetries: 2, timeout: 240_000 });
  return client;
}

/**
 * Spending in the last 24 hours (this person's and the whole app's) and what applies to the person:
 * their model and limit come from the owner (Settings → Владелец), except for the owner himself.
 */
async function aiStateFor(userId: string): Promise<{ mine: number; app: number; access: AiAccess; defaults: AiDefaults; appLimitUsd: number | null }> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const db = createAdminClient();
  const [usage, profile, appSettings] = await Promise.all([
    db.from("ai_usage").select("user_id, cost_usd").gte("created_at", since).limit(20000),
    db.from("profiles").select("*").eq("id", userId).maybeSingle(),
    getAppSettings(db),
  ]);
  let mine = 0;
  let app = 0;
  for (const r of usage.data ?? []) {
    const c = Number(r.cost_usd ?? 0);
    app += c;
    if (r.user_id === userId) mine += c;
  }
  const p = (profile.data ?? {}) as { is_admin?: boolean; ai_model?: string | null; ai_limit_usd?: number | string | null };
  return {
    mine,
    app,
    access: { isAdmin: p.is_admin === true, model: p.ai_model ?? null, limitUsd: p.ai_limit_usd ?? null },
    defaults: aiDefaultsOf(appSettings),
    appLimitUsd: appSettings.appDailyLimitUsd,
  };
}

export interface StructuredCall<S extends z.ZodType> {
  userId: string;
  task: AiTask;
  /** Ignored: the model comes from the person's and the owner's settings (resolveModel). */
  model?: AiModel;
  settings: AiSettings | null | undefined;
  system: string;
  content: Anthropic.Beta.BetaContentBlockParam[];
  schema: S;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
}

/**
 * One Claude call that must return JSON matching `schema` (structured outputs).
 * Enforces the per-user daily budget and records usage and cost.
 */
export async function callStructured<S extends z.ZodType>(call: StructuredCall<S>): Promise<{
  data: z.infer<S>;
  model: string;
  costUsd: number;
}> {
  const state = await aiStateFor(call.userId);
  const model = resolveModel(call.settings, call.task, state.access, state.defaults);
  if (!model) throw new AiOffError();
  const limit = resolveLimit(call.settings, state.access, state.defaults);
  if (state.mine >= limit) throw new AiBudgetError(limit, state.access.isAdmin);
  if (state.app >= appDailyLimit(undefined, state.appLimitUsd)) throw new AiAppLimitError();

  const response = await anthropic().beta.messages.parse({
    model,
    max_tokens: call.maxTokens ?? 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    // The stable system prompt is cached; per-user data goes in the message.
    system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
    output_config: { effort: call.effort ?? "high", format: betaZodOutputFormat(call.schema) },
    messages: [{ role: "user", content: call.content }],
  });

  const cost = costUsd(response.model, response.usage);
  await createAdminClient().from("ai_usage").insert({
    user_id: call.userId,
    task: call.task,
    model: response.model,
    input_tokens: response.usage.input_tokens ?? 0,
    output_tokens: response.usage.output_tokens ?? 0,
    cache_read_tokens: response.usage.cache_read_input_tokens ?? 0,
    cache_write_tokens: response.usage.cache_creation_input_tokens ?? 0,
    cost_usd: Math.round(cost * 100000) / 100000,
  });

  if (response.stop_reason === "refusal") throw new AiRefusalError();
  if (response.stop_reason === "max_tokens") throw new Error("Ответ Claude не поместился в лимит токенов.");
  if (response.parsed_output == null) throw new Error("Claude вернул ответ не по схеме.");
  return { data: response.parsed_output as z.infer<S>, model: response.model, costUsd: cost };
}

export function describeAiError(err: unknown): string {
  if (err instanceof AiNotConfiguredError || err instanceof AiBudgetError || err instanceof AiAppLimitError || err instanceof AiRefusalError || err instanceof AiOffError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "Ключ Claude API не принят. Проверьте ANTHROPIC_API_KEY в Vercel.";
  if (err instanceof Anthropic.PermissionDeniedError) return "У ключа Claude API нет доступа к этой модели.";
  if (err instanceof Anthropic.RateLimitError) return "Claude API временно ограничил запросы. Попробуйте через минуту.";
  if (err instanceof Anthropic.BadRequestError) {
    return /credit|balance|billing/i.test(err.message)
      ? "На балансе Claude API закончились средства."
      : `Claude API отклонил запрос: ${err.message.slice(0, 160)}`;
  }
  if (err instanceof Anthropic.APIError) return `Ошибка Claude API (${err.status ?? "сеть"}).`;
  return err instanceof Error ? err.message : String(err);
}
