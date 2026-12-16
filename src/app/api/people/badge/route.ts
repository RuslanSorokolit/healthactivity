import { createClient } from "@/lib/supabase/server";
import { pendingActions } from "@/lib/challenges/server";

/** How many challenges and group invitations wait for the signed-in person (for the dot on «Люди»). */
export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return Response.json({ count: 0 }, { headers: { "Cache-Control": "no-store" } });
  const [{ invites, reviews }, groups] = await Promise.all([
    pendingActions(supabase, userId).catch(() => ({ invites: 0, reviews: 0 })),
    supabase
      .from("group_invites")
      .select("group_id", { count: "exact", head: true })
      .eq("user_id", userId)
      .then((r) => r.count ?? 0, () => 0),
  ]);
  return Response.json({ count: invites + reviews + groups, invites, reviews, groups }, { headers: { "Cache-Control": "private, no-store" } });
}
