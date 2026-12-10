import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { levelFor } from "@/lib/game/levels";
import { Avatar, daysWord } from "@/components/game";

/** Who is signed in, at the bottom of the laptop sidebar: photo, name, level and streak. */
export async function SideProfile() {
  const { supabase, userId, profile } = await requireUser();
  const { data: stats } = await supabase.from("player_stats").select("xp, streak_current").eq("user_id", userId).maybeSingle();
  const level = stats ? levelFor(stats.xp).level : null;
  return (
    <Link href="/game" className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 p-3 transition-colors hover:bg-surface-3">
      <Avatar id={userId} name={profile.display_name} avatar={profile.avatar ?? null} size={40} level={level} badge={false} />
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{profile.display_name}</div>
        <div className="truncate text-xs text-ink-2">
          {level ? `уровень ${level}` : "Прогресс"}
          {stats && stats.streak_current > 0 && ` · 🔥 ${stats.streak_current} ${daysWord(stats.streak_current)}`}
        </div>
      </div>
    </Link>
  );
}
