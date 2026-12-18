"use server";

import { randomBytes } from "node:crypto";
import { isPhotoAvatar } from "@/lib/photos";
import { latestStoredAvatar } from "@/lib/photos-server";
import { headers } from "next/headers";
import { after } from "next/server";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { personName } from "@/lib/profile/name";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { GarminApiError, GarminAuthError, GarminClient } from "@/lib/sources/garmin/client";
import { garminTokenRelay } from "@/lib/sources/garmin/relay";
import { runUserSync } from "@/lib/sync/run";
import { hashIngestKey, newIngestKey } from "@/lib/sources/apple/key";
import { AI_MODELS, AI_TASKS, isAiModel, maxBudget, type AiSettings, type AiTask } from "@/lib/ai/models";
import { isIsoDate, isValidTimeZone, localDate } from "@/lib/utils/dates";
import { saveWeightAndTarget } from "@/lib/profile/save";
import { AVATAR_CHOICES } from "@/lib/game/labels";
import { ACTIVITY_LEVELS, DEVICES, TRAINING_FREQS, goalsOf, primaryGoal } from "@/lib/profile/about";
import type { FormState } from "./auth";

const optNum = (min: number, max: number) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().min(min).max(max).nullable());

const optKg = (msg: string) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(String(v).replace(",", "."))), z.number({ message: msg }).min(30, msg).max(300, msg).nullable()).optional();

const ProfileSchema = z.object({
  display_name: personName,
  timezone: z.string().refine(isValidTimeZone, "Неизвестный часовой пояс"),
  sex: z.preprocess((v) => (v === "" ? null : v), z.enum(["male", "female"]).nullable()),
  birth_year: optNum(1920, new Date().getFullYear() - 10),
  height_cm: optNum(100, 250),
  sync_hour: z.coerce.number().int().min(4).max(11),
  activity_level: z.preprocess((v) => (v === "" ? null : v), z.enum(ACTIVITY_LEVELS).nullable()).optional(),
  training_freq: z.preprocess((v) => (v === "" ? null : v), z.enum(TRAINING_FREQS).nullable()).optional(),
  device: z.preprocess((v) => (v === "" ? null : v), z.enum(DEVICES).nullable()).optional(),
  weight_kg: optKg("Вес: от 30 до 300 кг"),
  target_weight_kg: optKg("Целевой вес: от 30 до 300 кг"),
});

export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  const parsed = ProfileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const { weight_kg, target_weight_kg, ...fields } = parsed.data;
  const goals = goalsOf(formData.getAll("goals"));
  const { error } = await supabase.from("profiles").update({ ...fields, goals, goal: primaryGoal(goals) }).eq("id", userId);
  if (error) return { error: error.message };
  // Only when the form showed the weight fields.
  if (formData.has("weight_kg")) {
    await saveWeightAndTarget(supabase, userId, localDate(fields.timezone), { weight_kg: weight_kg ?? null, target_weight_kg: target_weight_kg ?? null, clearTarget: true });
  }
  revalidatePath("/", "layout");
  return { ok: "Профиль сохранён." };
}

export async function connectGarmin(_prev: FormState, formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY в Vercel." };
  const key = String(formData.get("api_key") ?? "").trim();
  const expires = String(formData.get("expires_on") ?? "").trim();
  if (key.length < 16) return { error: "Вставьте ключ целиком." };
  if (expires && !isIsoDate(expires)) return { error: "Проверьте дату окончания ключа." };

  // The check asks for a token through Washington first: Garmin often refuses Tokyo (relay.ts).
  const client = new GarminClient(key, { relay: garminTokenRelay({ key }) });
  try {
    await client.verify();
  } catch (err) {
    if (err instanceof GarminAuthError) return { error: "Garmin не принял ключ. Проверьте, что скопировали его полностью и что он не отозван." };
    if (err instanceof GarminApiError) return { error: "Сервер Garmin сейчас не ответил (сбой на стороне Garmin, ключ тут ни при чём). Попробуйте ещё раз через 10–15 минут." };
    return { error: String(err) };
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc("set_source_secret", {
    p_user: userId,
    p_source: "garmin",
    p_secret: key,
    p_expires_on: expires || null,
  });
  if (error) return { error: `Не удалось сохранить ключ: ${error.message}` };
  // The check above already got a 24-hour access token: keep it, so the first sync needs no new one
  // (and an old key's token is replaced).
  await admin.rpc("set_source_token", { p_user: userId, p_source: "garmin", p_token: client.token?.value ?? null });

  // Load the last 90 days in the background; the page shows progress from sync_runs.
  after(() => runUserSync(userId, "connect"));
  revalidatePath("/", "layout");
  return { ok: "Garmin подключён. Загружаю историю за 90 дней, это займёт около минуты." };
}

export async function disconnectGarmin(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const { error } = await admin.rpc("delete_source_secret", { p_user: userId, p_source: "garmin" });
  if (error) return { error: error.message };
  await admin.rpc("set_source_token", { p_user: userId, p_source: "garmin", p_token: null });
  revalidatePath("/", "layout");
  return { ok: "Garmin отключён, ключ удалён. Загруженные данные остались." };
}

/** Creates (or replaces) the personal upload link for the Health Auto Export app. */
export async function connectApple(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const key = newIngestKey();
  const { error } = await admin.rpc("set_source_secret", { p_user: userId, p_source: "apple_health", p_secret: key, p_expires_on: null });
  if (error) return { error: `Не удалось создать ссылку: ${error.message}` };
  const { error: hashError } = await admin
    .from("source_connections")
    .update({ ingest_token_hash: hashIngestKey(key), last_error: null })
    .eq("user_id", userId)
    .eq("source", "apple_health");
  if (hashError) return { error: `Не удалось создать ссылку: ${hashError.message}` };
  revalidatePath("/", "layout");
  return { ok: "Ссылка готова. Скопируйте её и следуйте шагам ниже." };
}

export async function disconnectApple(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const { error } = await admin.rpc("delete_source_secret", { p_user: userId, p_source: "apple_health" });
  if (error) return { error: error.message };
  await admin.from("source_connections").update({ ingest_token_hash: null }).eq("user_id", userId).eq("source", "apple_health");
  revalidatePath("/", "layout");
  return { ok: "Apple Watch отключены: ссылка больше не принимает данные. Загруженные данные остались." };
}

/** Creates (or replaces) the personal upload link for the HC Webhook Android app. */
export async function connectAndroid(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const key = newIngestKey();
  const { error } = await admin.rpc("set_source_secret", { p_user: userId, p_source: "health_connect", p_secret: key, p_expires_on: null });
  if (error) return { error: `Не удалось создать ссылку: ${error.message}` };
  const { error: hashError } = await admin
    .from("source_connections")
    .update({ ingest_token_hash: hashIngestKey(key), last_error: null })
    .eq("user_id", userId)
    .eq("source", "health_connect");
  if (hashError) return { error: `Не удалось создать ссылку: ${hashError.message}` };
  revalidatePath("/", "layout");
  return { ok: "Ссылка готова. Скопируйте её и следуйте шагам ниже." };
}

export async function disconnectAndroid(_prev: FormState, _formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const admin = createAdminClient();
  const { error } = await admin.rpc("delete_source_secret", { p_user: userId, p_source: "health_connect" });
  if (error) return { error: error.message };
  await admin.from("source_connections").update({ ingest_token_hash: null }).eq("user_id", userId).eq("source", "health_connect");
  revalidatePath("/", "layout");
  return { ok: "Android-часы отключены: ссылка больше не принимает данные. Загруженные данные остались." };
}

export async function updateAiSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, profile } = await requireUser();
  // Everyone else gets their model and limit from the owner (Settings → Владелец).
  if (!profile.is_admin) return { error: "Модель и лимит назначает владелец приложения." };
  const models: Partial<Record<AiTask, keyof typeof AI_MODELS>> = {};
  for (const task of Object.keys(AI_TASKS) as AiTask[]) {
    const v = formData.get(`model_${task}`);
    if (isAiModel(v)) models[task] = v;
  }
  const budget = Number(formData.get("daily_budget_usd"));
  const max = maxBudget(profile.is_admin);
  if (!Number.isFinite(budget) || budget < 0.1 || budget > max) {
    return { error: `Лимит: от $0.10 до $${max} в день.${profile.is_admin ? "" : " Больше может разрешить только администратор."}` };
  }
  const settings: AiSettings = { models, daily_budget_usd: Math.round(budget * 100) / 100 };
  const { error } = await supabase.from("profiles").update({ ai_settings: settings }).eq("id", userId);
  if (error) return { error: error.message };
  refresh();
  return { ok: "Настройки Claude сохранены." };
}

async function appOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function createInvite(_prev: FormState & { link?: string }, formData: FormData): Promise<FormState & { link?: string }> {
  const { userId, profile } = await requireUser();
  if (!profile.is_admin) return { error: "Приглашать может только администратор." };
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const email = String(formData.get("email") ?? "").trim().toLowerCase() || null;
  const note = String(formData.get("note") ?? "").trim().slice(0, 80) || null;
  if (email && !z.string().email().safeParse(email).success) return { error: "Проверьте email." };

  const code = randomBytes(18).toString("base64url");
  const { error } = await createAdminClient().from("invites").insert({ code, email, note, created_by: userId });
  if (error) return { error: error.message };
  refresh();
  return { ok: "Приглашение создано. Отправьте ссылку человеку, она действует 14 дней.", link: `${await appOrigin()}/invite?code=${code}` };
}

export async function revokeInvite(code: string): Promise<void> {
  const { profile } = await requireUser();
  if (!profile.is_admin || !hasAdminKey()) return;
  await createAdminClient().from("invites").delete().eq("code", code).is("used_at", null);
  refresh();
}

export async function updateGameSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, profile } = await requireUser();
  const avatarRaw = String(formData.get("avatar") ?? "");
  let avatar = AVATAR_CHOICES.includes(avatarRaw) ? avatarRaw : null;
  // A photo can be chosen again after picking an emoji, as long as it is still stored.
  if (isPhotoAvatar(avatarRaw) && (avatarRaw === profile.avatar || avatarRaw === (await latestStoredAvatar(supabase, userId)))) avatar = avatarRaw;
  const share = {
    steps: formData.get("share_steps") === "on",
    workouts: formData.get("share_workouts") === "on",
    sleep: formData.get("share_sleep") === "on",
    listed: formData.get("share_listed") === "on",
  };
  const { error } = await supabase.from("profiles").update({ avatar, share }).eq("id", userId);
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Сохранено." };
}
