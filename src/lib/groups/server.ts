import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDays, loadWeights, dailyWeights } from "../data/days";
import { loadCycle } from "../cycle/server";
import { addDays, localDate } from "../utils/dates";
import { groupShareOf, type GroupShare } from "./share";
import type { MemberDay, MemberSnapshot } from "./table";

export interface GroupMember {
  user_id: string;
  role: "owner" | "member";
  joined_at: string;
  share: GroupShare;
  name: string;
  avatar: string | null;
  level: number;
  timezone: string;
  sex: string | null;
}

export interface PendingInvite {
  user_id: string;
  name: string;
  avatar: string | null;
  invited_by: string | null;
  created_at: string;
}

export interface GroupPage {
  id: string;
  name: string;
  emoji: string;
  invite_code: string;
  role: "owner" | "member";
  members: GroupMember[];
  invites: PendingInvite[];
}

/**
 * One group as its member sees it, or null when the person is not a member (RLS lets only
 * members read the group). Names, time zones and levels of members come with the server key.
 */
export async function loadGroupPage(db: SupabaseClient, admin: SupabaseClient, userId: string, groupId: string): Promise<GroupPage | null> {
  const [{ data: group }, { data: rows }, { data: inv }] = await Promise.all([
    db.from("groups").select("id, name, emoji, invite_code").eq("id", groupId).maybeSingle(),
    db.from("group_members").select("user_id, role, joined_at, share").eq("group_id", groupId).order("joined_at"),
    db.from("group_invites").select("user_id, invited_by, created_at").eq("group_id", groupId).order("created_at"),
  ]);
  const me = (rows ?? []).find((r) => r.user_id === userId);
  if (!group || !me) return null;
  const ids = [...new Set([...(rows ?? []).map((r) => r.user_id as string), ...(inv ?? []).map((r) => r.user_id as string)])];
  const [{ data: profiles }, { data: stats }] = await Promise.all([
    admin.from("profiles").select("id, display_name, avatar, timezone, sex").in("id", ids),
    admin.from("player_stats").select("user_id, level").in("user_id", ids),
  ]);
  const prof = new Map((profiles ?? []).map((p) => [p.id as string, p]));
  const level = new Map((stats ?? []).map((s) => [s.user_id as string, Number(s.level ?? 1)]));
  const members: GroupMember[] = (rows ?? []).map((r) => {
    const p = prof.get(r.user_id as string);
    return {
      user_id: r.user_id as string,
      role: r.role as "owner" | "member",
      joined_at: r.joined_at as string,
      share: groupShareOf(r.share),
      name: (p?.display_name as string | undefined) || "Участник",
      avatar: (p?.avatar as string | null | undefined) ?? null,
      level: level.get(r.user_id as string) ?? 1,
      timezone: (p?.timezone as string | undefined) || "Asia/Kuala_Lumpur",
      sex: (p?.sex as string | null | undefined) ?? null,
    };
  });
  const invites: PendingInvite[] = (inv ?? []).map((r) => {
    const p = prof.get(r.user_id as string);
    return {
      user_id: r.user_id as string,
      name: (p?.display_name as string | undefined) || "Участник",
      avatar: (p?.avatar as string | null | undefined) ?? null,
      invited_by: (r.invited_by as string | null) ?? null,
      created_at: r.created_at as string,
    };
  });
  return { id: group.id, name: group.name, emoji: group.emoji, invite_code: group.invite_code, role: me.role as "owner" | "member", members, invites };
}

type Num = number | null;
const num = (v: unknown): Num => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Each member's last 7 days (their own local days), loading only what they show to this group.
 * Uses the server key: the caller has already checked that the viewer is a member.
 */
export async function loadSnapshots(admin: SupabaseClient, members: GroupMember[], viewerId: string): Promise<MemberSnapshot[]> {
  return Promise.all(members.map((m) => loadSnapshot(admin, m, viewerId)));
}

async function loadSnapshot(admin: SupabaseClient, m: GroupMember, viewerId: string): Promise<MemberSnapshot> {
  const s = m.share;
  const today = localDate(m.timezone);
  const from = addDays(today, -7);
  const none = Promise.resolve(null);

  const [points, days, scores, weights, meals, water, alcohol, cycle] = await Promise.all([
    admin.from("daily_points").select("date, points, goal, facts").eq("user_id", m.user_id).gte("date", from).lte("date", today),
    s.sleep || s.recovery ? loadDays(admin, m.user_id, from, today) : none,
    s.recovery ? admin.from("daily_scores").select("date, readiness, components").eq("user_id", m.user_id).gte("date", from).lte("date", today) : none,
    s.body ? loadWeights(admin, m.user_id, addDays(today, -30), today) : none,
    s.food ? admin.from("meals").select("local_date, kcal").eq("user_id", m.user_id).eq("status", "ready").gte("local_date", from).lte("local_date", today) : none,
    s.food ? admin.from("water_log").select("date, volume_ml").eq("user_id", m.user_id).gte("date", from).lte("date", today) : none,
    s.alcohol ? admin.from("alcohol_drinks").select("date, std_drinks").eq("user_id", m.user_id).gte("date", from).lte("date", today) : none,
    s.cycle ? loadCycle(admin, m.user_id, today, { sex: m.sex }).catch(() => null) : none,
  ]);

  const byDate = new Map<string, MemberDay>();
  const day = (date: string) => {
    let d = byDate.get(date);
    if (!d) byDate.set(date, (d = { date }));
    return d;
  };

  for (const r of points.data ?? []) {
    const d = day(r.date as string);
    d.points = Number(r.points);
    d.goal = Number(r.goal);
    if (s.activity) {
      const f = (r.facts ?? {}) as Record<string, unknown>;
      d.steps = num(f.steps);
      d.active_min = num(f.active_min);
      d.workouts = num(f.workouts) ?? 0;
      d.workout_min = num(f.workout_min) ?? 0;
    }
  }
  const sleepDates = new Set<string>();
  for (const r of days ?? []) {
    const d = day(r.date);
    if (s.sleep && r.sleep?.total_min != null) {
      d.sleep_min = r.sleep.total_min;
      d.sleep_score = r.sleep.score;
    }
    if (r.sleep?.total_min != null) sleepDates.add(r.date);
    if (s.recovery) {
      // Apple's resting pulse before the day is over is only from the night: still the best number there is.
      d.resting_hr = r.resting_hr;
      // Daytime HRV (watch off at night) is not comparable with night values: left out.
      d.hrv_ms = r.hrv_daytime ? null : r.hrv_ms;
      d.body_battery = r.body_battery_now ?? r.body_battery_high;
    }
  }
  for (const r of (scores?.data ?? []) as Array<{ date: string; readiness: number | null; components: { missing?: string[] } | null }>) {
    if (r.readiness == null) continue;
    const d = day(r.date);
    d.readiness = r.readiness;
    d.readiness_preliminary = Boolean(r.components?.missing?.includes("sleep")) && !sleepDates.has(r.date);
  }
  for (const r of meals?.data ?? []) {
    const d = day(r.local_date as string);
    d.kcal = (d.kcal ?? 0) + Number(r.kcal);
    d.meals = (d.meals ?? 0) + 1;
  }
  for (const r of water?.data ?? []) {
    const d = day(r.date as string);
    d.water_ml = (d.water_ml ?? 0) + Number(r.volume_ml);
  }
  for (const r of alcohol?.data ?? []) {
    const d = day(r.date as string);
    d.alcohol_std = (d.alcohol_std ?? 0) + Number(r.std_drinks);
  }

  return {
    user_id: m.user_id,
    name: m.name,
    avatar: m.avatar,
    level: m.level,
    is_me: m.user_id === viewerId,
    today,
    share: s,
    days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    weights: weights ? dailyWeights(weights) : [],
    cycle: cycle?.today ? { phase: cycle.today.phase, day: cycle.today.day } : null,
  };
}

export interface InviteForMe {
  group_id: string;
  name: string;
  emoji: string;
  from: string;
  members: string[];
}

/** Invitations waiting for this person, with the group's name read by the server (not a member yet). */
export async function loadMyInvites(db: SupabaseClient, admin: SupabaseClient | null, userId: string): Promise<InviteForMe[]> {
  const { data: inv, error } = await db.from("group_invites").select("group_id, invited_by, created_at").eq("user_id", userId).order("created_at");
  if (error || !inv?.length || !admin) return [];
  const groupIds = inv.map((i) => i.group_id as string);
  const [{ data: groups }, { data: members }] = await Promise.all([
    admin.from("groups").select("id, name, emoji").in("id", groupIds),
    admin.from("group_members").select("group_id, user_id").in("group_id", groupIds),
  ]);
  const peopleIds = [...new Set([...(members ?? []).map((m) => m.user_id as string), ...inv.map((i) => i.invited_by as string).filter(Boolean)])];
  const { data: people } = peopleIds.length ? await admin.from("profiles").select("id, display_name").in("id", peopleIds) : { data: [] };
  const nameOf = new Map((people ?? []).map((p) => [p.id as string, (p.display_name as string) || "Участник"]));
  const groupOf = new Map((groups ?? []).map((g) => [g.id as string, g]));
  return inv.flatMap((i) => {
    const g = groupOf.get(i.group_id as string);
    if (!g) return [];
    return [
      {
        group_id: g.id as string,
        name: g.name as string,
        emoji: g.emoji as string,
        from: nameOf.get(i.invited_by as string) ?? "Участник группы",
        members: (members ?? []).filter((m) => m.group_id === g.id).map((m) => nameOf.get(m.user_id as string) ?? "Участник"),
      },
    ];
  });
}
