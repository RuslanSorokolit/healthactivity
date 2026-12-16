"use server";

import { redirect } from "next/navigation";
import { refresh, revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { sendPush } from "@/lib/push/server";
import { groupInviteMessage, groupJoinedMessage } from "@/lib/push/texts";
import { shareFromForm } from "@/lib/groups/share";
import type { FormState } from "./auth";

// Groups in «Люди»: invitations by name (the person says yes before anyone sees their numbers),
// and what each member shows to each group. Every write goes through the server key after the checks.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_GROUPS = 5;
const MAX_MEMBERS = 20;

const quiet = (what: string) => (err: unknown) => console.error(`[groups] ${what}`, err instanceof Error ? err.message : err);

async function membership(groupId: string, userId: string) {
  const { data } = await createAdminClient().from("group_members").select("role").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
  return (data?.role as "owner" | "member" | undefined) ?? null;
}

/** Invites someone who already has an account. Any member may invite; the person has to accept. */
export async function inviteToGroup(groupId: string, personId: string): Promise<FormState> {
  const { supabase, userId, profile } = await requireUser();
  if (!UUID.test(groupId) || !UUID.test(personId) || personId === userId || !hasAdminKey()) return { error: "Не получилось пригласить." };
  const admin = createAdminClient();
  if (!(await membership(groupId, userId))) return { error: "Вы не в этой группе." };
  // Only people this person can find in «Люди» (hidden accounts can't be invited by a guessed id).
  const { data: visible } = await supabase.rpc("can_see_person", { p_user: personId });
  if (!visible) return { error: "Этого человека нет в списке." };

  const [{ data: group }, { count: members }, { count: invites }, { data: already }] = await Promise.all([
    admin.from("groups").select("id, name, emoji").eq("id", groupId).maybeSingle(),
    admin.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
    admin.from("group_invites").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
    admin.from("group_members").select("user_id").eq("group_id", groupId).eq("user_id", personId).maybeSingle(),
  ]);
  if (!group) return { error: "Группа не найдена." };
  if (already) return { ok: "Этот человек уже в группе." };
  if ((members ?? 0) + (invites ?? 0) >= MAX_MEMBERS) return { error: `В группе может быть не больше ${MAX_MEMBERS} человек вместе с приглашёнными.` };

  const { error, data: inserted } = await admin
    .from("group_invites")
    .upsert({ group_id: groupId, user_id: personId, invited_by: userId }, { onConflict: "group_id,user_id", ignoreDuplicates: true })
    .select("user_id");
  if (error) return { error: error.message };
  if (inserted?.length) {
    await sendPush(admin, personId, groupInviteMessage(group, (profile.display_name || "Участник").trim())).catch(quiet("invite push"));
  }
  refresh();
  return { ok: "Приглашение отправлено." };
}

/** Takes an invitation back (any member of the group). */
export async function cancelGroupInvite(groupId: string, personId: string): Promise<void> {
  const { userId } = await requireUser();
  if (!UUID.test(groupId) || !UUID.test(personId) || !hasAdminKey()) return;
  if (!(await membership(groupId, userId))) return;
  await createAdminClient().from("group_invites").delete().eq("group_id", groupId).eq("user_id", personId);
  refresh();
}

/** The invited person's answer. Yes → member (with the default sharing), and the inviter hears about it. */
export async function answerGroupInvite(groupId: string, accept: boolean): Promise<FormState> {
  const { userId, today, profile } = await requireUser();
  if (!UUID.test(groupId) || !hasAdminKey()) return { error: "Приглашение не найдено." };
  const admin = createAdminClient();
  const { data: invite } = await admin.from("group_invites").select("invited_by").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
  if (!invite) return { error: "Приглашение уже не действует." };
  if (!accept) {
    await admin.from("group_invites").delete().eq("group_id", groupId).eq("user_id", userId);
    refresh();
    return { ok: "Приглашение отклонено." };
  }

  const [{ data: group }, { count: mine }, { count: members }] = await Promise.all([
    admin.from("groups").select("id, name, emoji").eq("id", groupId).maybeSingle(),
    admin.from("group_members").select("group_id", { count: "exact", head: true }).eq("user_id", userId),
    admin.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
  ]);
  if (!group) return { error: "Группа уже удалена." };
  if ((mine ?? 0) >= MAX_GROUPS) return { error: `Можно состоять максимум в ${MAX_GROUPS} группах. Выйдите из какой-нибудь, чтобы вступить.` };
  if ((members ?? 0) >= MAX_MEMBERS) return { error: `В группе уже ${MAX_MEMBERS} участников.` };

  const { error } = await admin.from("group_members").upsert({ group_id: groupId, user_id: userId, role: "member" }, { onConflict: "group_id,user_id", ignoreDuplicates: true });
  if (error) return { error: error.message };
  await admin.from("group_invites").delete().eq("group_id", groupId).eq("user_id", userId);
  await admin.from("feed_events").upsert(
    { user_id: userId, kind: "joined", dedupe_key: `joined:${groupId}`, visibility: "groups", occurred_on: today, payload: { group: groupId } },
    { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
  );
  if (invite.invited_by) {
    await sendPush(admin, invite.invited_by as string, groupJoinedMessage(group, (profile.display_name || "Участник").trim())).catch(quiet("joined push"));
  }
  revalidatePath("/people", "layout");
  redirect(`/people/group?id=${groupId}&joined=1`);
}

/** What I show to this group. */
export async function saveGroupShare(groupId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  if (!UUID.test(groupId) || !hasAdminKey()) return { error: "Группа не найдена." };
  const share = shareFromForm((name) => formData.get(name));
  const { data, error } = await createAdminClient().from("group_members").update({ share }).eq("group_id", groupId).eq("user_id", userId).select("user_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Вы не в этой группе." };
  refresh();
  return { ok: "Сохранено. Участники группы видят только то, что отмечено." };
}
