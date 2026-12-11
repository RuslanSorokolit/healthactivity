import "server-only";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";

const GROUP_CODE = /^[A-Za-z0-9_-]{10,40}$/;
export const MAX_GROUP_MEMBERS = 20;

export interface GroupInfo {
  id: string;
  name: string;
  emoji: string;
  members: string[];
}

export type GroupInvite =
  | ({ ok: true } & GroupInfo)
  | { ok: false; reason: "not_found" | "full" }
  /** The owner is not the app's owner: the link registers new people only through open sign-up (email code). */
  | ({ ok: false; reason: "not_admin" } & GroupInfo);

/** Whether a group link can register new people: the group exists, an admin owns it and it has room. */
export async function checkGroupInvite(code: string): Promise<GroupInvite> {
  if (!GROUP_CODE.test(code) || !hasAdminKey()) return { ok: false, reason: "not_found" };
  const admin = createAdminClient();
  const { data: group } = await admin.from("groups").select("id, name, emoji").eq("invite_code", code).maybeSingle();
  if (!group) return { ok: false, reason: "not_found" };
  const { data: members } = await admin.from("group_members").select("user_id, role").eq("group_id", group.id);
  const ids = (members ?? []).map((m) => m.user_id as string);
  const { data: people } = ids.length ? await admin.from("profiles").select("id, display_name, is_admin").in("id", ids) : { data: [] };
  const owner = (members ?? []).find((m) => m.role === "owner");
  const ownerAdmin = (people ?? []).some((p) => p.id === owner?.user_id && p.is_admin);
  if (ids.length >= MAX_GROUP_MEMBERS) return { ok: false, reason: "full" };
  const info: GroupInfo = { id: group.id, name: group.name, emoji: group.emoji, members: (people ?? []).map((p) => p.display_name as string).filter(Boolean) };
  return ownerAdmin ? { ok: true, ...info } : { ok: false, reason: "not_admin", ...info };
}

