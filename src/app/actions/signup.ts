"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { personName } from "@/lib/profile/name";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { mailConfigured } from "@/lib/mail";
import { openSignupState } from "@/lib/signup/state";
import { MIN_PASSWORD, cleanCode, formTokenMessage, normalizeEmail } from "@/lib/signup/rules";
import { checkForm, sendCode, userIdByEmail, verifyCode, visitorIp } from "@/lib/signup/server";

export interface CodeFormState {
  error?: string;
  /** Set when a code went out: the form moves to the code step (a new value each time). */
  sent?: number;
  email?: string;
}

const GROUP_CODE = /^[A-Za-z0-9_-]{10,40}$/;

/** An error that keeps the form on the step it was on (e.g. a failed «send again» stays on the code step). */
function fail(prev: CodeFormState, error: string): CodeFormState {
  return { error, sent: prev.sent, email: prev.email };
}

const Details = z.object({
  name: personName,
  email: z.string().trim().toLowerCase().email("Проверьте email."),
  password: z.string().min(MIN_PASSWORD, `Пароль: минимум ${MIN_PASSWORD} символов.`).max(72, "Пароль слишком длинный."),
});

function detailsOf(formData: FormData) {
  return Details.safeParse({ name: formData.get("name"), email: formData.get("email"), password: formData.get("password") });
}

/** Whether open sign-up works right now: the owner allows it, letters can be sent, today's cap is not reached. */
async function signupAvailable(): Promise<string | null> {
  const state = await openSignupState();
  return state.open ? null : state.reason;
}

/** Step 1: name, email and password are checked, then a 6-digit code goes to the email. */
export async function startSignup(prev: CodeFormState, formData: FormData): Promise<CodeFormState> {
  const parsed = detailsOf(formData);
  if (!parsed.success) return fail(prev, parsed.error.issues[0]?.message ?? "Проверьте поля.");
  const { email } = parsed.data;

  const closed = await signupAvailable();
  if (closed) return fail(prev, closed);
  const tokenProblem = formTokenMessage(checkForm(formData.get("t"), Date.now()));
  if (tokenProblem) return fail(prev, tokenProblem);
  // A hidden field only bots fill in: they get the next step, but no letter is sent.
  if (String(formData.get("company") ?? "").trim()) return { sent: Date.now(), email };

  try {
    if (await userIdByEmail(email)) return fail(prev, "Этот email уже зарегистрирован. Войдите или восстановите пароль.");
  } catch (err) {
    console.error(err);
    return fail(prev, "Сервер не смог проверить email. Попробуйте ещё раз через минуту.");
  }
  const problem = await sendCode("signup", email, await visitorIp());
  if (problem) return fail(prev, problem);
  return { sent: Date.now(), email };
}

/** Step 2: the right code creates the account (the database checks the one-time ticket too). */
export async function finishSignup(_prev: CodeFormState, formData: FormData): Promise<CodeFormState> {
  const parsed = detailsOf(formData);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Проверьте поля." };
  const { name, email, password } = parsed.data;
  const code = cleanCode(formData.get("code"));
  if (!code) return { error: "Введите 6 цифр из письма." };
  const groupRaw = String(formData.get("group") ?? "");
  const group = GROUP_CODE.test(groupRaw) ? groupRaw : null;

  const closed = await signupAvailable();
  if (closed) return { error: closed };

  const verified = await verifyCode("signup", email, code);
  if (!verified.ok) return { error: verified.error };

  const { error } = await createAdminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { signup_ticket: verified.ticket!, display_name: name, ...(group ? { group_code: group } : {}) },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return { error: "Этот email уже зарегистрирован. Войдите." };
    if (/signup_closed/i.test(error.message)) return { error: "Регистрация сейчас закрыта." };
    console.error("open sign-up failed", error);
    return { error: "Не удалось создать аккаунт. Запросите новый код и попробуйте ещё раз." };
  }

  const supabase = await createClient();
  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
  if (loginError) redirect("/login");
  // First the short questionnaire, then the watch card the person picked there.
  redirect("/settings/about?welcome=1");
}

/** Forgotten password, step 1: a code goes to the email if it has an account (the answer is the same either way). */
export async function startReset(prev: CodeFormState, formData: FormData): Promise<CodeFormState> {
  const email = normalizeEmail(formData.get("email"));
  if (!z.string().email().safeParse(email).success) return fail(prev, "Проверьте email.");
  if (!hasAdminKey() || !mailConfigured()) return fail(prev, "Восстановление пароля пока не настроено. Напишите владельцу приложения.");
  const tokenProblem = formTokenMessage(checkForm(formData.get("t"), Date.now()));
  if (tokenProblem) return fail(prev, tokenProblem);
  if (String(formData.get("company") ?? "").trim()) return { sent: Date.now(), email };

  let userId: string | null;
  try {
    userId = await userIdByEmail(email);
  } catch (err) {
    console.error(err);
    return fail(prev, "Сервер не смог проверить email. Попробуйте ещё раз через минуту.");
  }
  if (userId) {
    const problem = await sendCode("reset", email, await visitorIp());
    if (problem) return fail(prev, problem);
  }
  return { sent: Date.now(), email };
}

/** Forgotten password, step 2: the right code sets the new password and signs the person in. */
export async function finishReset(_prev: CodeFormState, formData: FormData): Promise<CodeFormState> {
  const email = normalizeEmail(formData.get("email"));
  const password = String(formData.get("password") ?? "");
  const code = cleanCode(formData.get("code"));
  if (!code) return { error: "Введите 6 цифр из письма." };
  if (password.length < MIN_PASSWORD) return { error: `Пароль: минимум ${MIN_PASSWORD} символов.` };
  if (password.length > 72) return { error: "Пароль слишком длинный." };
  if (!hasAdminKey()) return { error: "Сервер ещё не настроен." };

  const verified = await verifyCode("reset", email, code);
  if (!verified.ok) return { error: verified.error };
  const userId = await userIdByEmail(email).catch(() => null);
  if (!userId) return { error: "Код устарел. Запросите новый." };

  const { error } = await createAdminClient().auth.admin.updateUserById(userId, { password });
  if (error) {
    console.error("password reset failed", error);
    return { error: "Не удалось сменить пароль. Попробуйте ещё раз." };
  }
  const supabase = await createClient();
  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
  if (loginError) redirect("/login?reset=1");
  redirect("/");
}
