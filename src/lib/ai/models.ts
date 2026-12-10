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

export function dailyBudget(settings: AiSettings | null | undefined): number {
  const b = settings?.daily_budget_usd;
  return typeof b === "number" && b > 0 && b <= 50 ? b : DEFAULT_DAILY_BUDGET_USD;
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
