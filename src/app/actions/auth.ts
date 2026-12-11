"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { personName } from "@/lib/profile/name";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { MAX_GROUP_MEMBERS as MAX_MEMBERS, checkGroupInvite } from "@/lib/invites";

export interface FormState {
  error?: string;
  ok?: string;
}

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

/** Only same-site paths, so a crafted link can't send people elsewhere after login. */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && s.length < 300 ? s : "/";
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = LoginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: "Введите email и пароль." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    return {
      error: /invalid/i.test(error.message) ? "Неверный email или пароль." : `Не удалось войти: ${error.message}`,
    };
  }
  redirect(safeNext(formData.get("next")));
}

const RegisterSchema = z.object({
  code: z.string().trim().max(80).optional(),
  group: z.string().trim().max(80).optional(),
  name: personName,
  email: z.string().trim().toLowerCase().email("Проверьте email."),
  password: z.string().min(8, "Пароль: минимум 8 символов.").max(72),
});

export async function register(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = RegisterSchema.safeParse({
    code: formData.get("code") || undefined,
    group: formData.get("group") || undefined,
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY." };

  const { code, group, name, email, password } = parsed.data;
  const admin = createAdminClient();
  let metadata: Record<string, string>;

  if (group) {
    const check = await checkGroupInvite(group);
    if (!check.ok) {
      return {
        error:
          check.reason === "full"
            ? `В группе уже ${MAX_MEMBERS} участников.`
            : check.reason === "not_admin"
              ? "По этой ссылке можно только вступить в группу с уже существующим аккаунтом."
              : "Группа не найдена: возможно, ссылку обновили. Попросите новую.",
      };
    }
    metadata = { group_code: group, display_name: name };
  } else {
    if (!code || code.length < 16) return { error: "Ссылка-приглашение неполная." };
    const { data: invite, error: inviteError } = await admin
      .from("invites")
      .select("email, used_at, expires_at")
      .eq("code", code)
      .maybeSingle();
    if (inviteError) {
      console.error("invite lookup failed", inviteError);
      return { error: "Сервер не смог проверить приглашение. Попробуйте ещё раз через минуту." };
    }
    if (!invite) return { error: "Приглашение не найдено. Попросите новую ссылку." };
    if (invite.used_at) return { error: "Это приглашение уже использовано." };
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) return { error: "Срок приглашения истёк." };
    if (invite.email && invite.email.toLowerCase() !== email) {
      return { error: "Приглашение выписано на другой email." };
    }
    metadata = { invite_code: code, display_name: name };
  }

  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: metadata,
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return { error: "Этот email уже зарегистрирован. Войдите." };
    if (/group_full/i.test(error.message)) return { error: `В группе уже ${MAX_MEMBERS} участников.` };
    return { error: `Не удалось создать аккаунт: ${error.message}` };
  }

  const supabase = await createClient();
  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
  if (loginError) redirect("/login");
  // First the short questionnaire, then the watch card the person picked there.
  redirect("/settings/about?welcome=1");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
