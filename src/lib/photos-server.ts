import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_PHOTO_BYTES, PHOTO_BUCKET, photoVersion } from "./photos";

/** The uploaded photo as JPEG bytes, or a message for the person. The browser already resized it. */
export async function readJpeg(value: FormDataEntryValue | null): Promise<Buffer | string> {
  if (!(value instanceof File) || value.size === 0) return "Выберите фото.";
  if (value.size > MAX_PHOTO_BYTES) return "Фото слишком большое. Попробуйте другое.";
  const bytes = Buffer.from(await value.arrayBuffer());
  // JPEG files start with FF D8 FF.
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return "Нужна фотография в формате JPEG.";
  return bytes;
}

export async function uploadPhoto(db: SupabaseClient, path: string, bytes: Buffer): Promise<string | null> {
  const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
  return error ? error.message : null;
}

/** Deletes a person's stored avatars except `keep`. */
export async function removeAvatars(db: SupabaseClient, userId: string, keep?: string): Promise<void> {
  const { data } = await db.storage.from(PHOTO_BUCKET).list(`${userId}/avatar`, { limit: 100 });
  const old = (data ?? []).map((f) => `${userId}/avatar/${f.name}`).filter((p) => p !== keep);
  if (old.length) await db.storage.from(PHOTO_BUCKET).remove(old);
}

/**
 * Moves photos prepared outside the app (staged_photos) into storage and onto the profile.
 * Needs the server (service role) client. Cheap when nothing is staged: one indexed query.
 */
export async function applyStagedPhotos(admin: SupabaseClient, userId: string): Promise<number> {
  const { data: staged, error } = await admin.from("staged_photos").select("id, kind, image_b64").eq("user_id", userId).order("id");
  if (error || !staged?.length) return 0;
  let applied = 0;
  for (const s of staged) {
    const bytes = Buffer.from(String(s.image_b64), "base64");
    if (s.kind === "avatar" && bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      const ver = photoVersion();
      const path = `${userId}/avatar/${ver}.jpg`;
      const err = await uploadPhoto(admin, path, bytes);
      if (err) {
        console.error(`[photos] staged avatar upload failed: ${err}`);
        continue;
      }
      await admin.from("profiles").update({ avatar: `photo:${ver}` }).eq("id", userId);
      await removeAvatars(admin, userId, path);
      applied += 1;
    }
    await admin.from("staged_photos").delete().eq("id", s.id);
  }
  return applied;
}

/** The newest stored avatar photo as a profiles.avatar value ("photo:<ver>"), even if an emoji is chosen now. */
export async function latestStoredAvatar(db: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await db.storage.from(PHOTO_BUCKET).list(`${userId}/avatar`, { limit: 20, sortBy: { column: "name", order: "desc" } });
  const name = (data ?? []).map((f) => f.name).find((n) => /^[a-z0-9]{1,10}\.jpg$/.test(n));
  return name ? `photo:${name.slice(0, -4)}` : null;
}
