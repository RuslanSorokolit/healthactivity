import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Today's weight (only when it differs from the last one) and the weight goal (only when it
 * changed). Used by the questionnaire and by Settings → «Профиль».
 * clearTarget: an empty target removes the current goal (Settings); otherwise empty = keep.
 */
export async function saveWeightAndTarget(
  db: SupabaseClient,
  userId: string,
  today: string,
  f: { weight_kg: number | null; target_weight_kg: number | null; clearTarget?: boolean },
): Promise<void> {
  const { data: last } = await db
    .from("body_measurements")
    .select("weight_kg")
    .eq("user_id", userId)
    .not("weight_kg", "is", null)
    .order("measured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (f.weight_kg != null && (last?.weight_kg == null || Math.abs(Number(last.weight_kg) - f.weight_kg) >= 0.1)) {
    await db.from("body_measurements").insert({ user_id: userId, source: "manual", date: today, weight_kg: f.weight_kg });
  }
  const weightNow = f.weight_kg ?? (last?.weight_kg != null ? Number(last.weight_kg) : null);

  const { data: current } = await db.from("goals").select("id, target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle();
  if (f.target_weight_kg == null) {
    if (f.clearTarget && current) await db.from("goals").update({ active: false }).eq("id", current.id);
    return;
  }
  if (current && Math.abs(Number(current.target_value) - f.target_weight_kg) < 0.1) return;
  if (current) await db.from("goals").update({ active: false }).eq("id", current.id);
  await db.from("goals").insert({ user_id: userId, kind: "weight", target_value: f.target_weight_kg, start_value: weightNow, start_date: today });
}
