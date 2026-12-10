import { requireUser } from "@/lib/auth";
import { AWARD_BY_CODE } from "@/lib/game/awards";
import { levelTitle } from "@/lib/game/levels";
import { Celebration, type CelebrationAward } from "./celebration";

/** Server part: finds awards and levels the user hasn't seen yet. */
export async function CelebrationLoader() {
  const { supabase, userId, profile } = await requireUser();
  const [{ data: unseen }, { data: stats }] = await Promise.all([
    supabase.from("achievements").select("code, tier").eq("user_id", userId).is("seen_at", null).order("earned_on").limit(30),
    supabase.from("player_stats").select("level, level_seen").eq("user_id", userId).maybeSingle(),
  ]);
  const awards: CelebrationAward[] = (unseen ?? []).flatMap((a) => {
    const def = AWARD_BY_CODE.get(a.code);
    if (!def) return [];
    return [{ code: a.code, tier: a.tier, emoji: def.emoji, title: def.title, tiers: def.tiers, what: def.what(def.tiers[a.tier - 1]) }];
  });
  // Several tiers of one award at once: show only the highest.
  const best = new Map<string, CelebrationAward>();
  for (const a of awards) if ((best.get(a.code)?.tier ?? 0) < a.tier) best.set(a.code, a);
  const level = stats && stats.level > stats.level_seen && stats.level > 1 ? stats.level : null;
  if (!best.size && !level) return null;
  return (
    <Celebration
      awards={[...best.values()]}
      level={level}
      levelTitle={level ? levelTitle(level) : null}
      me={{ id: userId, name: profile.display_name, avatar: profile.avatar ?? null }}
    />
  );
}
