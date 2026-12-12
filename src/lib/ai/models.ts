/** Claude models the app can use, with API prices per 1M tokens (USD). */
export const AI_MODELS = {
  "claude-opus-5-5": { label: "Claude Opus 5.5", short: "Opus 5.5", input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5", short: "Sonnet 5.5", input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { label: "Claude Haiku 5.5", short: "Haiku 5.5", input: 0.1, output: 0.5, cacheRead: 0.01 },
} as const;

export type AiModel = keyof typeof AI_MODELS;
export type AiTask = "daily" | "food" | "plan" | "weekly" | "goal" | "chat";

export const AI_TASKS: Record<AiTask, string> = {
  daily: "Рекомендация дня",
  food: "Разбор фото еды",
  plan: "Составление плана",
  weekly: "Итоги недели и подстройка плана",
  goal: "Разбор цели, написанной словами",
  chat: "Вопросы тренеру",
};

export const DEFAULT_MODEL: AiModel = "claude-opus-5-5";
export const DEFAULT_DAILY_BUDGET_USD = 1;
/** The highest daily limit a person can set; the administrator (who pays for the key) up to $50. */
export const MAX_BUDGET_USD = 3;
export const MAX_ADMIN_BUDGET_USD = 50;
/** What new people get until the owner changes it (Settings → Владелец). */
export const NEW_PERSON_MODEL: AiModel = "claude-sonnet-5-5";
export const NEW_PERSON_LIMIT_USD = 1;
/** The highest daily limit the owner can give one person. */
export const MAX_PERSON_LIMIT_USD = 50;
/** The highest app-wide daily limit the owner can set. */
export const MAX_APP_LIMIT_USD = 500;

/** A model, or "off": no Claude for this person. */
export type AiChoice = AiModel | "off";

export function isAiChoice(v: unknown): v is AiChoice {
  return v === "off" || isAiModel(v);
}

/** Rough Claude cost of one active person per month on each model (daily advice, food photos, weekly review). */
export const MONTHLY_PER_PERSON_USD: Record<AiModel, number> = {
  "claude-opus-5-5": 9.6,
  "claude-sonnet-5-5": 4.8,
  "claude-haiku-5-5": 0.25,
};

export function choiceLabel(c: AiChoice): string {
  return c === "off" ? "Claude выключен" : AI_MODELS[c].label;
}
/**
 * A safety net for the whole app: all people together in 24 hours. A runaway loop or many
 * new accounts stop here instead of draining the key. AI_APP_DAILY_LIMIT_USD in Vercel overrides it.
 */
export const DEFAULT_APP_DAILY_LIMIT_USD = 20;

/** The app-wide 24-hour limit: the owner's setting, else AI_APP_DAILY_LIMIT_USD in Vercel, else $20. */
export function appDailyLimit(env: string | undefined = process.env.AI_APP_DAILY_LIMIT_USD, owner?: number | null): number {
  if (typeof owner === "number" && Number.isFinite(owner) && owner > 0) return Math.min(owner, MAX_APP_LIMIT_USD);
  const v = Number(env);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_APP_DAILY_LIMIT_USD;
}

/** Who the person is for Claude: the owner (picks own models) or someone whose model and limit the owner sets. */
export interface AiAccess {
  isAdmin: boolean;
  /** Set by the owner for this person; null = the default for new people. */
  model?: string | null;
  limitUsd?: number | string | null;
  /** Welcome week from the owner: this model and limit until trialUntil (profiles.ai_trial_*). */
  trialModel?: string | null;
  trialLimitUsd?: number | string | null;
  trialUntil?: string | null;
}

/** The profiles columns that decide a person's Claude. */
export interface AccessColumns {
  is_admin?: boolean | null;
  ai_model?: string | null;
  ai_limit_usd?: number | string | null;
  ai_trial_model?: string | null;
  ai_trial_limit_usd?: number | string | null;
  ai_trial_until?: string | null;
}

export function accessOf(p: AccessColumns): AiAccess {
  return {
    isAdmin: p.is_admin === true,
    model: p.ai_model ?? null,
    limitUsd: p.ai_limit_usd ?? null,
    trialModel: p.ai_trial_model ?? null,
    trialLimitUsd: p.ai_trial_limit_usd ?? null,
    trialUntil: p.ai_trial_until ?? null,
  };
}

/** A welcome week that is on right now. limitUsd null = the person's usual limit. */
export interface AiTrial {
  model: AiModel;
  limitUsd: number | null;
  until: string;
}

/** What the owner gives for a welcome week when nothing else is set: Opus, $2 a day, 7 days. */
export const TRIAL_FALLBACK = { model: "claude-opus-5-5" as AiModel, limitUsd: 2, days: 7 };

/**
 * The person's welcome week, if it is on at `now`. It ends by itself at its date; «Без Claude»
 * (also set when sign-in is blocked) always wins over it. The owner never has one.
 */
export function activeTrial(access: AiAccess, now: number = Date.now()): AiTrial | null {
  if (access.isAdmin || access.model === "off" || !access.trialUntil || !isAiModel(access.trialModel)) return null;
  const until = Date.parse(access.trialUntil);
  if (!Number.isFinite(until) || until <= now) return null;
  const v = Number(access.trialLimitUsd);
  const limitUsd = access.trialLimitUsd != null && Number.isFinite(v) && v > 0 ? Math.min(v, MAX_PERSON_LIMIT_USD) : null;
  return { model: access.trialModel, limitUsd, until: access.trialUntil };
}

/** The owner's defaults for everyone without a personal setting. */
export interface AiDefaults {
  model: AiChoice;
  limitUsd: number;
}

export const FALLBACK_DEFAULTS: AiDefaults = { model: NEW_PERSON_MODEL, limitUsd: NEW_PERSON_LIMIT_USD };

/** The person's own choice from the owner: their model, or the default for new people. */
export function personChoice(access: AiAccess, defaults: AiDefaults = FALLBACK_DEFAULTS): AiChoice {
  return isAiChoice(access.model) ? access.model : defaults.model;
}

/**
 * The model that actually runs a task. The owner picks per task in their own settings;
 * everyone else gets their welcome week's model while it lasts, else the model the owner
 * gave them (or the default). null = Claude is off.
 */
export function resolveModel(
  settings: AiSettings | null | undefined,
  task: AiTask,
  access: AiAccess,
  defaults: AiDefaults = FALLBACK_DEFAULTS,
  now: number = Date.now(),
): AiModel | null {
  if (access.isAdmin) return modelFor(settings, task);
  const trial = activeTrial(access, now);
  if (trial) return trial.model;
  const c = personChoice(access, defaults);
  return c === "off" ? null : c;
}

/** The person's 24-hour limit: the owner's own setting, a welcome week, what the owner gave this person, or the default. */
export function resolveLimit(
  settings: AiSettings | null | undefined,
  access: AiAccess,
  defaults: AiDefaults = FALLBACK_DEFAULTS,
  now: number = Date.now(),
): number {
  if (access.isAdmin) return dailyBudget(settings, true);
  const trial = activeTrial(access, now);
  if (trial?.limitUsd != null) return trial.limitUsd;
  const v = Number(access.limitUsd);
  if (access.limitUsd != null && Number.isFinite(v) && v > 0) return Math.min(v, MAX_PERSON_LIMIT_USD);
  return defaults.limitUsd;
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
