"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";

export interface FormState {
  error?: string;
  ok?: string;
}

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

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
  redirect("/");
}

const RegisterSchema = z.object({
  code: z.string().trim().min(16, "Ссылка-приглашение неполная."),
  name: z.string().trim().min(1, "Как к вам обращаться?").max(60),
  email: z.string().trim().toLowerCase().email("Проверьте email."),
  password: z.string().min(8, "Пароль: минимум 8 символов.").max(72),
});

export async function register(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = RegisterSchema.safeParse({
    code: formData.get("code"),
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен: нет SUPABASE_SECRET_KEY." };

  const { code, name, email, password } = parsed.data;
  const admin = createAdminClient();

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

  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { invite_code: code, display_name: name },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return { error: "Этот email уже зарегистрирован. Войдите." };
    return { error: `Не удалось создать аккаунт: ${error.message}` };
  }

  const supabase = await createClient();
  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
  if (loginError) redirect("/login");
  redirect("/settings");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
