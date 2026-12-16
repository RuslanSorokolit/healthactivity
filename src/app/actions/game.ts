"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { PLAIN_NAME_ERROR, isPlainText } from "@/lib/profile/name";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { refreshGame } from "@/lib/game/refresh";
import { REACTIONS, type Reaction } from "@/lib/game/labels";
import { addDays } from "@/lib/utils/dates";
import type { FormState } from "./auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_GROUPS = 5;
const MAX_MEMBERS = 20;
const GROUP_EMOJI = ["🏆", "👨‍👩‍👧", "❤️", "🔥", "💪", "🏃", "🚴", "🧘", "🌴", "⚡"];

function newInviteCode() {
  return randomBytes(9).toString("base64url");
}

/** Full recount over the last 120 days: the first visit, or after the rules change. */
export async function recalcGame(): Promise<FormState> {
  const { userId, today } = await requireUser();
  const res = await refreshGame(userId, addDays(today, -119));
  if (!res) return { error: "Не удалось посчитать очки. Попробуйте ещё раз через минуту." };
  refresh();
  return { ok: "Готово." };
}

const GroupSchema = z.object({
  name: z.string().trim().min(1, "Назовите группу").max(40, "Название до 40 символов").refine(isPlainText, PLAIN_NAME_ERROR),
  emoji: z.string().refine((v) => GROUP_EMOJI.includes(v)).catch("🏆"),
});

export async function createGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const parsed = GroupSchema.safeParse({ name: formData.get("name"), emoji: formData.get("emoji") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте название." };
  const admin = createAdminClient();
  const { count } = await admin.from("group_members").select("group_id", { count: "exact", head: true }).eq("user_id", userId);
  if ((count ?? 0) >= MAX_GROUPS) return { error: `Можно состоять максимум в ${MAX_GROUPS} группах.` };

  const { data: group, error } = await admin
    .from("groups")
    .insert({ name: parsed.data.name, emoji: parsed.data.emoji, invite_code: newInviteCode(), created_by: userId })
    .select("id")
    .single();
  if (error || !group) return { error: error?.message ?? "Не удалось создать группу." };
  const { error: mErr } = await admin.from("group_members").insert({ group_id: group.id, user_id: userId, role: "owner" });
  if (mErr) return { error: mErr.message };
  revalidatePath("/game", "layout");
  revalidatePath("/people", "layout");
  redirect(`/people/group?id=${group.id}&created=1`);
}

export async function joinGroup(code: string): Promise<FormState> {
  const { userId, today } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(code)) return { error: "Ссылка-приглашение неполная." };
  const admin = createAdminClient();
  const { data: group } = await admin.from("groups").select("id").eq("invite_code", code).maybeSingle();
  if (!group) return { error: "Группа не найдена: возможно, ссылку обновили. Попросите новую." };

  const [{ count: mine }, { count: members }, { data: already }] = await Promise.all([
    admin.from("group_members").select("group_id", { count: "exact", head: true }).eq("user_id", userId),
    admin.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", group.id),
    admin.from("group_members").select("user_id").eq("group_id", group.id).eq("user_id", userId).maybeSingle(),
  ]);
  if (!already) {
    if ((mine ?? 0) >= MAX_GROUPS) return { error: `Можно состоять максимум в ${MAX_GROUPS} группах.` };
    if ((members ?? 0) >= MAX_MEMBERS) return { error: `В группе уже ${MAX_MEMBERS} участников.` };
    const { error } = await admin.from("group_members").insert({ group_id: group.id, user_id: userId, role: "member" });
    if (error) return { error: error.message };
    await admin.from("feed_events").upsert(
      { user_id: userId, kind: "joined", dedupe_key: `joined:${group.id}`, visibility: "groups", occurred_on: today, payload: { group: group.id } },
      { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
    );
  }
  // Came by the link while also invited by name: the invitation is answered.
  await admin.from("group_invites").delete().eq("group_id", group.id).eq("user_id", userId);
  revalidatePath("/game", "layout");
  revalidatePath("/people", "layout");
  redirect(`/people/group?id=${group.id}${already ? "" : "&joined=1"}`);
}

async function ownerOf(groupId: string, userId: string) {
  const { data } = await createAdminClient().from("group_members").select("role").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
  return data?.role === "owner";
}

export async function leaveGroup(groupId: string): Promise<FormState> {
  const { userId } = await requireUser();
  if (!UUID.test(groupId) || !hasAdminKey()) return { error: "Нет такой группы." };
  const admin = createAdminClient();
  const wasOwner = await ownerOf(groupId, userId);
  await admin.from("group_members").delete().eq("group_id", groupId).eq("user_id", userId);
  const { data: rest } = await admin.from("group_members").select("user_id").eq("group_id", groupId).order("joined_at").limit(1);
  if (!rest?.length) {
    await admin.from("groups").delete().eq("id", groupId);
  } else if (wasOwner) {
    await admin.from("group_members").update({ role: "owner" }).eq("group_id", groupId).eq("user_id", rest[0].user_id);
  }
  revalidatePath("/game", "layout");
  revalidatePath("/people", "layout");
  redirect("/people");
}

export async function removeMember(groupId: string, memberId: string): Promise<void> {
  const { userId } = await requireUser();
  if (!UUID.test(groupId) || !UUID.test(memberId) || memberId === userId || !hasAdminKey()) return;
  if (!(await ownerOf(groupId, userId))) return;
  await createAdminClient().from("group_members").delete().eq("group_id", groupId).eq("user_id", memberId);
  refresh();
}

export async function resetInvite(groupId: string): Promise<void> {
  const { userId } = await requireUser();
  if (!UUID.test(groupId) || !hasAdminKey()) return;
  if (!(await ownerOf(groupId, userId))) return;
  await createAdminClient().from("groups").update({ invite_code: newInviteCode() }).eq("id", groupId);
  refresh();
}

export async function toggleReaction(eventId: string, emoji: string, on: boolean): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(eventId) || !REACTIONS.includes(emoji as Reaction)) return;
  if (on) {
    await supabase.from("reactions").upsert({ event_id: eventId, user_id: userId, emoji }, { onConflict: "event_id,user_id,emoji", ignoreDuplicates: true });
  } else {
    await supabase.from("reactions").delete().eq("event_id", eventId).eq("user_id", userId).eq("emoji", emoji);
  }
  refresh();
}

/** Closes the celebration: awards and the level are marked as seen. */
export async function markCelebrated(level: number): Promise<void> {
  const { supabase, userId } = await requireUser();
  await Promise.all([
    supabase.from("achievements").update({ seen_at: new Date().toISOString() }).eq("user_id", userId).is("seen_at", null),
    Number.isInteger(level) && level > 0 ? supabase.from("player_stats").update({ level_seen: level }).eq("user_id", userId) : Promise.resolve(),
  ]);
  refresh();
}
