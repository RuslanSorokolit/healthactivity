import "server-only";
/**
 * Pulls weighings from the person's Xiaomi Home account into body_measurements (source
 * 'xiaomi'). Runs at the start of every sync (cron 7:00 / 9:00 / 14:00 / 21:00 and «Обновить»)
 * and once in the background right after the QR login (full history, continued on later runs
 * when it does not fit in one go).
 *
 * The connection row (source_connections, source 'xiaomi') keeps the token in Vault and the
 * non-secret settings in `config` (XiaomiConfig). Every cloud item is kept in raw_records
 * (kind 'xiaomi_scale'), so choosing another profile on a shared scale rebuilds the rows
 * without asking Xiaomi again.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyBatch } from "../types";
import { persistBatch } from "../../sync/persist";
import { localDate } from "../../utils/dates";
import { PAGE_SIZE, REGIONS, XiaomiAuthError, findScales, loginWithToken, scalePage, type XiaomiRegion, type XiaomiSession, type XiaomiToken } from "./client";
import { membersOf, mergeMembers, parseScaleItem, parseScaleItems, pickMember, toBodyRows, type ScaleMember, type ScaleRecord } from "./map";

export const RAW_KIND = "xiaomi_scale";

export interface XiaomiConfig {
  /** Xiaomi account id the settings belong to (a different account starts over). */
  account?: string;
  region?: XiaomiRegion;
  scales?: Array<{ model: string; name: string; did: string }>;
  /** Profiles on the scale with their number of weighings. */
  members?: ScaleMember[];
  /** Whose weighings are imported (a profile name on the scale). */
  member?: string | null;
  /** True once the person picked the profile themselves (otherwise the most used one wins). */
  member_chosen?: boolean;
  /** Newest and oldest weighing seen (UTC ms). */
  last_time?: number;
  oldest_time?: number;
  /** The whole history has been read. */
  history_done?: boolean;
}

export interface XiaomiSyncResult {
  status: "ok" | "error" | "expired" | "no_scale";
  added: number;
  message?: string;
  members?: ScaleMember[];
  member?: string | null;
}

/** Models tried when the device list shows no scale (S400 global / China). */
const KNOWN_MODELS = ["yunmai.scales.ms104", "yunmai.scales.ms103"];
const DAY = 86_400_000;

export function configOf(v: unknown): XiaomiConfig {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as XiaomiConfig) : {};
}

export function tokenOf(secret: unknown): XiaomiToken | null {
  if (typeof secret !== "string") return null;
  try {
    const t = JSON.parse(secret) as Partial<XiaomiToken>;
    return t.userId && t.passToken ? { userId: String(t.userId), passToken: String(t.passToken), cUserId: t.cUserId ?? null } : null;
  } catch {
    return null;
  }
}

export async function saveToken(db: SupabaseClient, userId: string, token: XiaomiToken) {
  const { error } = await db.rpc("set_source_secret", { p_user: userId, p_source: "xiaomi", p_secret: JSON.stringify(token), p_expires_on: null });
  if (error) throw new Error(`Не удалось сохранить вход Xiaomi: ${error.message}`);
}

/** Reads pages newest → oldest from `beforeMs` until `stopAtMs`, the end, or the time budget. */
async function pull(session: XiaomiSession, region: XiaomiRegion, model: string, beforeMs: number, stopAtMs: number, deadline: number) {
  const items: unknown[] = [];
  let before = beforeMs;
  let exhausted = false;
  let minSeen: number | null = null;
  for (let page = 0; page < 400; page++) {
    if (Date.now() > deadline) break;
    const got = await scalePage(session, region, model, before);
    items.push(...got);
    const times = got.map((g) => Number((g as { createTime?: unknown }).createTime)).filter((t) => Number.isFinite(t) && t > 0);
    const oldest = times.length ? Math.min(...times) : null;
    if (oldest != null) minSeen = minSeen == null ? oldest : Math.min(minSeen, oldest);
    if (got.length < PAGE_SIZE || oldest == null) {
      exhausted = true;
      break;
    }
    if (oldest >= before) break; // the cloud did not move back: stop instead of looping
    before = oldest;
    if (oldest < stopAtMs) break;
  }
  // The oldest weighing seen (not the starting cursor, which can be "tomorrow" on a short history).
  return { items, oldest: minSeen != null ? Math.min(minSeen, before) : before, exhausted };
}

/** Finds the region and scale model once (device list, then the known S400 models). */
async function discover(session: XiaomiSession, cfg: XiaomiConfig): Promise<Pick<XiaomiConfig, "region" | "scales"> | null> {
  const found = await findScales(session, cfg.region);
  if (found) return { region: found.region, scales: found.scales.map((s) => ({ model: s.model, name: s.name, did: s.did })) };
  const order = [...(cfg.region ? [cfg.region] : []), ...REGIONS.filter((r) => r !== cfg.region)];
  for (const region of order) {
    for (const model of KNOWN_MODELS) {
      try {
        const page = await scalePage(session, region, model, Date.now() + DAY);
        if (page.length) return { region, scales: [{ model, name: "Весы Xiaomi", did: "" }] };
      } catch (err) {
        if (err instanceof XiaomiAuthError) throw err;
      }
    }
  }
  return null;
}

async function loadRawRecords(db: SupabaseClient, userId: string): Promise<ScaleRecord[]> {
  const items: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("raw_records")
      .select("payload")
      .eq("user_id", userId)
      .eq("source", "xiaomi")
      .eq("kind", RAW_KIND)
      .order("record_key")
      .range(from, from + 999);
    if (error) throw new Error(`raw_records: ${error.message}`);
    items.push(...(data ?? []).map((r) => r.payload));
    if (!data || data.length < 1000) break;
  }
  return parseScaleItems(items);
}

/**
 * Replaces the stored Xiaomi weighings with those of `member` (after the person picked another
 * profile on a shared scale). Uses the saved cloud items, no network.
 */
export async function rebuildXiaomiRows(db: SupabaseClient, userId: string, timezone: string, member: string | null): Promise<number> {
  const records = await loadRawRecords(db, userId);
  const { error } = await db.from("body_measurements").delete().eq("user_id", userId).eq("source", "xiaomi");
  if (error) throw new Error(`body_measurements: ${error.message}`);
  const batch = emptyBatch();
  batch.body = toBodyRows(records, member, timezone);
  await persistBatch(db, userId, "xiaomi", batch);
  return batch.body.length;
}

/**
 * One Xiaomi pull for a person. Never throws: problems end up on the connection row
 * (last_error, status) and in the result. Pass `session` right after the QR login.
 */
export async function syncXiaomi(
  db: SupabaseClient,
  userId: string,
  timezone: string,
  opts: { session?: XiaomiSession; budgetMs?: number; trigger?: string; personName?: string | null } = {},
): Promise<XiaomiSyncResult | null> {
  const { data: conn } = await db.from("source_connections").select("id, status, config").eq("user_id", userId).eq("source", "xiaomi").maybeSingle();
  if (!conn || (conn.status !== "active" && conn.status !== "error")) return null;
  const cfg = configOf(conn.config);
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? (cfg.history_done ? 40_000 : 150_000));
  const finish = async (result: XiaomiSyncResult, patch: Record<string, unknown>) => {
    await db.from("source_connections").update({ last_sync_at: new Date().toISOString(), ...patch }).eq("id", conn.id);
    await db.from("sync_runs").insert({
      user_id: userId,
      source: "xiaomi",
      trigger: opts.trigger ?? "cron",
      status: result.status === "ok" ? "ok" : "error",
      finished_at: new Date().toISOString(),
      stats: { added: result.added, ms: Date.now() - started, region: cfg.region ?? null, members: result.members?.length ?? null },
      error: result.message ?? null,
    });
    return result;
  };

  try {
    let session = opts.session;
    if (!session) {
      const { data: secret } = await db.rpc("get_source_secret", { p_user: userId, p_source: "xiaomi" });
      const token = tokenOf(secret);
      if (!token) throw new XiaomiAuthError("Вход в Xiaomi не найден.");
      session = await loginWithToken(token);
      if (session.token.passToken !== token.passToken || session.token.userId !== token.userId) await saveToken(db, userId, session.token);
    }

    if (!cfg.region || !cfg.scales?.length) {
      const found = await discover(session, cfg);
      if (!found) {
        return await finish(
          { status: "no_scale", added: 0, message: "В этом аккаунте Xiaomi не нашлось весов. Проверьте, что весы добавлены в Xiaomi Home в этом же аккаунте." },
          { status: "error", last_error: "no_scale" },
        );
      }
      Object.assign(cfg, found);
    }

    const items: unknown[] = [];
    const now = Date.now() + DAY;
    let oldest = cfg.oldest_time ?? null;
    let historyDone = cfg.history_done ?? false;
    for (const scale of cfg.scales!) {
      // New weighings since the last run (3 days back, for late uploads from the phone).
      const recent = await pull(session, cfg.region!, scale.model, now, (cfg.last_time ?? 0) - 3 * DAY, deadline);
      items.push(...recent.items);
      if (cfg.last_time == null) {
        // First run: the pull above already walked back as far as it could.
        oldest = recent.oldest;
        historyDone = recent.exhausted;
      } else if (!historyDone && oldest != null) {
        // The rest of the history, continued from where the last run stopped.
        const older = await pull(session, cfg.region!, scale.model, oldest, 0, deadline);
        items.push(...older.items);
        oldest = older.oldest;
        historyDone = older.exhausted;
      }
    }

    // Each weighing once, with the cloud item it came from (kept for rebuilding).
    const rawByKey = new Map<string, unknown>();
    for (const it of items) {
      const r = parseScaleItem(it);
      if (r) rawByKey.set(r.key, it);
    }
    const records = parseScaleItems([...rawByKey.values()]);
    const batch = emptyBatch();
    batch.raw = records.map((r) => ({ kind: RAW_KIND, record_key: r.key, record_date: localDate(timezone, new Date(r.time)), payload: rawByKey.get(r.key) }));
    await persistBatch(db, userId, "xiaomi", batch);

    // Profiles on the scale: counted once from everything stored, then topped up with new weighings.
    let members: ScaleMember[];
    if (cfg.members && cfg.last_time != null && historyDone && cfg.history_done) {
      members = mergeMembers(cfg.members, records.filter((r) => r.time > cfg.last_time!));
    } else {
      members = membersOf(await loadRawRecords(db, userId));
    }
    const member = pickMember(cfg, members, opts.personName);

    if (member !== (cfg.member ?? null) && cfg.last_time != null) {
      // The profile changed (picked, matched by name, or none yet): rebuild everything for it.
      await rebuildXiaomiRows(db, userId, timezone, member);
    } else {
      const rows = emptyBatch();
      rows.body = toBodyRows(records, member, timezone);
      await persistBatch(db, userId, "xiaomi", rows);
    }
    // New weighings of this person since the last run (the overlap re-reads are not counted).
    const added = member == null ? 0 : records.filter((r) => r.member === member && (cfg.last_time == null || r.time > cfg.last_time)).length;

    const times = records.map((r) => r.time);
    const newest = Math.max(cfg.last_time ?? 0, ...times) || null;
    const next: XiaomiConfig = {
      ...cfg,
      members,
      member,
      ...(newest != null ? { last_time: newest } : {}),
      ...(oldest != null ? { oldest_time: oldest } : {}),
      history_done: historyDone,
    };
    const nowIso = new Date().toISOString();
    return await finish({ status: "ok", added, members, member }, { status: "active", last_success_at: nowIso, last_error: null, config: next, ...(historyDone && !cfg.history_done ? { backfilled_from: localDate(timezone, new Date(oldest ?? Date.now())) } : {}) });
  } catch (err) {
    const auth = err instanceof XiaomiAuthError;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[xiaomi] ${userId}: ${message}`);
    return await finish({ status: auth ? "expired" : "error", added: 0, message }, { status: auth ? "expired" : "error", last_error: message.slice(0, 500), config: cfg });
  }
}
