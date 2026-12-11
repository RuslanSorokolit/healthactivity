import "server-only";
import { getAppSettings } from "../app-settings-server";
import { mailConfigured } from "../mail";
import { hasAdminKey } from "../supabase/admin";
import { openSignupsToday } from "./server";

export type OpenSignupState = { open: true } | { open: false; reason: string; why: "no_mail" | "closed" | "cap" };

/** Whether a stranger can create an account right now, and if not, what to tell them. */
export async function openSignupState(): Promise<OpenSignupState> {
  if (!hasAdminKey() || !mailConfigured()) {
    return { open: false, why: "no_mail", reason: "Регистрация пока только по приглашению. Если у вас есть ссылка-приглашение, откройте её." };
  }
  const settings = await getAppSettings();
  if (!settings.signupOpen) {
    return { open: false, why: "closed", reason: "Регистрация сейчас только по приглашению. Если у вас есть ссылка-приглашение, откройте её." };
  }
  if ((await openSignupsToday()) >= settings.signupDailyCap) {
    return { open: false, why: "cap", reason: "Сегодня уже много новых регистраций. Попробуйте завтра или попросите приглашение." };
  }
  return { open: true };
}
