import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PersonalRecord } from "./records";
import type { DayFacts, PointsPart } from "./types";

export interface PlayerStats {
  xp: number;
  level: number;
  level_seen: number;
  streak_current: number;
  streak_best: number;
  streak_today: boolean;
  records: PersonalRecord[];
  updated_at: string;
}

export interface StoredDay {
  date: string;
  points: number;
  goal: number;
  parts: PointsPart[];
  facts: DayFacts;
}

export interface GroupInfo {
  id: string;
  name: string;
  emoji: string;
  invite_code: string;
  role: "owner" | "member";
  members: number;
}

export interface BoardRow {
  user_id: string;
  display_name: string;
  avatar: string | null;
  is_me: boolean;
  points: number;
  days_active: number;
  days_at_norm: number;
  daily: number[];
  xp: number;
  level: number;
  streak: number;
  streak_today: boolean;
  steps: number | null;
  active_min: number | null;
  workouts: number | null;
  sleep_avg_min: number | null;
}

export interface FeedItem {
  id: string;
  user_id: string;
  kind: string;
  occurred_on: string;
  created_at: string;
  visibility: "groups" | "private";
  payload: Record<string, unknown>;
  photo: string | null;
  author: Person;
  reactions: Array<{ emoji: string; count: number; mine: boolean; names: string[] }>;
}

export async function loadStats(db: SupabaseClient, userId: string): Promise<PlayerStats | null> {
  const { data } = await db.from("player_stats").select("*").eq("user_id", userId).maybeSingle();
  return (data as PlayerStats | null) ?? null;
}

export async function loadPointsDays(db: SupabaseClient, userId: string, from: string, to: string): Promise<StoredDay[]> {
  const { data } = await db.from("daily_points").select("date, points, goal, parts, facts").eq("user_id", userId).gte("date", from).lte("date", to).order("date");
  return (data ?? []) as StoredDay[];
}

export async function loadGroups(db: SupabaseClient, userId: string): Promise<GroupInfo[]> {
  const { data: mine } = await db.from("group_members").select("group_id, role, joined_at").eq("user_id", userId).order("joined_at");
  if (!mine?.length) return [];
  const ids = mine.map((m) => m.group_id as string);
  const [{ data: groups }, { data: members }] = await Promise.all([
    db.from("groups").select("id, name, emoji, invite_code").in("id", ids),
    db.from("group_members").select("group_id").in("group_id", ids),
  ]);
  const count = new Map<string, number>();
  for (const m of members ?? []) count.set(m.group_id as string, (count.get(m.group_id as string) ?? 0) + 1);
  const byId = new Map((groups ?? []).map((g) => [g.id as string, g]));
  return mine
    .map((m) => {
      const g = byId.get(m.group_id as string);
      if (!g) return null;
      return { id: g.id, name: g.name, emoji: g.emoji, invite_code: g.invite_code, role: m.role, members: count.get(g.id) ?? 1 } as GroupInfo;
    })
    .filter((g): g is GroupInfo => g != null);
}

export async function loadBoard(db: SupabaseClient, groupId: string, from: string, to: string): Promise<BoardRow[]> {
  const { data, error } = await db.rpc("group_board", { p_group: groupId, p_from: from, p_to: to });
  if (error) throw new Error(`group_board: ${error.message}`);
  return ((data ?? []) as BoardRow[]).map((r) => ({
    ...r,
    steps: r.steps != null ? Number(r.steps) : null,
  }));
}

export interface Person {
  name: string;
  avatar: string | null;
  level: number;
}

/** Everyone this person may see: themselves, group mates and everyone listed in «Люди». */
export async function loadPeople(db: SupabaseClient): Promise<Map<string, Person>> {
  const all = await db.rpc("visible_people");
  // Before the directory migration: group mates only.
  const data = all.error ? (await db.rpc("group_people")).data : all.data;
  return new Map(
    ((data ?? []) as Array<{ user_id: string; display_name: string; avatar: string | null; level?: number | null }>).map((p) => [
      p.user_id,
      { name: p.display_name, avatar: p.avatar, level: Number(p.level ?? 1) },
    ]),
  );
}

/** Feed of my own events and those my group mates share, newest first, with reactions. */
export async function loadFeed(db: SupabaseClient, userId: string, limit = 30): Promise<FeedItem[]> {
  const [{ data: events }, people] = await Promise.all([
    db.from("feed_events").select("id, user_id, kind, occurred_on, created_at, visibility, payload, photo").order("created_at", { ascending: false }).limit(limit),
    loadPeople(db),
  ]);
  if (!events?.length) return [];
  const { data: reactions } = await db.from("reactions").select("event_id, user_id, emoji").in("event_id", events.map((e) => e.id));
  const byEvent = new Map<string, Array<{ user_id: string; emoji: string }>>();
  for (const r of reactions ?? []) {
    const list = byEvent.get(r.event_id as string) ?? [];
    list.push({ user_id: r.user_id as string, emoji: r.emoji as string });
    byEvent.set(r.event_id as string, list);
  }
  return events.map((e) => {
    const rs = byEvent.get(e.id as string) ?? [];
    const grouped = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
    for (const r of rs) {
      const g = grouped.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, names: [] };
      g.count += 1;
      if (r.user_id === userId) g.mine = true;
      g.names.push(people.get(r.user_id)?.name ?? "Кто-то");
      grouped.set(r.emoji, g);
    }
    return {
      ...(e as Omit<FeedItem, "author" | "reactions">),
      author: people.get(e.user_id as string) ?? { name: "Участник", avatar: null, level: 1 },
      reactions: [...grouped.values()],
    };
  });
}
