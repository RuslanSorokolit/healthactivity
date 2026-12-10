import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { hasAiKey } from "@/lib/ai/client";
import { AI_MODELS, AI_TASKS, dailyBudget, modelFor, type AiTask } from "@/lib/ai/models";
import { formatDayRu, formatTimeIn, nowMs } from "@/lib/utils/dates";
import { signOut } from "@/app/actions/auth";
import { Card, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { AutoRefresh } from "../today-client";
import { AiForm, DisconnectGarmin, GameSettingsForm, GarminForm, InviteForm, ProfileForm, RevokeInvite } from "./settings-client";
import { shareOf } from "@/lib/game/engine";

export const metadata: Metadata = { title: "Настройки" };
// Connecting Garmin starts a 90-day backfill in the background.
export const maxDuration = 300;

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Настройки" />
      <Suspense fallback={<PageSkeleton />}>
        <Settings />
      </Suspense>
    </>
  );
}

const COMMON_TZ = [
  "Asia/Kuala_Lumpur", "Asia/Singapore", "Asia/Bangkok", "Asia/Jakarta", "Asia/Dubai", "Asia/Tbilisi",
  "Asia/Almaty", "Asia/Tokyo", "Europe/Moscow", "Europe/Kyiv", "Europe/Minsk", "Europe/Istanbul",
  "Europe/Berlin", "Europe/London", "America/New_York", "America/Los_Angeles", "UTC",
];

const SYNC_STATUS: Record<string, string> = {
  running: "идёт",
  ok: "успешно",
  partial: "частично",
  error: "ошибка",
  skipped: "пропущена",
};

async function Settings() {
  const { supabase, userId, email, profile } = await requireUser();
  const since30 = new Date(nowMs() - 30 * 86_400_000).toISOString();
  const since24 = nowMs() - 24 * 3600_000;
  const [connRes, runRes, usageRes] = await Promise.all([
    supabase.from("source_connections").select("status, last_success_at, last_error, key_expires_on, backfilled_from").eq("user_id", userId).eq("source", "garmin").maybeSingle(),
    supabase.from("sync_runs").select("status, trigger, started_at, finished_at, error, stats").eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("ai_usage").select("cost_usd, created_at").eq("user_id", userId).gte("created_at", since30),
  ]);
  const conn = connRes.data;
  const run = runRes.data;
  const connected = Boolean(conn && conn.status !== "disconnected");
  const syncing = run?.status === "running" && nowMs() - Date.parse(run.started_at) < 6 * 60_000;
  const usage = usageRes.data ?? [];
  const spent30 = usage.reduce((s, u) => s + Number(u.cost_usd), 0);
  const spent24 = usage.filter((u) => Date.parse(u.created_at) >= since24).reduce((s, u) => s + Number(u.cost_usd), 0);

  let invites: Array<{ code: string; note: string | null; email: string | null; used_at: string | null; expires_at: string | null }> = [];
  if (profile.is_admin && hasAdminKey()) {
    const { data } = await createAdminClient()
      .from("invites")
      .select("code, note, email, used_at, expires_at")
      .order("created_at", { ascending: false })
      .limit(20);
    invites = data ?? [];
  }

  const timezones = COMMON_TZ.includes(profile.timezone) ? COMMON_TZ : [profile.timezone, ...COMMON_TZ];
  const stats = (run?.stats ?? {}) as { days?: number; nights?: number; activities?: number; warnings?: string[] };

  return (
    <div className="space-y-4">
      {syncing && <AutoRefresh />}
      <Card title="Garmin" className="scroll-mt-4">
        <div id="garmin" />
        {connected ? (
          <div className="mb-4 space-y-1 text-sm">
            <p>
              Статус:{" "}
              <span className="font-medium">
                {conn!.status === "active" ? "подключено" : conn!.status === "expired" ? "ключ не действует" : "ошибка"}
              </span>
            </p>
            {conn!.last_success_at && <p className="text-ink-2">Последняя загрузка: {formatDayRu(conn!.last_success_at.slice(0, 10))}, {formatTimeIn(profile.timezone, conn!.last_success_at)}</p>}
            {conn!.key_expires_on && <p className="text-ink-2">Ключ действует до {formatDayRu(conn!.key_expires_on)}</p>}
            {run && (
              <p className="text-ink-2">
                Синхронизация {formatTimeIn(profile.timezone, run.started_at)}: {SYNC_STATUS[run.status] ?? run.status}
                {run.status !== "running" && stats.days != null && <> · дней {stats.days}, ночей {stats.nights ?? 0}, тренировок {stats.activities ?? 0}</>}
              </p>
            )}
            {syncing && <Notice tone="info">Загружаю историю… Страница обновится сама.</Notice>}
            {conn!.last_error && !syncing && <Notice tone={conn!.status === "active" ? "warn" : "error"}>{conn!.last_error}</Notice>}
          </div>
        ) : (
          <div className="mb-4 space-y-2 text-sm">
            <p>Как получить ключ (нужно один раз):</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Откройте{" "}
                <a href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noreferrer" className="font-medium text-accent-ink underline">
                  страницу ключей Garmin Connect
                </a>{" "}
                и войдите в свой аккаунт Garmin.
              </li>
              <li>Создайте новый ключ и выберите самый долгий срок (1 год).</li>
              <li>Скопируйте ключ: Garmin показывает его только один раз.</li>
              <li>Вставьте его в поле ниже и нажмите «Подключить Garmin».</li>
            </ol>
            <p className="text-ink-2">Ключ хранится зашифрованным, его видит только сервер приложения. После подключения загрузится история за 90 дней.</p>
          </div>
        )}
        <GarminForm connected={connected} />
        {connected && (
          <div className="mt-4 border-t border-line pt-4">
            <DisconnectGarmin />
          </div>
        )}
      </Card>

      <Card title="Профиль">
        <p className="mb-3 text-sm text-ink-2">Возраст, пол и рост нужны для пульсовых зон и расчёта калорий.</p>
        <ProfileForm profile={profile} timezones={timezones} />
      </Card>

      <Card title="Игра и приватность">
        <GameSettingsForm
          avatar={profile.avatar ?? null}
          initial={profile.display_name.slice(0, 1).toUpperCase() || "?"}
          share={shareOf(profile.share)}
        />
      </Card>

      <Card title="Claude">
        {!hasAiKey() && <div className="mb-3"><Notice tone="warn">Ключ Claude API не найден на сервере (ANTHROPIC_API_KEY в Vercel).</Notice></div>}
        <p className="mb-3 text-sm text-ink-2">
          Потрачено за сутки ${spent24.toFixed(2)}, за 30 дней ${spent30.toFixed(2)}. Цены за миллион токенов: ввод / вывод. При перегрузке модели Claude API может временно ответить резервной моделью.
        </p>
        <AiForm
          models={Object.entries(AI_MODELS).map(([id, m]) => ({ id, label: m.label, price: `$${m.input} / $${m.output}` }))}
          tasks={(Object.keys(AI_TASKS) as AiTask[]).filter((t) => t === "daily" || t === "food").map((t) => ({ id: t, label: AI_TASKS[t] }))}
          current={{ daily: modelFor(profile.ai_settings, "daily"), food: modelFor(profile.ai_settings, "food") }}
          budget={dailyBudget(profile.ai_settings)}
        />
      </Card>

      {profile.is_admin && (
        <Card title="Приглашения">
          <p className="mb-3 text-sm text-ink-2">Зарегистрироваться можно только по ссылке. Создайте ссылку и отправьте её человеку в мессенджере.</p>
          <InviteForm />
          {invites.length > 0 && (
            <ul className="mt-4 divide-y divide-line text-sm">
              {invites.map((i) => (
                <li key={i.code} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">
                    {i.note || i.email || "Без подписи"}
                    <span className="ml-2 text-ink-2">
                      {i.used_at ? "использовано" : i.expires_at && Date.parse(i.expires_at) < nowMs() ? "истекло" : `до ${formatDayRu(i.expires_at!.slice(0, 10))}`}
                    </span>
                  </span>
                  {!i.used_at && <RevokeInvite code={i.code} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="Аккаунт">
        <p className="mb-3 text-sm text-ink-2">{email}</p>
        <form action={signOut}>
          <SubmitButton variant="secondary" pendingText="Выходим…">
            Выйти
          </SubmitButton>
        </form>
      </Card>
    </div>
  );
}
