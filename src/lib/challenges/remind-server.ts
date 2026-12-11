import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDate, localHour } from "../utils/dates";
import { sendPush } from "../push/server";
import { reminderMessage } from "../push/texts";
import { loadChallenges, metricTotals } from "./server";
import { challengeValues, goalsOf, isCombo, type Totals } from "./rules";
import { reminderFor } from "./reminders";

/**
 * Challenge reminders for one person, from the 14:00 and 21:00 refreshes: the last
 * afternoon of a challenge (place, or what is left to the target), a missing proof, and an
 * invitation still unanswered the evening after. Needs the admin client. Never throws.
 */
export async function notifyChallengeReminders(admin: SupabaseClient, userId: string): Promise<number> {
  try {
    const { data: profile } = await admin.from("profiles").select("timezone").eq("id", userId).maybeSingle();
    const hour = localHour((profile?.timezone as string) || "UTC");
    const slot = hour >= 13 && hour <= 15 ? "afternoon" : hour >= 20 && hour <= 22 ? "evening" : null;
    if (!slot) return 0;
    const open = (await loadChallenges(admin, userId, { limit: 40 })).filter((c) => c.status === "pending" || c.status === "active");
    if (!open.length) return 0;
    const authorIds = [...new Set(open.map((c) => c.created_by))];
    const { data: authors } = await admin.from("profiles").select("id, display_name").in("id", authorIds);
    const nameOf = new Map((authors ?? []).map((a) => [a.id as string, ((a.display_name as string) || "Участник").trim()]));
    let sent = 0;
    for (const c of open) {
      const me = c.participants.find((p) => p.user_id === userId);
      if (!me) continue;
      const today = localDate(c.timezone);
      const players = c.participants.filter((p) => p.status === "accepted").map((p) => p.user_id);
      const needValues = slot === "afternoon" && c.kind === "metric" && c.status === "active" && c.end_date === today && me.status === "accepted";
      const totals = needValues ? await metricTotals(admin, c, players) : new Map<string, Totals>();
      const values = needValues ? challengeValues(c, totals).values : new Map<string, number>();
      const mine = totals.get(userId) ?? {};
      const r = reminderFor({
        slot,
        today,
        createdOn: localDate(c.timezone, new Date(c.created_at)),
        status: c.status,
        kind: c.kind,
        metric: c.metric,
        mode: c.mode,
        target: c.target,
        teams: Boolean(c.teams),
        endDate: c.end_date,
        authorName: nameOf.get(c.created_by) ?? "Участник",
        me: { status: me.status, proof_status: me.proof_status, value: values.get(userId) ?? null, isAuthor: c.created_by === userId },
        values: [...values.values()],
        goals: isCombo(c) ? goalsOf(c).map((g) => ({ ...g, value: mine[g.metric] ?? 0 })) : undefined,
      });
      if (!r) continue;
      await sendPush(admin, userId, reminderMessage({ id: c.id, title: c.title }, r));
      sent += 1;
    }
    return sent;
  } catch (err) {
    console.error("[push] challenge reminders", err instanceof Error ? err.message : err);
    return 0;
  }
}
