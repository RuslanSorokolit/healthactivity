"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { PHOTO_BUCKET, photoVersion } from "@/lib/photos";
import { readJpeg, removeAvatars, uploadPhoto } from "@/lib/photos-server";
import { addDays, isIsoDate } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

export async function uploadAvatar(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  const bytes = await readJpeg(formData.get("photo"));
  if (typeof bytes === "string") return { error: bytes };

  const ver = photoVersion();
  const path = `${userId}/avatar/${ver}.jpg`;
  const err = await uploadPhoto(supabase, path, bytes);
  if (err) return { error: `Не удалось сохранить фото: ${err}` };
  const { error } = await supabase.from("profiles").update({ avatar: `photo:${ver}` }).eq("id", userId);
  if (error) return { error: error.message };
  await removeAvatars(supabase, userId, path);
  revalidatePath("/", "layout");
  return { ok: "Фото сохранено. Теперь оно в рейтинге, ленте и на карточке игрока." };
}

export async function removeAvatarPhoto(): Promise<void> {
  const { supabase, userId } = await requireUser();
  await supabase.from("profiles").update({ avatar: null }).eq("id", userId);
  await removeAvatars(supabase, userId);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Progress photos ("before / after"), visible only to their owner
// ---------------------------------------------------------------------------

export async function addBodyPhoto(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, today } = await requireUser();
  const date = String(formData.get("date") ?? today);
  if (!isIsoDate(date) || date > today || date < addDays(today, -3650)) return { error: "Проверьте дату." };
  const bytes = await readJpeg(formData.get("photo"));
  if (typeof bytes === "string") return { error: bytes };

  // The weight closest to the photo's day (within 3 days), so the comparison shows kilograms too.
  const { data: weights } = await supabase
    .from("body_measurements")
    .select("date, weight_kg")
    .eq("user_id", userId)
    .gte("date", addDays(date, -3))
    .lte("date", addDays(date, 3))
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: true });
  const dist = (d: string) => Math.abs(Date.parse(d) - Date.parse(date));
  const nearest = (weights ?? []).reduce<{ date: string; weight_kg: number } | null>(
    (best, w) => (!best || dist(w.date) <= dist(best.date) ? { date: w.date, weight_kg: Number(w.weight_kg) } : best),
    null,
  );

  const id = randomUUID();
  const path = `${userId}/body/${id}.jpg`;
  const err = await uploadPhoto(supabase, path, bytes);
  if (err) return { error: `Не удалось сохранить фото: ${err}` };
  const { error } = await supabase.from("body_photos").insert({ id, user_id: userId, taken_on: date, path, weight_kg: nearest?.weight_kg ?? null });
  if (error) {
    await supabase.storage.from(PHOTO_BUCKET).remove([path]);
    return { error: error.message };
  }
  revalidatePath("/body");
  return { ok: "Фото добавлено. Его видите только вы." };
}

export async function deleteBodyPhoto(id: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(id)) return;
  const { data } = await supabase.from("body_photos").select("path").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!data) return;
  await supabase.storage.from(PHOTO_BUCKET).remove([data.path]);
  await supabase.from("body_photos").delete().eq("id", id).eq("user_id", userId);
  revalidatePath("/body");
}

// ---------------------------------------------------------------------------
// Workout photos in the group feed
// ---------------------------------------------------------------------------

export async function attachWorkoutPhoto(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId } = await requireUser();
  const eventId = String(formData.get("event") ?? "");
  if (!UUID.test(eventId)) return { error: "Нет такой тренировки." };
  const { data: event } = await supabase.from("feed_events").select("id, kind, photo").eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (!event || event.kind !== "workout") return { error: "Нет такой тренировки." };
  const bytes = await readJpeg(formData.get("photo"));
  if (typeof bytes === "string") return { error: bytes };

  const path = `${userId}/workout/${eventId}_${photoVersion()}.jpg`;
  const err = await uploadPhoto(supabase, path, bytes);
  if (err) return { error: `Не удалось сохранить фото: ${err}` };
  const { error } = await supabase.from("feed_events").update({ photo: path }).eq("id", eventId).eq("user_id", userId);
  if (error) {
    await supabase.storage.from(PHOTO_BUCKET).remove([path]);
    return { error: error.message };
  }
  if (event.photo) await supabase.storage.from(PHOTO_BUCKET).remove([event.photo]);
  revalidatePath("/game", "layout");
  return { ok: "Фото добавлено в ленту." };
}

export async function removeWorkoutPhoto(eventId: string): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(eventId)) return;
  const { data: event } = await supabase.from("feed_events").select("photo").eq("id", eventId).eq("user_id", userId).maybeSingle();
  if (!event?.photo) return;
  await supabase.from("feed_events").update({ photo: null }).eq("id", eventId).eq("user_id", userId);
  await supabase.storage.from(PHOTO_BUCKET).remove([event.photo]);
  revalidatePath("/game", "layout");
}
