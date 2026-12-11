/** Claude models the app can use, with API prices per 1M tokens (USD). */
export const AI_MODELS = {
  "claude-opus-5-5": { label: "Claude Opus 5.5", short: "Opus 5.5", input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5", short: "Sonnet 5.5", input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { label: "Claude Haiku 5.5", short: "Haiku 5.5", input: 0.1, output: 0.5, cacheRead: 0.01 },
} as const;

export type AiModel = keyof typeof AI_MODELS;
export type AiTask = "daily" | "food" | "plan" | "weekly" | "chat";

export const AI_TASKS: Record<AiTask, string> = {
  daily: "Рекомендация дня",
  food: "Разбор фото еды",
  plan: "Составление плана",
  weekly: "Итоги недели и подстройка плана",
  chat: "Вопросы тренеру",
};

export const DEFAULT_MODEL: AiModel = "claude-opus-5-5";
export const DEFAULT_DAILY_BUDGET_USD = 1;
/** The highest daily limit a person can set; the administrator (who pays for the key) up to $50. */
export const MAX_BUDGET_USD = 3;
export const MAX_ADMIN_BUDGET_USD = 50;
/**
 * A safety net for the whole app: all people together in 24 hours. A runaway loop or many
 * new accounts stop here instead of draining the key. AI_APP_DAILY_LIMIT_USD in Vercel overrides it.
 */
export const DEFAULT_APP_DAILY_LIMIT_USD = 20;

export function appDailyLimit(env: string | undefined = process.env.AI_APP_DAILY_LIMIT_USD): number {
  const v = Number(env);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_APP_DAILY_LIMIT_USD;
}

export interface AiSettings {
  models?: Partial<Record<AiTask, AiModel>>;
  daily_budget_usd?: number;
}

export function isAiModel(v: unknown): v is AiModel {
  return typeof v === "string" && v in AI_MODELS;
}

export function modelFor(settings: AiSettings | null | undefined, task: AiTask): AiModel {
  const m = settings?.models?.[task];
  return isAiModel(m) ? m : DEFAULT_MODEL;
}

export function maxBudget(isAdmin: boolean): number {
  return isAdmin ? MAX_ADMIN_BUDGET_USD : MAX_BUDGET_USD;
}

/** The person's daily limit; anything above their maximum (e.g. written around the form) is cut to it. */
export function dailyBudget(settings: AiSettings | null | undefined, isAdmin = false): number {
  const b = settings?.daily_budget_usd;
  if (typeof b !== "number" || !Number.isFinite(b) || b <= 0) return DEFAULT_DAILY_BUDGET_USD;
  return Math.min(b, maxBudget(isAdmin));
}

export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function costUsd(model: string, usage: UsageLike): number {
  const p = isAiModel(model) ? AI_MODELS[model] : AI_MODELS[DEFAULT_MODEL];
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  return (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.input * 1.25) / 1_000_000;
}
