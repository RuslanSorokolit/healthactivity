"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { notifyOf, type NotifyKind } from "@/lib/push/prefs";
import { sendPush } from "@/lib/push/server";
import type { FormState } from "./auth";

/** Turns one kind of notification on or off. */
export async function setNotify(kind: NotifyKind, on: boolean): Promise<FormState> {
  const { supabase, userId, profile } = await requireUser();
  if (!["challenges", "morning", "evening"].includes(kind)) return { error: "Неизвестная настройка." };
  const next = { ...notifyOf((profile as { notify?: unknown }).notify), [kind]: Boolean(on) };
  const { error } = await supabase.from("profiles").update({ notify: next }).eq("id", userId);
  if (error) return { error: "Не получилось сохранить." };
  revalidatePath("/settings");
  return { ok: "Сохранено" };
}

/** A test notification to every device of the signed-in person. */
export async function sendTestPush(): Promise<FormState> {
  const { userId } = await requireUser();
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };
  const res = await sendPush(createAdminClient(), userId, {
    kind: "test",
    title: "Уведомления работают ✅",
    body: "Так будут приходить вызовы, утренний совет и напоминания.",
    url: "/settings#notify",
    tag: "test",
  });
  if (res.sent > 0) return { ok: res.sent > 1 ? `Отправлено на устройства: ${res.sent}.` : "Отправлено. Посмотрите на экран телефона." };
  if (res.failed > 0) return { error: "Не дошло. Выключите и снова включите уведомления на этом устройстве." };
  return { error: "Нет устройств с уведомлениями. Сначала нажмите «Включить уведомления»." };
}
