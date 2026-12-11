import { FALLBACK_DEFAULTS, NEW_PERSON_LIMIT_USD, isAiChoice, type AiChoice, type AiDefaults } from "./ai/models";

/** App-wide settings the owner changes in Settings → Владелец (table app_settings, one row). */
export interface AppSettings {
  signupOpen: boolean;
  /** New accounts through open sign-up per 24 hours. */
  signupDailyCap: number;
  defaultModel: AiChoice;
  defaultLimitUsd: number;
  /** null = AI_APP_DAILY_LIMIT_USD or $20. */
  appDailyLimitUsd: number | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  signupOpen: true,
  signupDailyCap: 20,
  defaultModel: FALLBACK_DEFAULTS.model,
  defaultLimitUsd: NEW_PERSON_LIMIT_USD,
  appDailyLimitUsd: null,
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
  return {
    signupOpen: typeof row.signup_open === "boolean" ? row.signup_open : DEFAULT_APP_SETTINGS.signupOpen,
    signupDailyCap: cap != null && cap >= 0 ? Math.round(cap) : DEFAULT_APP_SETTINGS.signupDailyCap,
    defaultModel: isAiChoice(row.default_model) ? row.default_model : DEFAULT_APP_SETTINGS.defaultModel,
    defaultLimitUsd: limit != null && limit > 0 ? limit : DEFAULT_APP_SETTINGS.defaultLimitUsd,
    appDailyLimitUsd: app != null && app > 0 ? app : null,
  };
}

export function aiDefaultsOf(s: AppSettings): AiDefaults {
  return { model: s.defaultModel, limitUsd: s.defaultLimitUsd };
}
