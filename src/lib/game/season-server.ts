import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pageAll } from "../data/days";
import { localDate } from "../utils/dates";
import { previousSeason, rankSeason, seasonDue, seasonOf, SEASON_TIERS, tierFor, tierThresholds, type Season } from "./seasons";

/**
 * Writes the results of last month's season once it is due: points, tier and place for
 * everyone, plus a feed post for the top three and for gold or better. Idempotent and cheap
 * when there is nothing to do (one read). Needs the admin client.
 */
export async function settleSeason(admin: SupabaseClient, nowMs: number): Promise<boolean> {
  const season = previousSeason(seasonOf(localDate("UTC", new Date(nowMs))));
  if (!seasonDue(season, nowMs)) return false;
  const { data: existing } = await admin.from("seasons").select("settled_at").eq("id", season.id).maybeSingle();
  if (existing?.settled_at) return false;
  if (!existing) await admin.from("seasons").upsert({ id: season.id, starts_on: season.start, ends_on: season.end }, { onConflict: "id", ignoreDuplicates: true });

  // Claim the season so two runs never write it twice.
  const { data: claimed } = await admin
    .from("seasons")
    .update({ settled_at: new Date(nowMs).toISOString() })
    .eq("id", season.id)
    .is("settled_at", null)
    .select("id");
  if (!claimed?.length) return false;

  try {
    const results = await seasonResults(admin, season);
    if (results.length) {
      await admin.from("season_results").upsert(
        results.map((r) => ({ season: season.id, user_id: r.user_id, points: r.points, tier: r.tier, rank: r.rank, players: r.players })),
        { onConflict: "season,user_id" },
      );
      const proud = results.filter((r) => (r.rank != null && r.rank <= 3) || r.tier >= 3);
      if (proud.length) {
        await admin.from("feed_events").upsert(
          proud.map((r) => ({
            user_id: r.user_id,
            kind: "season",
            dedupe_key: `season:${season.id}`,
            visibility: "groups",
            occurred_on: season.end,
            payload: { season: season.id, name: season.name, rank: r.rank, tier: r.tier, players: r.players },
          })),
          { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
        );
      }
    }
    await admin.from("seasons").update({ players: results.filter((r) => r.points > 0).length }).eq("id", season.id);
    return true;
  } catch (err) {
    // Let a later run try again.
    await admin.from("seasons").update({ settled_at: null }).eq("id", season.id);
    throw err;
  }
}

export interface SeasonResult {
  user_id: string;
  points: number;
  tier: number;
  rank: number | null;
  players: number;
}

/** Everyone's points, tier and place for a season (from daily points). */
export async function seasonResults(admin: SupabaseClient, season: Season): Promise<SeasonResult[]> {
  const [profiles, days] = await Promise.all([
    pageAll<{ id: string; created_at: string }>("profiles", (a, b) => admin.from("profiles").select("id, created_at").order("id").range(a, b)),
    pageAll<{ user_id: string; points: number; date: string }>("daily_points", (a, b) =>
      admin.from("daily_points").select("user_id, points, date").gte("date", season.start).lte("date", season.end).order("user_id").order("date").range(a, b),
    ),
  ]);
  const totals = new Map<string, number>();
  const first = new Map<string, string>();
  for (const d of days) {
    totals.set(d.user_id, (totals.get(d.user_id) ?? 0) + Number(d.points ?? 0));
    if (!first.has(d.user_id)) first.set(d.user_id, d.date);
  }
  const rows = profiles
    // Everyone who was here, or has points for the month (a tracker's history counts too).
    .filter((p) => p.created_at.slice(0, 10) <= season.end || totals.has(p.id))
    .map((p) => {
      const points = Math.round(totals.get(p.id) ?? 0);
      // Counted from joining, or from the first day with data if the tracker's history goes further back.
      const joined = [p.created_at.slice(0, 10), first.get(p.id) ?? "9999-12-31"].sort()[0];
      return { user_id: p.id, points, tier: tierFor(points, tierThresholds(season, joined)) };
    });
  const players = rows.filter((r) => r.points > 0).length;
  return rankSeason(rows).map((r) => ({ ...r, players }));
}

export const tierOf = (level: number) => SEASON_TIERS[level - 1] ?? null;
