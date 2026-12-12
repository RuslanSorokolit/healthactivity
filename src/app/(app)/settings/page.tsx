import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { hasAiKey } from "@/lib/ai/client";
import { AI_MODELS, AI_TASKS, accessOf, activeTrial, choiceLabel, dailyBudget, maxBudget, modelFor, personChoice, resolveLimit, type AiTask } from "@/lib/ai/models";
import { getAppSettings } from "@/lib/app-settings-server";
import { aiDefaultsOf } from "@/lib/app-settings";
import { formatDayRu, formatTimeIn, localDate, nowMs } from "@/lib/utils/dates";
import { garminProblemText } from "@/lib/sources/garmin/problems";
import { signOut } from "@/app/actions/auth";
import { Card, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass } from "@/components/button-class";
import { AutoRefresh } from "../today-client";
import { AiForm, DisconnectGarmin, GameSettingsForm, GarminForm, HealthForm, InviteForm, ProfileForm, RevokeInvite } from "./settings-client";
import { shareOf } from "@/lib/game/engine";
import { Bubbles, GAME_GRADIENT } from "@/components/game";
import { AppleCard, type ApplePush } from "./apple-card";
import { NotifyCard } from "./notify-client";
import { notifyOf } from "@/lib/push/prefs";
import { vapidKeys } from "@/lib/push/server";
import { AndroidCard, type AndroidPush } from "./android-card";
import { XiaomiCard, loadXiaomi } from "./xiaomi-card";
import { AvatarPhotoPicker } from "@/components/photo-picker";
import { isPhotoAvatar } from "@/lib/photos";
import { latestStoredAvatar } from "@/lib/photos-server";
import { timezoneOptions } from "@/lib/profile/timezones";
import { DEVICE_ANCHOR, DEVICE_LABELS, healthOf, isDevice } from "@/lib/profile/about";

export const metadata: Metadata = { title: "Настройки" };
// Connecting Garmin starts a 90-day backfill in the background.
export const maxDuration = 300;

export default function SettingsPage({ searchParams }: PageProps<"/settings">) {
  return (
    <>
      <PageHeader title="Настройки" />
      <Suspense fallback={<PageSkeleton />}>
        <Settings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const SYNC_STATUS: Record<string, string> = {
  running: "идёт",
  ok: "успешно",
  partial: "частично",
  error: "ошибка",
  skipped: "пропущена",
};

async function Settings({ searchParams }: { searchParams: PageProps<"/settings">["searchParams"] }) {
  const { supabase, userId, email, profile } = await requireUser();
  const sp = await searchParams;
  const since30 = new Date(nowMs() - 30 * 86_400_000).toISOString();
  const since24 = nowMs() - 24 * 3600_000;
  const [connRes, runRes, usageRes, appleRes, pushRes, groupsRes, statsRes, storedPhoto, androidRes, androidPushRes] = await Promise.all([
    supabase.from("source_connections").select("status, last_success_at, last_error, key_expires_on, backfilled_from").eq("user_id", userId).eq("source", "garmin").maybeSingle(),
    supabase.from("sync_runs").select("status, trigger, started_at, finished_at, error, stats").eq("user_id", userId).eq("source", "garmin").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("ai_usage").select("task, cost_usd, created_at").eq("user_id", userId).gte("created_at", since30),
    supabase.from("source_connections").select("status, last_success_at, last_error").eq("user_id", userId).eq("source", "apple_health").maybeSingle(),
    supabase.from("sync_runs").select("stats").eq("user_id", userId).eq("source", "apple_health").eq("trigger", "push").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    sp.welcome ? supabase.from("groups").select("name, emoji").limit(1) : Promise.resolve({ data: [] as Array<{ name: string; emoji: string }> }),
    supabase.from("player_stats").select("level").eq("user_id", userId).maybeSingle(),
    isPhotoAvatar(profile.avatar) ? Promise.resolve(profile.avatar ?? null) : latestStoredAvatar(supabase, userId),
    supabase.from("source_connections").select("status, last_success_at, last_error").eq("user_id", userId).eq("source", "health_connect").maybeSingle(),
    supabase.from("sync_runs").select("stats").eq("user_id", userId).eq("source", "health_connect").eq("trigger", "push").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const [weightRes, targetRes, { data: cycleRow }] = await Promise.all([
    supabase.from("body_measurements").select("weight_kg").eq("user_id", userId).not("weight_kg", "is", null).order("measured_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("goals").select("target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
    profile.sex !== "male" ? supabase.from("cycle_settings").select("enabled").eq("user_id", userId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const weight = {
    now: weightRes.data?.weight_kg != null ? Number(weightRes.data.weight_kg) : null,
    target: targetRes.data ? Number(targetRes.data.target_value) : null,
  };
  // Women's accounts track the cycle by default (until turned off).
  const cycleOn = cycleRow ? Boolean(cycleRow.enabled) : profile.sex === "female";
  const [pushKey, pushDevices, xiaomi] = await Promise.all([
    hasAdminKey() ? vapidKeys(createAdminClient()).then((k) => k?.publicKey ?? null, () => null) : Promise.resolve(null),
    supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", userId).then((r) => r.count ?? 0, () => 0),
    loadXiaomi(supabase, userId),
  ]);
  const level = Number(statsRes.data?.level ?? 1);
  const conn = connRes.data;
  const apple = appleRes.data;
  const appleConnected = Boolean(apple && apple.status !== "disconnected");
  const android = androidRes.data;
  const androidConnected = Boolean(android && android.status !== "disconnected");
  const androidCard = (
    <AndroidCard userId={userId} timezone={profile.timezone} conn={android} lastPush={(androidPushRes.data?.stats as AndroidPush | null) ?? null} />
  );
  const run = runRes.data;
  const connected = Boolean(conn && conn.status !== "disconnected");
  const syncing = run?.status === "running" && nowMs() - Date.parse(run.started_at) < 6 * 60_000;
  const usage = usageRes.data ?? [];
  const spent30 = usage.reduce((s, u) => s + Number(u.cost_usd), 0);
  const spent24 = usage.filter((u) => Date.parse(u.created_at) >= since24).reduce((s, u) => s + Number(u.cost_usd), 0);
  // What one call of each task costs on average (actual numbers from the last 30 days).
  const perTask = (task: string) => {
    const rows = usage.filter((u) => u.task === task);
    if (!rows.length) return null;
    const avg = rows.reduce((s, u) => s + Number(u.cost_usd), 0) / rows.length;
    return `в среднем ${avg < 0.01 ? "меньше 1 ¢" : `${(avg * 100).toFixed(1).replace(".", ",")} ¢`} за раз · ${rows.length} ${rows.length % 10 >= 2 && rows.length % 10 <= 4 && (rows.length % 100 < 12 || rows.length % 100 > 14) ? "раза" : "раз"} за 30 дней`;
  };

  let invites: Array<{ code: string; note: string | null; email: string | null; used_at: string | null; expires_at: string | null }> = [];
  if (profile.is_admin && hasAdminKey()) {
    const { data } = await createAdminClient()
      .from("invites")
      .select("code, note, email, used_at, expires_at")
      .order("created_at", { ascending: false })
      .limit(20);
    invites = data ?? [];
  }

  // What the owner gave this person (the owner himself picks per task below).
  const appSettings = profile.is_admin ? null : await getAppSettings();
  const access = accessOf(profile);
  const nowAt = nowMs();
  // After a welcome week: the model and limit the person had without it.
  const usual = { ...access, trialUntil: null };
  const myAi = appSettings
    ? {
        model: personChoice(access, aiDefaultsOf(appSettings)),
        limit: resolveLimit(profile.ai_settings, usual, aiDefaultsOf(appSettings)),
        trial: activeTrial(access, nowAt),
      }
    : { model: "off" as const, limit: 0, trial: null };

  const timezones = timezoneOptions([profile.timezone]);
  const stats = (run?.stats ?? {}) as { days?: number; nights?: number; activities?: number; warnings?: string[] };

  const garminCard = (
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
              {conn!.last_success_at && <p className="text-ink-2">Последняя загрузка: {formatDayRu(localDate(profile.timezone, new Date(conn!.last_success_at)))}, {formatTimeIn(profile.timezone, conn!.last_success_at)}</p>}
              {conn!.key_expires_on && <p className="text-ink-2">Ключ действует до {formatDayRu(conn!.key_expires_on, { year: true })}</p>}
              {run && (
                <p className="text-ink-2">
                  Синхронизация {formatTimeIn(profile.timezone, run.started_at)}: {SYNC_STATUS[run.status] ?? run.status}
                  {run.status !== "running" && stats.days != null && <> · дни: {stats.days}, ночи: {stats.nights ?? 0}, тренировки: {stats.activities ?? 0}</>}
                </p>
              )}
              {syncing && <Notice tone="info">Загружаю историю… Страница обновится сама.</Notice>}
              {conn!.last_error && !syncing && <Notice tone={conn!.status === "active" ? "warn" : "error"}>{garminProblemText(conn!.last_error)}</Notice>}
            </div>
          ) : appleConnected || androidConnected ? (
            <p className="mb-3 text-sm text-ink-2">Если у вас ещё и часы Garmin, их можно подключить здесь же.</p>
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
          {(appleConnected || androidConnected) && !connected ? (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-accent-ink">Подключить Garmin</summary>
              <ol className="mb-3 mt-2 list-decimal space-y-1 pl-5">
                <li>
                  Откройте{" "}
                  <a href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noreferrer" className="font-medium text-accent-ink underline">
                    страницу ключей Garmin Connect
                  </a>
                  , создайте ключ на 1 год и скопируйте его.
                </li>
                <li>Вставьте ключ в поле ниже и нажмите «Подключить Garmin».</li>
              </ol>
              <GarminForm connected={false} />
            </details>
          ) : (
            <GarminForm connected={connected} />
          )}
          {connected && (
            <div className="mt-4 border-t border-line pt-4">
              <DisconnectGarmin />
            </div>
          )}
        </Card>
  );
  const appleCard = (
    <AppleCard
      userId={userId}
      timezone={profile.timezone}
      conn={apple}
      lastPush={appleConnected || (!connected && !androidConnected) ? ((pushRes.data?.stats as ApplePush | null) ?? null) : null}
    />
  );
  // Welcome after sign-up: the next step depends on the watch named in the questionnaire.
  const device = isDevice(profile.device) ? profile.device : null;
  const anchor = device ? DEVICE_ANCHOR[device] : null;
  const welcomeText =
    device && anchor
      ? `Остался один шаг: подключите ${DEVICE_LABELS[device].title} — пошаговая инструкция в карточке ниже. А ещё добавьте своё фото, чтобы друзья видели вас в рейтинге.`
      : device === "other"
        ? "Остался один шаг: подключите часы. Если они пишут данные в «Здоровье» на iPhone, подойдёт карточка Apple Watch, если в Health Connect на Android — карточка «Android-часы». А ещё добавьте своё фото."
        : device === "none"
          ? "Без часов тоже можно: фотографируйте еду, отмечайте вес и самочувствие. Часы можно подключить здесь в любой момент. А ещё добавьте своё фото, чтобы друзья видели вас в рейтинге."
          : "Остался один шаг: подключите часы ниже. Подойдут Apple Watch (есть бесплатный способ), Garmin или часы на Android. А ещё добавьте своё фото, чтобы друзья видели вас в рейтинге.";
  const allLinks = [
    { key: "apple", href: "#apple", label: "У меня Apple Watch" },
    { key: "garmin", href: "#garmin", label: "У меня Garmin" },
    { key: "android", href: "#android", label: "У меня часы на Android" },
  ];
  const welcomeLinks = [
    ...(!profile.onboarded_at ? [{ href: "/settings/about?welcome=1", label: "📝 Анкета о себе" }] : []),
    ...(anchor ? allLinks.filter((l) => l.key === anchor).map((l) => ({ ...l, label: `Подключить ${DEVICE_LABELS[device!].title}` })) : device === "none" ? [] : allLinks),
    { href: "#photo", label: "📸 Моё фото" },
  ];
  // Connected watches first, then the one the person named in the questionnaire, then the rest.
  const rank = (key: string, on: boolean) => (on ? 0 : key === profile.device ? 1 : 2);
  const deviceCards = [
    { key: "apple", on: appleConnected, el: appleCard },
    { key: "garmin", on: connected, el: garminCard },
    { key: "android", on: androidConnected, el: androidCard },
  ].sort((a, b) => rank(a.key, a.on) - rank(b.key, b.on));

  return (
    // Laptops: cards flow into two balanced columns.
    <div className="space-y-4 lg:columns-2 lg:gap-5 lg:space-y-0 lg:[&>*]:mb-5 [&>*]:break-inside-avoid">
      {syncing && <AutoRefresh />}
      {sp.welcome && !connected && !appleConnected && !androidConnected && (
        <section className="relative overflow-hidden rounded-3xl p-5 text-white shadow-lg shadow-accent/20 lg:[column-span:all]" style={{ background: GAME_GRADIENT }}>
          <Bubbles />
          <div className="relative">
            <h2 className="text-xl font-bold">Добро пожаловать, {profile.display_name}! 🎉</h2>
            {(groupsRes.data ?? [])[0] && (
              <p className="mt-1 text-sm text-white/90">
                Вы уже в группе {(groupsRes.data ?? [])[0].emoji} «{(groupsRes.data ?? [])[0].name}».
              </p>
            )}
            <p className="mt-2 text-sm text-white/90">{welcomeText}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {welcomeLinks.map((l, i) => (
                <a key={l.href} href={l.href} className={i === 0 ? "rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-[#3b4fd8]" : "rounded-full bg-white/20 px-3 py-1.5 text-sm font-semibold"}>
                  {l.label}
                </a>
              ))}
            </div>
          </div>
        </section>
      )}
      {deviceCards.map((c) => (
        <Fragment key={c.key}>{c.el}</Fragment>
      ))}

      <XiaomiCard data={xiaomi} timezone={profile.timezone} />

      <Card title="Уведомления" className="scroll-mt-4">
        <div id="notify" />
        <NotifyCard publicKey={pushKey} prefs={notifyOf((profile as { notify?: unknown }).notify)} devices={pushDevices} />
      </Card>

      <Card
        title="Профиль"
        className="scroll-mt-4"
        action={
          <Link href="/settings/about" className="shrink-0 pt-0.5 text-sm font-semibold text-accent-ink">
            Анкета →
          </Link>
        }
      >
        <div id="profile" />
        <p className="mb-3 text-sm text-ink-2">
          Возраст, пол, рост, вес, цель и активность нужны для калорий, пульсовых зон, возраста тела и советов. Историю веса и фото «до и после» смотрите на странице{" "}
          <Link href="/body" className="text-accent-ink underline">
            «Вес»
          </Link>
          .
        </p>
        <ProfileForm profile={profile} weight={weight} timezones={timezones} />
      </Card>

      <Card title="Здоровье и особенности" className="scroll-mt-4">
        <div id="health" />
        <p className="mb-3 text-sm text-ink-2">Травмы, болезни, лекарства, аллергии и ограничения в еде. Советы, план и подсказки к еде будут их учитывать.</p>
        <HealthForm health={healthOf(profile.health)} />
      </Card>

      {profile.sex !== "male" && (
        <Card title="Женское здоровье" className="scroll-mt-4">
          <div id="cycle" />
          <p className="text-sm text-ink-2">
            {cycleOn
              ? "Учёт цикла включён: советы по тренировкам, питанию и восстановлению учитывают фазу. Даты, длину цикла и контрацепцию можно поправить в календаре цикла."
              : profile.sex === "female"
                ? "Учёт цикла выключен. Его можно снова включить в календаре цикла."
                : "Если вы женщина, укажите пол «Женский» в профиле выше: тогда приложение само начнёт учитывать цикл."}{" "}
            Видно только вам.
          </p>
          <Link href="/cycle" className={`${buttonClass("secondary")} mt-3 min-h-10 px-4 text-sm`}>
            {cycleOn || profile.sex === "female" ? "Открыть календарь цикла" : "Настроить учёт цикла"}
          </Link>
        </Card>
      )}

      <Card title="Фото и приватность" className="scroll-mt-4">
        <AvatarPhotoPicker userId={userId} name={profile.display_name} avatar={profile.avatar ?? null} level={level} />
        <div className="my-4 border-t border-line" />
        <GameSettingsForm
          userId={userId}
          photoAvatar={storedPhoto}
          avatar={profile.avatar ?? null}
          initial={profile.display_name.slice(0, 1).toUpperCase() || "?"}
          share={shareOf(profile.share)}
        />
      </Card>

      {profile.is_admin && (
        <Card title="Владелец приложения" className="scroll-mt-4">
          <div id="owner" />
          <p className="mb-3 text-sm text-ink-2">
            Все люди, их модели Claude и расходы, модель для новых людей, общий лимит и регистрация без приглашения.
          </p>
          <Link href="/settings/owner" className={`${buttonClass("secondary")} min-h-10 px-4 text-sm`}>
            Открыть раздел владельца
          </Link>
        </Card>
      )}

      <Card title="Claude" className="scroll-mt-4">
        <div id="claude" />
        {!hasAiKey() && <div className="mb-3"><Notice tone="warn">Ключ Claude API не найден на сервере (ANTHROPIC_API_KEY в Vercel).</Notice></div>}
        {profile.is_admin ? (
          <>
            <p className="mb-3 text-sm text-ink-2">
              Потрачено за сутки ${spent24.toFixed(2)}, за 30 дней ${spent30.toFixed(2)}. Цены за миллион токенов: ввод / вывод. При перегрузке модели Claude API может временно ответить резервной моделью.
            </p>
            <AiForm
              models={Object.entries(AI_MODELS).map(([id, m]) => ({ id, label: m.label, price: `$${m.input} / $${m.output}` }))}
              tasks={(Object.keys(AI_TASKS) as AiTask[]).filter((t) => t !== "chat").map((t) => ({ id: t, label: AI_TASKS[t], hint: perTask(t) }))}
              current={Object.fromEntries((Object.keys(AI_TASKS) as AiTask[]).map((t) => [t, modelFor(profile.ai_settings, t)]))}
              budget={dailyBudget(profile.ai_settings, profile.is_admin)}
              maxBudget={maxBudget(profile.is_admin)}
            />
            <p className="mt-3 text-sm text-ink-2">
              Это ваши модели. Модели других людей —{" "}
              <Link href="/settings/owner" className="font-medium text-accent-ink underline">
                в разделе владельца
              </Link>
              .
            </p>
          </>
        ) : (
          <div className="space-y-2 text-sm">
            <p>
              {myAi.model === "off" ? (
                <>Claude для вашего аккаунта выключен: советы дня, разбор еды и планы не составляются. Данные часов, очки и графики работают.</>
              ) : myAi.trial ? (
                <>
                  🎁 У вас пробная неделя до {formatDayRu(localDate(profile.timezone, new Date(myAi.trial.until)))}: советы, разбор еды и планы составляет{" "}
                  <b>{AI_MODELS[myAi.trial.model].label}</b>
                  {myAi.trial.limitUsd != null ? `, лимит — $${myAi.trial.limitUsd} в сутки` : ""}. Потом включится {choiceLabel(myAi.model)}, лимит — ${myAi.limit} в сутки.
                </>
              ) : (
                <>
                  Советы, разбор еды и планы составляет <b>{choiceLabel(myAi.model)}</b>. Лимит — ${myAi.limit} в сутки.
                </>
              )}
            </p>
            <p className="text-ink-2">
              Потрачено за сутки ${spent24.toFixed(2)}, за 30 дней ${spent30.toFixed(2)}. Модель и лимит назначает владелец приложения.
            </p>
          </div>
        )}
      </Card>

      {profile.is_admin && (
        <Card title="Приглашения" className="scroll-mt-4">
          <div id="invites" />
          <p className="mb-3 text-sm text-ink-2">
            Личная ссылка: человек регистрируется по ней без кода из почты. Создайте ссылку и отправьте её в мессенджере.
          </p>
          <InviteForm />
          {invites.length > 0 && (
            <ul className="mt-4 divide-y divide-line text-sm">
              {invites.map((i) => (
                <li key={i.code} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">
                    {i.note || i.email || "Без подписи"}
                    <span className="ml-2 text-ink-2">
                      {i.used_at ? "использовано" : i.expires_at && Date.parse(i.expires_at) < nowMs() ? "истекло" : `до ${formatDayRu(localDate(profile.timezone, new Date(i.expires_at!)))}`}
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
