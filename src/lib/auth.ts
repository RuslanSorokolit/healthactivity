import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "./supabase/server";
import type { Profile } from "./sync/run";
import { localDate } from "./utils/dates";

/**
 * The signed-in user with their profile, or a redirect to /login.
 * Cached per request, so layouts, pages and actions can all call it.
 */
export const requireUser = cache(async () => {
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (!profile) {
    await supabase.auth.signOut();
    redirect("/login?error=profile");
  }
  const p = profile as Profile;
  return {
    supabase,
    userId,
    email: (data?.claims?.email as string | undefined) ?? "",
    profile: p,
    today: localDate(p.timezone),
  };
});

export type UserContext = Awaited<ReturnType<typeof requireUser>>;
