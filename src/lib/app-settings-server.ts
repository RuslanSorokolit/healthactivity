import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient, hasAdminKey } from "./supabase/admin";
import { DEFAULT_APP_SETTINGS, parseAppSettings, type AppSettings } from "./app-settings";

/** The owner's app-wide settings (server only: the table has no read policy). */
export async function getAppSettings(db?: SupabaseClient): Promise<AppSettings> {
  if (!db && !hasAdminKey()) return DEFAULT_APP_SETTINGS;
  const { data, error } = await (db ?? createAdminClient()).from("app_settings").select("*").eq("id", true).maybeSingle();
  if (error) return DEFAULT_APP_SETTINGS;
  return parseAppSettings(data as Record<string, unknown> | null);
}
