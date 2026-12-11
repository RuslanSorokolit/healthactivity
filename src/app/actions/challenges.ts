"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { PLAIN_NAME_ERROR, isPlainText } from "@/lib/profile/name";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { addDays, nowMs } from "@/lib/utils/dates";
import { METRICS, METRIC_KEYS, autoTitle, comboTitle, defaultTarget, hasEnded, isMetric, periodWord, type Metric, type MetricGoal } from "@/lib/challenges/rules";
import { PROOF_BUCKET, loadChallenges, recountProof, settleOne } from "@/lib/challenges/server";
import { notifyInvited, notifyProof, notifyResponse, notifyVerdict } from "@/lib/push/notify";
import type { FormState } from "./auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPEN = 15;
const MAX_PLAYERS = 20;
const PERIODS = [1, 3, 7, 14, 30] as const;

const CreateSchema = z.object({
  kind: z.enum(["metric", "custom"]),
  metric: z.enum(METRIC_KEYS as [string, ...string[]]).optional(),
  /** Several measures at once: "steps,workouts,sleep7" (targets come as target_<metric>). */
  metrics: z.string().max(200).optional(),
  mode: z.enum(["most", "target"]).catch("most"),
  target: z.preprocess((v) => (v === "" || v == null ? null : Number(String(v).replace(/\s/g, "").replace(",", "."))), z.number().positive().max(10_000_000).nullable()),
  title: z.string().trim().max(80).optional(),
  details: z.string().trim().max(500).optional(),
  proof: z.enum(["photo", "video", "any"]).catch("any"),
  days: z.coerce.number().refine((n) => (PERIODS as readonly number[]).includes(n), "Выберите срок"),
  start: z.enum(["today", "tomorrow"]).catch("today"),
  with: z.string().optional(),
  group: z.string().optional(),
  // Team against team.
  teams: z.literal("1").optional(),
  team_a: z.string().optional(),
  team_b: z.string().optional(),
  team_a_name: z.string().trim().max(30).refine(isPlainText, PLAIN_NAME_ERROR).optional(),
  team_b_name: z.string().trim().max(30).refine(isPlainText, PLAIN_NAME_ERROR).optional(),
  team_a_emoji: z.string().trim().max(8).optional(),
  team_b_emoji: z.string().trim().max(8).optional(),
});

const toNumber = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? n : null;
};

const ids = (raw: string | undefined, userId: string) => [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter((s) => UUID.test(s) && s !== userId))];

/** "Бросить вызов": one person, several people, or a whole group. */
export async function createChallenge(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, userId, profile, today } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const parsed = CreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const f = parsed.data;
  const admin = createAdminClient();

  // Who is invited: a whole group, two teams, or anyone this person may see in «Люди».
  let groupId: string | null = null;
  let invited: string[] = [];
  let teams: Array<{ name: string; emoji: string }> | null = null;
  const teamOf = new Map<string, 1 | 2>();
  if (f.teams === "1") {
    const a = ids(f.team_a, userId);
    const b = ids(f.team_b, userId).filter((id) => !a.includes(id));
    if (!b.length) return { error: "Добавьте хотя бы одного человека в команду соперников." };
    for (const id of [...a, ...b]) {
      let check = await supabase.rpc("can_see_person", { p_user: id });
      if (check.error) check = await supabase.rpc("is_group_mate", { p_user: id });
      if (check.data !== true) return { error: "Кого-то из выбранных нет в списке «Люди». Обновите страницу и выберите снова." };
    }
    if (f.kind !== "metric") return { error: "Команда на команду соревнуется по данным часов." };
    const clean = (v: string | undefined, fallback: string) => (v && v.length ? v : fallback);
    teams = [
      { name: clean(f.team_a_name, "Наша команда"), emoji: clean(f.team_a_emoji, "🔵") },
      { name: clean(f.team_b_name, "Соперники"), emoji: clean(f.team_b_emoji, "🔴") },
    ];
    invited = [...a, ...b];
    for (const id of a) teamOf.set(id, 1);
    for (const id of b) teamOf.set(id, 2);
    teamOf.set(userId, 1);
  } else if (f.group && UUID.test(f.group)) {
    const { data: me } = await supabase.from("group_members").select("group_id").eq("group_id", f.group).eq("user_id", userId).maybeSingle();
    if (!me) return { error: "Вы не в этой группе." };
    const { data: members } = await supabase.from("group_members").select("user_id").eq("group_id", f.group);
    groupId = f.group;
    invited = (members ?? []).map((m) => m.user_id as string).filter((id) => id !== userId);
  } else {
    const picked = ids(f.with, userId);
    for (const id of picked) {
      let check = await supabase.rpc("can_see_person", { p_user: id });
      // Before the directory migration: group mates only.
      if (check.error) check = await supabase.rpc("is_group_mate", { p_user: id });
      if (check.data !== true) return { error: "Этого человека нет в списке «Люди». Обновите страницу и выберите снова." };
    }
    invited = picked;
  }
  if (!invited.length) return { error: groupId ? "В группе пока нет никого, кроме вас." : "Выберите, кого вызвать." };
  if (invited.length + 1 > MAX_PLAYERS) return { error: `В одном вызове до ${MAX_PLAYERS} человек.` };

  const { data: open } = await admin.from("challenges").select("id").eq("created_by", userId).in("status", ["pending", "active"]);
  if ((open?.length ?? 0) >= MAX_OPEN) return { error: `У вас уже ${MAX_OPEN} открытых вызовов. Дождитесь итогов или отмените старые.` };

  const start = f.start === "tomorrow" ? addDays(today, 1) : today;
  const end = addDays(start, f.days - 1);

  let row: Record<string, unknown>;
  if (f.kind === "metric") {
    // The measures in the order of the list; one is a classic challenge, several a «многоборье».
    const picked = new Set((f.metrics ?? f.metric ?? "").split(",").map((m) => m.trim()));
    const metrics: Metric[] = METRIC_KEYS.filter((m) => picked.has(m));
    if (!metrics.length || !isMetric(metrics[0])) return { error: "Выберите, в чём соревнуетесь." };
    const mode = teams ? "most" : f.mode;
    const label = (m: Metric) => METRICS[m].label.toLowerCase();
    if (metrics.length === 1) {
      const metric = metrics[0];
      const target = mode === "target" ? (f.target ?? toNumber(formData.get(`target_${metric}`)) ?? defaultTarget(metric, f.days)) : null;
      row = {
        kind: "metric",
        metric,
        mode,
        target,
        title: f.title || (teams ? `${teams[0].name} vs ${teams[1].name}: ${label(metric)} ${periodWord(f.days)}`.slice(0, 80) : autoTitle(metric, mode, target, f.days)),
        details: f.details || null,
        // Only team challenges carry the column, so ordinary ones work before the migration.
        ...(teams ? { teams } : {}),
      };
    } else {
      // "Reach the goals": every measure has its own goal; the challenge's target is 100% of all of them.
      const goals: MetricGoal[] = metrics.map((m) => ({
        metric: m,
        target: mode === "target" ? (toNumber(formData.get(`target_${m}`)) ?? defaultTarget(m, f.days)) : null,
      }));
      row = {
        kind: "metric",
        metric: metrics[0],
        metrics: goals,
        mode,
        target: mode === "target" ? 100 : null,
        title: f.title || (teams ? `${teams[0].name} vs ${teams[1].name}: многоборье ${periodWord(f.days)}`.slice(0, 80) : comboTitle(metrics, mode, f.days)),
        details: f.details || null,
        ...(teams ? { teams } : {}),
      };
    }
  } else {
    if (!f.title) return { error: "Напишите, что нужно сделать." };
    row = { kind: "custom", mode: "most", title: f.title, details: f.details || null, proof: f.proof };
  }

  const { data: created, error } = await admin
    .from("challenges")
    .insert({ ...row, created_by: userId, group_id: groupId, start_date: start, end_date: end, timezone: profile.timezone, status: "pending" })
    .select("id")
    .single();
  if (error?.message.includes("metrics")) return { error: "Вызовы с несколькими показателями ещё включаются. Попробуйте через пару минут или выберите один показатель." };
  if (error || !created) return { error: error?.message ?? "Не удалось создать вызов." };
  const now = new Date().toISOString();
  const { error: pErr } = await admin.from("challenge_participants").insert([
    { challenge_id: created.id, user_id: userId, status: "accepted", responded_at: now, ...(teams ? { team: 1 } : {}) },
    ...invited.map((id) => ({ challenge_id: created.id, user_id: id, status: "invited", ...(teams ? { team: teamOf.get(id) } : {}) })),
  ]);
  if (pErr) {
    await admin.from("challenges").delete().eq("id", created.id);
    return { error: pErr.message };
  }
  const ref = { id: created.id as string, title: row.title as string };
  after(() => notifyInvited(admin, ref, userId, invited));
  revalidatePath("/people", "layout");
  redirect(`/people/challenge?id=${created.id}&created=1`);
}

async function mine(id: string) {
  const { supabase, userId } = await requireUser();
  if (!UUID.test(id) || !hasAdminKey()) return null;
  const [c] = await loadChallenges(supabase, userId, { id });
  if (!c) return null;
  const me = c.participants.find((p) => p.user_id === userId);
  if (!me) return null;
  return { c, me, userId, admin: createAdminClient() };
}

/** Accept or decline an invitation. */
export async function respondChallenge(id: string, accept: boolean): Promise<FormState> {
  const ctx = await mine(id);
  if (!ctx) return { error: "Вызов не найден." };
  const { c, me, admin, userId } = ctx;
  if (me.status !== "invited") return { error: "Вы уже ответили на этот вызов." };
  if (c.status === "finished" || c.status === "cancelled" || hasEnded(c.end_date, c.timezone, nowMs())) return { error: "Этот вызов уже закончился." };

  await admin
    .from("challenge_participants")
    .update({ status: accept ? "accepted" : "declined", responded_at: new Date().toISOString() })
    .eq("challenge_id", id)
    .eq("user_id", userId);
  if (accept && c.status === "pending") {
    await admin.from("challenges").update({ status: "active" }).eq("id", id).eq("status", "pending");
  }
  if (!accept) {
    // Nobody left to play with: the challenge is off.
    const others = c.participants.filter((p) => p.user_id !== userId && p.user_id !== c.created_by && (p.status === "invited" || p.status === "accepted"));
    if (!others.length && c.status === "pending") {
      await admin.from("challenges").update({ status: "cancelled", finished_at: new Date().toISOString(), result: { reason: "declined" } }).eq("id", id);
    }
  }
  after(() => notifyResponse(admin, c, userId, accept));
  revalidatePath("/people", "layout");
  revalidatePath("/");
  return { ok: accept ? "Вызов принят! Удачи 💪" : "Вы отказались от вызова." };
}

/** The author calls off a challenge nobody accepted yet; anyone else leaves an active one. */
export async function leaveChallenge(id: string): Promise<FormState> {
  const ctx = await mine(id);
  if (!ctx) return { error: "Вызов не найден." };
  const { c, me, admin, userId } = ctx;
  if (c.status === "finished" || c.status === "cancelled") return { error: "Вызов уже закончился." };
  const now = new Date().toISOString();
  if (c.created_by === userId && c.status === "pending") {
    await admin.from("challenges").update({ status: "cancelled", finished_at: now, result: { reason: "cancelled" } }).eq("id", id);
    revalidatePath("/people", "layout");
    redirect("/people");
  }
  if (me.status !== "accepted") return { error: "Вы не участвуете в этом вызове." };
  await admin.from("challenge_participants").update({ status: "left", responded_at: now }).eq("challenge_id", id).eq("user_id", userId);
  const remaining = c.participants.filter((p) => p.status === "accepted" && p.user_id !== userId).length;
  if (remaining < 2) {
    await admin.from("challenges").update({ status: "cancelled", finished_at: now, result: { reason: "left" } }).eq("id", id).in("status", ["pending", "active"]);
  }
  revalidatePath("/people", "layout");
  redirect("/people");
}

const ProofSchema = z.object({
  path: z.string().max(200),
  type: z.enum(["photo", "video"]),
  note: z.string().trim().max(300).optional(),
});

/** Saves a proof the browser has just uploaded to storage; earlier votes on it are cleared. */
export async function submitProof(id: string, input: { path: string; type: "photo" | "video"; note?: string }): Promise<FormState> {
  const ctx = await mine(id);
  if (!ctx) return { error: "Вызов не найден." };
  const { c, me, admin, userId } = ctx;
  const parsed = ProofSchema.safeParse(input);
  if (!parsed.success) return { error: "Не удалось прочитать файл." };
  const { path, type, note } = parsed.data;
  if (c.kind !== "custom" || (c.status !== "active" && c.status !== "pending")) return { error: "Для этого вызова доказательство не нужно." };
  if (me.status !== "accepted") return { error: "Сначала примите вызов." };
  if (c.proof !== "any" && c.proof !== type) return { error: c.proof === "video" ? "Здесь нужно видео." : "Здесь нужно фото." };
  const prefix = `${id}/${userId}/`;
  if (!path.startsWith(prefix) || !/^[A-Za-z0-9_.-]{1,80}$/.test(path.slice(prefix.length))) return { error: "Не удалось прочитать файл." };

  const { data: files } = await admin.storage.from(PROOF_BUCKET).list(`${id}/${userId}`);
  const name = path.slice(prefix.length);
  if (!(files ?? []).some((f) => f.name === name)) return { error: "Файл не загрузился. Попробуйте ещё раз." };
  // Keep only the newest proof.
  const stale = (files ?? []).map((f) => `${prefix}${f.name}`).filter((p) => p !== path);
  if (stale.length) await admin.storage.from(PROOF_BUCKET).remove(stale);

  await admin.from("challenge_votes").delete().eq("challenge_id", id).eq("subject_id", userId);
  await admin
    .from("challenge_participants")
    .update({ proof_path: path, proof_type: type, proof_note: note || null, proof_at: new Date().toISOString(), proof_status: "pending" })
    .eq("challenge_id", id)
    .eq("user_id", userId);
  const judges = c.participants.filter((p) => p.status === "accepted").map((p) => p.user_id);
  after(() => notifyProof(admin, c, userId, judges));
  revalidatePath("/people", "layout");
  return { ok: "Доказательство отправлено. Теперь его посмотрят остальные." };
}

/** "Засчитать" or "Не засчитать" someone else's proof. */
export async function voteProof(id: string, subjectId: string, approve: boolean, comment?: string): Promise<FormState> {
  const ctx = await mine(id);
  if (!ctx) return { error: "Вызов не найден." };
  const { c, me, admin, userId } = ctx;
  if (!UUID.test(subjectId) || subjectId === userId) return { error: "Своё доказательство оценивают другие." };
  if (me.status !== "accepted") return { error: "Оценивать могут только участники." };
  const subject = c.participants.find((p) => p.user_id === subjectId);
  if (!subject || subject.status !== "accepted" || subject.proof_status === "none") return { error: "Доказательства пока нет." };
  if (c.status !== "active" && c.status !== "pending") return { error: "Вызов уже закончился." };

  const text = (comment ?? "").trim().slice(0, 200) || null;
  await admin
    .from("challenge_votes")
    .upsert({ challenge_id: id, subject_id: subjectId, voter_id: userId, approve, comment: text, created_at: new Date().toISOString() }, { onConflict: "challenge_id,subject_id,voter_id" });
  const fresh = (await loadChallenges(admin, userId, { id }))[0];
  if (fresh) {
    const before = fresh.participants.find((p) => p.user_id === subjectId)?.proof_status;
    const outcome = await recountProof(admin, fresh, subjectId);
    const settled = await settleOne(admin, fresh, nowMs());
    // When this vote ended the challenge, the result notification already says it all.
    if (settled !== "finished" && outcome !== before && (outcome === "approved" || outcome === "rejected")) {
      after(() => notifyVerdict(admin, fresh, subjectId, outcome === "approved"));
    }
  }
  revalidatePath("/people", "layout");
  revalidatePath("/");
  return { ok: approve ? "Засчитано 👏" : "Не засчитано. Участник сможет прислать новое доказательство." };
}
