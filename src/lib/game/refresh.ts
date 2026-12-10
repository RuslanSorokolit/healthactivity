import "server-only";
import { createAdminClient, hasAdminKey } from "../supabase/admin";
import { updateGame, type GameUpdate } from "./engine";

/**
 * Recomputes the game for a user after they changed something (a ticked task, a meal,
 * a check-in). Never throws: points must not break the action that triggered them.
 */
export async function refreshGame(userId: string, from?: string): Promise<GameUpdate | null> {
  if (!hasAdminKey()) return null;
  try {
    return await updateGame(createAdminClient(), userId, { from });
  } catch (err) {
    console.error("[game] update failed", err);
    return null;
  }
}
