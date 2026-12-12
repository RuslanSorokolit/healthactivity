import { FALLBACK_DEFAULTS, NEW_PERSON_LIMIT_USD, TRIAL_FALLBACK, isAiChoice, isAiModel, type AiChoice, type AiDefaults, type AiModel } from "./ai/models";

/** App-wide settings the owner changes in Settings → Владелец (table app_settings, one row). */
export interface AppSettings {
  signupOpen: boolean;
  /** New accounts through open sign-up per 24 hours. */
  signupDailyCap: number;
  defaultModel: AiChoice;
  defaultLimitUsd: number;
  /** null = AI_APP_DAILY_LIMIT_USD or $20. */
  appDailyLimitUsd: number | null;
  /** Welcome week for the next people who join by the owner's links (see migration welcome_trial). */
  trial: WelcomeTrial;
}

export interface WelcomeTrial {
  model: AiModel;
  /** null = the person's usual limit. */
  limitUsd: number | null;
  days: number;
  /** How many more new people get it; 0 = nobody. */
  slots: number;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  signupOpen: true,
  signupDailyCap: 20,
  defaultModel: FALLBACK_DEFAULTS.model,
  defaultLimitUsd: NEW_PERSON_LIMIT_USD,
  appDailyLimitUsd: null,
  trial: { model: TRIAL_FALLBACK.model, limitUsd: TRIAL_FALLBACK.limitUsd, days: TRIAL_FALLBACK.days, slots: 0 },
};

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Reads the row; anything missing or odd falls back to the defaults (also before the migration is applied). */
export function parseAppSettings(row: Record<string, unknown> | null | undefined): AppSettings {
  if (!row) return DEFAULT_APP_SETTINGS;
  const cap = num(row.signup_daily_cap);
  const limit = num(row.default_limit_usd);
  const app = num(row.app_daily_limit_usd);
  const tLimit = num(row.trial_limit_usd);
  const tDays = num(row.trial_days);
  const tSlots = num(row.trial_slots);
  const d = DEFAULT_APP_SETTINGS.trial;
  return {
    signupOpen: typeof row.signup_open === "boolean" ? row.signup_open : DEFAULT_APP_SETTINGS.signupOpen,
    signupDailyCap: cap != null && cap >= 0 ? Math.round(cap) : DEFAULT_APP_SETTINGS.signupDailyCap,
    defaultModel: isAiChoice(row.default_model) ? row.default_model : DEFAULT_APP_SETTINGS.defaultModel,
    defaultLimitUsd: limit != null && limit > 0 ? limit : DEFAULT_APP_SETTINGS.defaultLimitUsd,
    appDailyLimitUsd: app != null && app > 0 ? app : null,
    trial: {
      model: isAiModel(row.trial_model) ? row.trial_model : d.model,
      limitUsd: tLimit != null && tLimit > 0 ? tLimit : null,
      days: tDays != null && tDays >= 1 ? Math.round(tDays) : d.days,
      // Places count only while a model is set (the database gives nothing without one).
      slots: isAiModel(row.trial_model) && tSlots != null && tSlots > 0 ? Math.round(tSlots) : 0,
    },
  };
}

export function aiDefaultsOf(s: AppSettings): AiDefaults {
  return { model: s.defaultModel, limitUsd: s.defaultLimitUsd };
}
