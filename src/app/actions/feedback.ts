"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { FEEDBACK_REASONS, FEEDBACK_SECTIONS, type FeedbackReason, type FeedbackSection } from "@/lib/learning/stats";
import { addDays, isIsoDate } from "@/lib/utils/dates";

/** 👍 / 👎 on a part of the advice (vote 0 removes it). The next advice reads these. */
export async function rateAdvice(date: string, section: FeedbackSection, vote: -1 | 0 | 1, reason: FeedbackReason | null = null, comment: string | null = null): Promise<void> {
  const { supabase, userId, today } = await requireUser();
  if (!isIsoDate(date) || date > today || date < addDays(today, -14)) return;
  if (!FEEDBACK_SECTIONS.includes(section) || ![-1, 0, 1].includes(vote)) return;
  if (vote === 0) {
    await supabase.from("advice_feedback").delete().eq("user_id", userId).eq("date", date).eq("section", section);
  } else {
    await supabase.from("advice_feedback").upsert(
      {
        user_id: userId,
        date,
        section,
        vote,
        reason: vote < 0 && reason && FEEDBACK_REASONS.includes(reason) ? reason : null,
        comment: vote < 0 ? (comment ?? "").trim().slice(0, 300) || null : null,
      },
      { onConflict: "user_id,date,section" },
    );
  }
  refresh();
}

/** "Полезно" / "не про меня" on a personal pattern; hiding it keeps it out of the advice. */
export async function rateInsight(id: string, action: "up" | "down" | "hide" | "clear"): Promise<void> {
  const { supabase, userId } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const patch =
    action === "up" ? { vote: 1 } : action === "down" ? { vote: -1, status: "hidden" } : action === "hide" ? { status: "hidden" } : { vote: null, status: "active" };
  await supabase.from("insights").update(patch).eq("id", id).eq("user_id", userId);
  refresh();
}
