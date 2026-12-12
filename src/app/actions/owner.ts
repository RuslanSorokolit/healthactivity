"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { AI_MODELS, MAX_APP_LIMIT_USD, MAX_PERSON_LIMIT_USD, choiceLabel, isAiChoice, isAiModel } from "@/lib/ai/models";
import { getAppSettings } from "@/lib/app-settings-server";
import { plural } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only the app's owner (is_admin) changes these, and only through the server. */
async function requireOwner() {
  const ctx = await requireUser();
  if (!ctx.profile.is_admin) throw new Error("Только для владельца приложения.");
  if (!hasAdminKey()) throw new Error("Сервер ещё не настроен: нет SUPABASE_SECRET_KEY.");
  return ctx;
}

/** Dollars from a form field: empty = null; otherwise a number within (0, max], rounded to cents. */
function dollars(v: FormDataEntryValue | null, max: number): number | null | "bad" {
  const s = String(v ?? "").trim().replace(",", ".").replace("$", "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > max) return "bad";
  return Math.round(n * 100) / 100;
}

export async function updateSignupSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  const open = formData.get("signup_open") === "on";
  const cap = Number(formData.get("signup_daily_cap"));
  if (!Number.isInteger(cap) || cap < 0 || cap > 1000) return { error: "Новых аккаунтов в сутки: от 0 до 1000." };
  const { error } = await createAdminClient()
    .from("app_settings")
    .update({ signup_open: open, signup_daily_cap: cap, updated_at: new Date().toISOString(), updated_by: ctx.userId })
    .eq("id", true);
  if (error) return { error: error.message };
  refresh();
  return { ok: open ? "Регистрация открыта." : "Регистрация закрыта: теперь только по приглашениям." };
}

export async function updateAiDefaults(_prev: FormState, formData: FormData): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  const model = formData.get("default_model");
  if (!isAiChoice(model)) return { error: "Выберите модель." };
  const limit = dollars(formData.get("default_limit_usd"), MAX_PERSON_LIMIT_USD);
  if (limit === "bad" || limit == null) return { error: `Лимит на человека: от $0.01 до $${MAX_PERSON_LIMIT_USD} в сутки.` };
  const app = dollars(formData.get("app_daily_limit_usd"), MAX_APP_LIMIT_USD);
  if (app === "bad") return { error: `Общий лимит: до $${MAX_APP_LIMIT_USD} в сутки (пусто = $20).` };
  const { error } = await createAdminClient()
    .from("app_settings")
    .update({
      default_model: model,
      default_limit_usd: limit,
      app_daily_limit_usd: app,
      updated_at: new Date().toISOString(),
      updated_by: ctx.userId,
    })
    .eq("id", true);
  if (error) return { error: error.message };
  refresh();
  return { ok: `Сохранено. Новые люди и все, у кого стоит «как у новых», получают ${choiceLabel(model)} и $${limit} в сутки.` };
}

export async function updatePerson(_prev: FormState, formData: FormData): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  const id = String(formData.get("user_id") ?? "");
  if (!UUID.test(id)) return { error: "Человек не найден." };
  if (id === ctx.userId) return { error: "Свои модели и лимит вы меняете в карточке Claude в настройках." };
  const modelRaw = String(formData.get("ai_model") ?? "");
  const model = modelRaw === "default" ? null : modelRaw;
  if (model != null && !isAiChoice(model)) return { error: "Выберите модель." };
  const limit = dollars(formData.get("ai_limit_usd"), MAX_PERSON_LIMIT_USD);
  if (limit === "bad") return { error: `Лимит: от $0.01 до $${MAX_PERSON_LIMIT_USD} в сутки (пусто = как у новых).` };
  const { error } = await createAdminClient().from("profiles").update({ ai_model: model, ai_limit_usd: limit }).eq("id", id);
  if (error) return { error: error.message };
  refresh();
  return { ok: "Сохранено." };
}

/** Blocks or unblocks sign-in (e.g. a bot account). Claude stops for a blocked account at once. */
export async function setBlocked(userId: string, blocked: boolean): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  if (!UUID.test(userId) || userId === ctx.userId) return { error: "Себя заблокировать нельзя." };
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: blocked ? "876000h" : "none" });
  if (error) return { error: error.message };
  if (blocked) await admin.from("profiles").update({ ai_model: "off" }).eq("id", userId);
  else await admin.from("profiles").update({ ai_model: null }).eq("id", userId).eq("ai_model", "off");
  refresh();
  return { ok: blocked ? "Вход заблокирован." : "Вход снова разрешён." };
}

/** The welcome week for the next people who join by the owner's links: model, limit, length and places left. */
export async function updateTrialSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  const model = formData.get("trial_model");
  if (!isAiModel(model)) return { error: "Выберите модель." };
  const limit = dollars(formData.get("trial_limit_usd"), MAX_PERSON_LIMIT_USD);
  if (limit === "bad") return { error: `Лимит: от $0.01 до $${MAX_PERSON_LIMIT_USD} в сутки (пусто = обычный лимит человека).` };
  const days = Number(formData.get("trial_days"));
  if (!Number.isInteger(days) || days < 1 || days > 90) return { error: "Сколько дней: от 1 до 90." };
  const slots = Number(formData.get("trial_slots"));
  if (!Number.isInteger(slots) || slots < 0 || slots > 100) return { error: "Сколько новых людей: от 0 до 100." };
  const { error } = await createAdminClient()
    .from("app_settings")
    .update({ trial_model: model, trial_limit_usd: limit, trial_days: days, trial_slots: slots, updated_at: new Date().toISOString(), updated_by: ctx.userId })
    .eq("id", true);
  if (error) return { error: error.message };
  refresh();
  if (slots === 0) return { ok: "Сохранено. Новые люди сразу получают модель для новых, без пробной недели." };
  return {
    ok: `Сохранено. Следующие ${slots} ${plural(slots, ["человек", "человека", "человек"])} получат ${AI_MODELS[model].short} на ${days} ${plural(days, ["день", "дня", "дней"])}.`,
  };
}

/** Starts a welcome week for one person now (with the current welcome-week model, limit and length), or ends it. */
export async function setTrial(userId: string, on: boolean): Promise<FormState> {
  let ctx;
  try {
    ctx = await requireOwner();
  } catch (err) {
    return { error: (err as Error).message };
  }
  if (!UUID.test(userId) || userId === ctx.userId) return { error: "У владельца пробной недели не бывает." };
  const admin = createAdminClient();
  const now = Date.now();
  const update = on
    ? await getAppSettings(admin).then(({ trial }) => ({
        ai_trial_model: trial.model,
        ai_trial_limit_usd: trial.limitUsd,
        ai_trial_until: new Date(now + trial.days * 86_400_000).toISOString(),
      }))
    : { ai_trial_until: new Date(now).toISOString() };
  const { error } = await admin.from("profiles").update(update).eq("id", userId);
  if (error) return { error: error.message };
  refresh();
  return { ok: on ? "Пробная неделя началась." : "Пробная неделя закончена." };
}
