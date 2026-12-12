import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { getAppSettings } from "@/lib/app-settings-server";
import { mailConfigured } from "@/lib/mail";
import { pageAll } from "@/lib/data/days";
import { AI_MODELS, MONTHLY_PER_PERSON_USD, accessOf, activeTrial, appDailyLimit, isAiChoice, isAiModel, type AccessColumns, type AiModel, type AiTrial } from "@/lib/ai/models";
import { summarizeUsage, spendOf, usd, type UsageRow } from "@/lib/owner/usage";
import { openSignupsToday } from "@/lib/signup/server";
import { formatDayRu, localDate, nowMs, plural } from "@/lib/utils/dates";
import { Card, Notice, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { Avatar } from "@/components/game";
import { AiDefaultsForm, BlockButton, PersonForm, SignupSettingsForm, TrialButton, TrialSettingsForm } from "./owner-client";

export const metadata: Metadata = { title: "Владелец" };

export default function OwnerPage() {
  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/settings" className="inline-flex items-center gap-1 text-accent-ink">
            <ChevronLeft aria-hidden className="size-4" />
            Настройки
          </Link>
        }
        title="Владелец"
        subtitle="Люди, модели Claude, расходы и регистрация. Этот раздел видите только вы."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Owner />
      </Suspense>
    </>
  );
}

const JOINED: Record<string, string> = { invite: "по приглашению", group: "по ссылке группы", open: "самостоятельно, по коду из почты" };

interface Person {
  id: string;
  name: string;
  avatar: string | null;
  isAdmin: boolean;
  aiModel: string | null;
  aiLimit: number | null;
  joinedVia: string | null;
  email: string;
  createdAt: string | null;
  lastSignIn: string | null;
  blocked: boolean;
  /** Welcome week that is on now. */
  trial: AiTrial | null;
  /** When a past welcome week ended. */
  trialEnded: string | null;
}

async function Owner() {
  const { userId, profile } = await requireUser();
  if (!profile.is_admin) redirect("/settings");
  if (!hasAdminKey()) return <Notice tone="error">Сервер ещё не настроен: нет SUPABASE_SECRET_KEY.</Notice>;

  const admin = createAdminClient();
  const now = nowMs();
  const since30 = new Date(now - 30 * 86_400_000).toISOString();
  const since24 = new Date(now - 86_400_000).toISOString();
  const [settings, users, profiles, usage, codes24, signups24] = await Promise.all([
    getAppSettings(admin),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    admin.from("profiles").select("*"),
    pageAll<UsageRow>("ai_usage", (a, b) => admin.from("ai_usage").select("user_id, cost_usd, created_at, model").gte("created_at", since30).order("created_at").range(a, b)),
    admin.from("email_codes").select("id", { count: "exact", head: true }).gte("created_at", since24).then((r) => r.count ?? 0, () => 0),
    openSignupsToday().catch(() => 0),
  ]);

  const authById = new Map((users.data?.users ?? []).map((u) => [u.id, u]));
  const people: Person[] = ((profiles.data ?? []) as Array<Record<string, unknown>>).map((p) => {
    const u = authById.get(p.id as string);
    const banned = u?.banned_until ? Date.parse(u.banned_until) > now : false;
    const trial = activeTrial(accessOf(p as AccessColumns), now);
    const trialUntil = (p.ai_trial_until as string | null) ?? null;
    return {
      id: p.id as string,
      name: (p.display_name as string) || "Без имени",
      avatar: (p.avatar as string | null) ?? null,
      isAdmin: p.is_admin === true,
      aiModel: (p.ai_model as string | null) ?? null,
      aiLimit: p.ai_limit_usd != null ? Number(p.ai_limit_usd) : null,
      joinedVia: (p.joined_via as string | null) ?? null,
      email: u?.email ?? "",
      createdAt: u?.created_at ?? (p.created_at as string | null) ?? null,
      lastSignIn: u?.last_sign_in_at ?? null,
      blocked: banned,
      trial,
      trialEnded: !trial && trialUntil && Date.parse(trialUntil) <= now ? trialUntil : null,
    };
  });
  // Newest first, the owner on top.
  people.sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  const spend = summarizeUsage(usage, now);
  const appLimit = appDailyLimit(undefined, settings.appDailyLimitUsd);
  const day = (iso: string | null) => (iso ? formatDayRu(localDate(profile.timezone, new Date(iso))) : "—");
  const defaultShort = settings.defaultModel === "off" ? "без Claude" : AI_MODELS[settings.defaultModel].short;
  const models = (Object.keys(AI_MODELS) as AiModel[]).map((id) => ({
    id,
    label: AI_MODELS[id].label,
    price: `$${AI_MODELS[id].input} / $${AI_MODELS[id].output} за 1 млн токенов`,
    month: `≈ $${MONTHLY_PER_PERSON_USD[id]} в месяц на активного человека`,
  }));
  const modelSplit = [...spend.byModel.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const mail = mailConfigured();
  const t = settings.trial;
  const onTrial = people.filter((p) => p.trial);
  const trialWhat = `${AI_MODELS[t.model].short}${t.limitUsd != null ? ` и $${t.limitUsd} в сутки` : ""} на ${t.days} ${plural(t.days, ["день", "дня", "дней"])}`;

  return (
    <div className="space-y-4 lg:columns-2 lg:gap-5 lg:space-y-0 lg:[&>*]:mb-5 [&>*]:break-inside-avoid">
      <Card title="Расходы на Claude">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="За сутки" value={usd(spend.app.day)} hint={`лимит ${usd(appLimit)}`} />
          <Stat label="За 7 дней" value={usd(spend.app.week)} />
          <Stat label="За 30 дней" value={usd(spend.app.month)} />
        </div>
        <p className="mt-3 text-sm text-ink-2">
          Запросов к Claude за 30 дней: {spend.app.calls}.
          {modelSplit.length > 0 && (
            <> По моделям: {modelSplit.map(([m, v]) => `${isAiModel(m) ? AI_MODELS[m].short : m} ${usd(v)}`).join(", ")}.</>
          )}
        </p>
        {spend.app.day >= appLimit * 0.8 && (
          <div className="mt-3">
            <Notice tone="warn">За сутки потрачено больше 80% общего лимита. Когда он закончится, советы и разбор еды у всех остановятся до следующих суток.</Notice>
          </div>
        )}
      </Card>

      <Card title="Регистрация" className="scroll-mt-4">
        <div id="signup" />
        <div className="mb-3">
          {!mail ? (
            <Notice tone="warn">
              Почта не подключена, поэтому регистрация пока только по приглашениям: приложению нечем отправить код. Как подключить — ниже.
            </Notice>
          ) : settings.signupOpen ? (
            <Notice tone="ok">
              Открыта: любой может зарегистрироваться, подтвердив почту 6-значным кодом. За сутки новых: {signups24} из {settings.signupDailyCap}, писем с кодами: {codes24}.
            </Notice>
          ) : (
            <Notice tone="info">Закрыта: новые люди только по вашим приглашениям.</Notice>
          )}
        </div>
        <SignupSettingsForm open={settings.signupOpen} cap={settings.signupDailyCap} />
        <details className="mt-4 rounded-2xl border border-line bg-surface-2 px-3.5 py-3 text-sm" open={!mail}>
          <summary className="cursor-pointer font-semibold">Как подключить почту (бесплатно, через Gmail)</summary>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink-2">
            <li>Лучше завести отдельный Gmail для приложения (например, «Health App»): его адрес увидят все, кто регистрируется.</li>
            <li>
              В этом Gmail откройте <b>myaccount.google.com</b> → «Безопасность» → включите «Двухэтапную аутентификацию».
            </li>
            <li>
              Затем откройте <b>myaccount.google.com/apppasswords</b>, введите название «Health» и нажмите «Создать». Скопируйте пароль из 16 букв.
            </li>
            <li>
              В Vercel: проект <b>health-activities</b> → Settings → Environment Variables. Добавьте <b>SMTP_USER</b> = адрес этого Gmail и <b>SMTP_PASS</b> = пароль из 16 букв.
            </li>
            <li>Vercel → Deployments → у верхней строки «⋯» → Redeploy. Через пару минут здесь появится «Открыта».</li>
          </ol>
          <p className="mt-2 text-ink-3">Gmail отправляет до 500 писем в сутки, приложение само ограничивает их 200 в сутки.</p>
        </details>
        <p className="mt-3 text-sm text-ink-2">
          Личные ссылки-приглашения по-прежнему работают:{" "}
          <Link href="/settings#invites" className="font-medium text-accent-ink underline">
            создать приглашение
          </Link>
          .
        </p>
      </Card>

      <Card title="Claude для новых людей">
        <p className="mb-3 text-sm text-ink-2">
          Эту модель и лимит получают все новые люди и все, у кого в списке ниже стоит «как у новых». Вам и тем, кому вы выбрали модель сами, это не меняет ничего.
        </p>
        <AiDefaultsForm models={models} model={settings.defaultModel} limit={settings.defaultLimitUsd} appLimit={settings.appDailyLimitUsd} appLimitShown={appLimit} />
      </Card>

      <Card title="Пробная неделя" className="scroll-mt-4">
        <div id="trial" />
        <p className="mb-3 text-sm text-ink-2">
          {t.slots > 0 ? (
            <>
              Следующие <b>{t.slots}</b> {plural(t.slots, ["человек", "человека", "человек"])}, которые зарегистрируются по вашим ссылкам, получат <b>{trialWhat}</b>.
            </>
          ) : (
            <>Сейчас новые люди сразу получают модель для новых. Чтобы дать им пробную неделю, укажите, скольким новым людям её дать.</>
          )}{" "}
          Когда неделя закончится, у человека сама включится его обычная модель: {defaultShort}, ${settings.defaultLimitUsd} в сутки, если вы не выбрали ему другую.
        </p>
        {onTrial.length > 0 && (
          <p className="mb-3 text-sm">
            Сейчас на пробной неделе: {onTrial.map((p) => `${p.name} (до ${day(p.trial!.until)})`).join(", ")}.
          </p>
        )}
        <TrialSettingsForm
          models={models.map((m) => ({ id: m.id, label: AI_MODELS[m.id].short }))}
          model={t.model}
          limit={t.limitUsd}
          days={t.days}
          slots={t.slots}
        />
        <p className="mt-3 text-xs text-ink-2">Пробную неделю можно дать и тому, кто уже зарегистрирован: кнопка «Дать пробную неделю» у человека в списке ниже.</p>
      </Card>

      <Card title={`Люди · ${people.length}`}>
        <ul className="divide-y divide-line">
          {people.map((p) => {
            const s = spendOf(spend.people, p.id);
            const own = p.id === userId;
            return (
              <li key={p.id} className="py-3.5 first:pt-0 last:pb-0">
                <div className="flex items-start gap-3">
                  <Avatar id={p.id} name={p.name} avatar={p.avatar} size={40} badge={false} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold">{p.name}</span>
                      {own && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent-ink">вы, владелец</span>}
                      {p.blocked && <span className="rounded-full bg-critical/15 px-2 py-0.5 text-xs font-semibold text-critical-ink">вход заблокирован</span>}
                    </div>
                    <div className="truncate text-sm text-ink-2">{p.email}</div>
                    <div className="mt-0.5 text-xs text-ink-3">
                      с {day(p.createdAt)}
                      {p.joinedVia && JOINED[p.joinedVia] ? ` · ${JOINED[p.joinedVia]}` : ""} · последний вход {day(p.lastSignIn)}
                    </div>
                    <div className="mt-1 text-sm">
                      Claude: сутки <b>{usd(s.day)}</b> · 30 дней <b>{usd(s.month)}</b> · запросов {s.calls}
                    </div>
                    {p.trial && (
                      <div className="mt-1.5 inline-flex rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-semibold text-accent-ink">
                        Пробная неделя до {day(p.trial.until)}: {AI_MODELS[p.trial.model].short}
                        {p.trial.limitUsd != null ? `, $${p.trial.limitUsd} в сутки` : ""}
                      </div>
                    )}
                    {p.trialEnded && <div className="mt-0.5 text-xs text-ink-3">Пробная неделя закончилась {day(p.trialEnded)}</div>}
                  </div>
                </div>
                {own ? (
                  <p className="mt-2 text-sm text-ink-2">
                    Свои модели по задачам и лимит вы выбираете в{" "}
                    <Link href="/settings#claude" className="font-medium text-accent-ink underline">
                      карточке Claude
                    </Link>
                    .
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    <PersonForm
                      userId={p.id}
                      model={isAiChoice(p.aiModel) ? p.aiModel : "default"}
                      limit={p.aiLimit}
                      defaultLabel={`Как у новых: ${defaultShort}`}
                      defaultLimit={settings.defaultLimitUsd}
                      models={models.map((m) => ({ id: m.id, label: AI_MODELS[m.id].short }))}
                      caption={p.trial ? "После пробной недели:" : undefined}
                    />
                    {!p.blocked && (
                      <TrialButton userId={p.id} on={p.trial != null} label={p.trial ? "Закончить пробную неделю сейчас" : `Дать пробную неделю: ${trialWhat}`} />
                    )}
                    <BlockButton userId={p.id} blocked={p.blocked} name={p.name} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
