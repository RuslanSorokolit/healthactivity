import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDate, localHour } from "../utils/dates";
import { sendPush } from "./server";
import { challengeXp } from "../game/challenge-rewards";
import {
  eveningMessage,
  inviteMessage,
  noAnswerMessage,
  proofMessage,
  resultMessage,
  teamResultMessage,
  responseMessage,
  verdictMessage,
  type ChallengeRef,
} from "./texts";

// Who hears about what. Every function here needs the admin client and never throws:
// a notification that fails must not break the action that caused it.

async function namesOf(admin: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { data } = await admin.from("profiles").select("id, display_name").in("id", ids);
  for (const p of data ?? []) out.set(p.id as string, ((p.display_name as string) || "Участник").trim());
  return out;
}

const quiet = (what: string) => (err: unknown) => console.error(`[push] ${what}`, err instanceof Error ? err.message : err);

/** New challenge: everyone invited. */
export async function notifyInvited(admin: SupabaseClient, c: ChallengeRef, fromId: string, invited: string[]) {
  try {
    const name = (await namesOf(admin, [fromId])).get(fromId) ?? "Участник";
    await sendPush(admin, invited, inviteMessage(c, name));
  } catch (err) {
    quiet("invite")(err);
  }
}

/** Someone answered: the author hears about it. */
export async function notifyResponse(admin: SupabaseClient, c: ChallengeRef & { created_by: string }, responderId: string, accepted: boolean) {
  if (c.created_by === responderId) return;
  try {
    const name = (await namesOf(admin, [responderId])).get(responderId) ?? "Участник";
    await sendPush(admin, c.created_by, responseMessage(c, name, accepted));
  } catch (err) {
    quiet("response")(err);
  }
}

/** A new proof: the other players are asked to judge it. */
export async function notifyProof(admin: SupabaseClient, c: ChallengeRef, subjectId: string, judges: string[]) {
  const to = judges.filter((id) => id !== subjectId);
  if (!to.length) return;
  try {
    const name = (await namesOf(admin, [subjectId])).get(subjectId) ?? "Участник";
    await sendPush(admin, to, proofMessage(c, name));
  } catch (err) {
    quiet("proof")(err);
  }
}

/** The votes decided a proof. */
export async function notifyVerdict(admin: SupabaseClient, c: ChallengeRef, subjectId: string, approved: boolean) {
  await sendPush(admin, subjectId, verdictMessage(c, approved)).catch(quiet("verdict"));
}

/** Nobody answered in time. */
export async function notifyNoAnswer(admin: SupabaseClient, c: ChallengeRef & { created_by: string }) {
  await sendPush(admin, c.created_by, noAnswerMessage(c)).catch(quiet("no answer"));
}

/** A challenge is over: each player gets their own result. */
export async function notifyResults(
  admin: SupabaseClient,
  c: ChallengeRef & { kind: "metric" | "custom"; mode: "most" | "target" },
  standings: Array<{ user_id: string; won: boolean }>,
  team?: { teams: Array<{ name: string; emoji: string }>; winner: 1 | 2 | null; teamOf: Map<string, 1 | 2 | null> },
) {
  try {
    if (team) {
      await Promise.all(
        standings.map((s) =>
          sendPush(admin, s.user_id, teamResultMessage(c, team.teams, team.teamOf.get(s.user_id) ?? null, team.winner, challengeXp({ kind: c.kind, mode: c.mode, teams: true, players: standings.length, won: s.won }))),
        ),
      );
      return;
    }
    const winnerIds = standings.filter((s) => s.won).map((s) => s.user_id);
    const names = await namesOf(admin, winnerIds);
    await Promise.all(
      standings.map((s) =>
        sendPush(
          admin,
          s.user_id,
          resultMessage(
            c,
            { won: s.won, xp: challengeXp({ kind: c.kind, mode: c.mode, teams: false, players: standings.length, won: s.won }) },
            winnerIds.filter((id) => id !== s.user_id).map((id) => names.get(id) ?? "Участник"),
          ),
        ),
      ),
    );
  } catch (err) {
    quiet("results")(err);
  }
}

/**
 * 21:00 nudge with tonight's bedtime from today's plan. Called by the 21:00 refresh;
 * the hour check keeps a late or repeated run from nudging at the wrong time.
 */
export async function notifyEvening(admin: SupabaseClient, userId: string) {
  try {
    const { data: profile } = await admin.from("profiles").select("timezone, notify").eq("id", userId).maybeSingle();
    if (!profile) return;
    const tz = (profile.timezone as string) || "UTC";
    const hour = localHour(tz);
    if (hour < 20 || hour > 22) return;
    const { data: rec } = await admin
      .from("recommendations")
      .select("content")
      .eq("user_id", userId)
      .eq("date", localDate(tz))
      .eq("kind", "daily")
      .maybeSingle();
    const msg = eveningMessage(rec?.content as Parameters<typeof eveningMessage>[0]);
    if (msg) await sendPush(admin, userId, msg);
  } catch (err) {
    quiet("evening")(err);
  }
}
