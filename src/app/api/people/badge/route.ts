import { createClient } from "@/lib/supabase/server";
import { pendingActions } from "@/lib/challenges/server";

/** How many challenges wait for the signed-in person (for the dot on «Люди»). */
export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return Response.json({ count: 0 }, { headers: { "Cache-Control": "no-store" } });
  const { invites, reviews } = await pendingActions(supabase, userId).catch(() => ({ invites: 0, reviews: 0 }));
  return Response.json({ count: invites + reviews, invites, reviews }, { headers: { "Cache-Control": "private, no-store" } });
}
