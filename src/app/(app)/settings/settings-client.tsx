"use client";

import { useActionState, useState, useTransition } from "react";
import { Avatar } from "@/components/game";
import { Check, Copy } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { connectAndroid, connectApple, connectGarmin, createInvite, disconnectAndroid, disconnectApple, disconnectGarmin, revokeInvite, updateAiSettings, updateGameSettings, updateProfile } from "@/app/actions/settings";
import { AVATAR_CHOICES } from "@/lib/game/labels";
import { SubmitButton, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { GOAL_LABELS, PLAN_GOALS } from "@/lib/plan/types";
import { ACTIVITY_LABELS, ACTIVITY_LEVELS, DEVICES, DEVICE_LABELS, TRAINING_FREQS, TRAINING_LABELS, type HealthNotes } from "@/lib/profile/about";
import { saveHealth } from "@/app/actions/about";
import { HealthFields } from "@/components/health-fields";

function Result({ state }: { state: FormState }) {
  if (state.error) return <Notice tone="error">{state.error}</Notice>;
  if (state.ok) return <Notice tone="ok">{state.ok}</Notice>;
  return null;
}

export function GarminForm({ connected }: { connected: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(connectGarmin, {});
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">{connected ? "Новый ключ Garmin (если старый истёк)" : "Ключ Garmin"}</span>
        <input className="field font-mono" name="api_key" type="password" autoComplete="off" spellCheck={false} required placeholder="Вставьте ключ сюда" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">До какого числа действует ключ (необязательно, чтобы напомнить заранее)</span>
        <input className="field" name="expires_on" type="date" />
      </label>
      <Result state={state} />
      <SubmitButton pendingText="Проверяю ключ…">{connected ? "Заменить ключ" : "Подключить Garmin"}</SubmitButton>
    </form>
  );
}

export function DisconnectGarmin() {
  const [state, action] = useActionState<FormState, FormData>(disconnectGarmin, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm("Отключить Garmin и удалить ключ? Уже загруженные данные останутся.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <Result state={state} />
      <SubmitButton variant="danger" pendingText="Отключаю…">
        Отключить Garmin
      </SubmitButton>
    </form>
  );
}

export function AppleConnectButton({ rotate = false }: { rotate?: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(connectApple, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (rotate && !confirm("Создать новую ссылку? Старая перестанет работать, её нужно будет заменить в команде Health Sync или в Health Auto Export.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <Result state={state} />
      <SubmitButton variant={rotate ? "ghost" : "primary"} pendingText="Создаю ссылку…" className={rotate ? "min-h-9 px-0 text-sm" : undefined}>
        {rotate ? "Создать новую ссылку" : "Получить мою ссылку"}
      </SubmitButton>
    </form>
  );
}

export function DisconnectApple() {
  const [state, action] = useActionState<FormState, FormData>(disconnectApple, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm("Отключить Apple Watch? Ссылка перестанет принимать данные, загруженное останется.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <Result state={state} />
      <SubmitButton variant="danger" pendingText="Отключаю…">
        Отключить Apple Watch
      </SubmitButton>
    </form>
  );
}

export function AndroidConnectButton({ rotate = false }: { rotate?: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(connectAndroid, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (rotate && !confirm("Создать новую ссылку? Старая перестанет работать, её нужно будет заменить в HC Webhook.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <Result state={state} />
      <SubmitButton variant={rotate ? "ghost" : "primary"} pendingText="Создаю ссылку…" className={rotate ? "min-h-9 px-0 text-sm" : undefined}>
        {rotate ? "Создать новую ссылку" : "Получить мою ссылку"}
      </SubmitButton>
    </form>
  );
}

export function DisconnectAndroid() {
  const [state, action] = useActionState<FormState, FormData>(disconnectAndroid, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm("Отключить Android-часы? Ссылка перестанет принимать данные, загруженное останется.")) e.preventDefault();
      }}
      className="space-y-2"
    >
      <Result state={state} />
      <SubmitButton variant="danger" pendingText="Отключаю…">
        Отключить Android-часы
      </SubmitButton>
    </form>
  );
}

/** Two or three versions of the same instructions (e.g. for an iPhone in Russian or Ukrainian). */
export function LangTabs({ tabs }: { tabs: Array<{ label: string; content: React.ReactNode }> }) {
  const [active, setActive] = useState(0);
  return (
    <div className="mt-3">
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((tab, i) => (
          <button
            key={tab.label}
            type="button"
            role="tab"
            aria-selected={i === active}
            onClick={() => setActive(i)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${i === active ? "bg-accent text-white" : "bg-surface text-ink-2"}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tabs[active]?.content}</div>
    </div>
  );
}

/**
 * Copies the personal link (the shortcut asks for it while it is being added), then opens
 * the ready-made shortcut file in Safari, which hands it to the Shortcuts app.
 */
export function InstallShortcutButton({ link, href }: { link: string; href: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="space-y-2">
      <a
        href={href}
        target="_blank"
        rel="noopener"
        className={`${buttonClass("primary")} w-full sm:w-auto`}
        onClick={() => {
          navigator.clipboard.writeText(link).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        📲 Установить команду
      </a>
      {copied === true && <p className="text-xs text-good-ink">Ссылка скопирована. Вставьте её, когда iPhone попросит.</p>}
      {copied === false && <p className="text-xs text-ink-2">Не удалось скопировать ссылку сами. Скопируйте её кнопкой «Копировать» выше.</p>}
    </div>
  );
}

/** A long value with a big copy button, for pasting into another app on the phone. */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-stretch gap-2">
      <input className="field min-w-0 flex-1 font-mono text-xs" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className={`${buttonClass("primary")} shrink-0`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            /* the field is selectable as a fallback */
          }
        }}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? "Скопировано" : "Копировать"}
      </button>
    </div>
  );
}

export function ProfileForm({
  profile,
  weight,
  timezones,
}: {
  profile: {
    display_name: string;
    timezone: string;
    sex: string | null;
    birth_year: number | null;
    height_cm: number | null;
    sync_hour: number;
    goal?: string | null;
    activity_level?: string | null;
    training_freq?: string | null;
    device?: string | null;
  };
  /** Latest weight and the active weight goal. */
  weight: { now: number | null; target: number | null };
  timezones: string[];
}) {
  const [state, action] = useActionState<FormState, FormData>(updateProfile, {});
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2">
        <span className="mb-1 block text-sm text-ink-2">Имя</span>
        <input className="field" name="display_name" defaultValue={profile.display_name} required maxLength={60} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Пол</span>
        <select className="field" name="sex" defaultValue={profile.sex ?? ""}>
          <option value="">Не указан</option>
          <option value="male">Мужской</option>
          <option value="female">Женский</option>
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Год рождения</span>
        <input className="field" name="birth_year" type="number" inputMode="numeric" min={1920} max={2016} defaultValue={profile.birth_year ?? ""} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Рост, см</span>
        <input className="field" name="height_cm" type="number" inputMode="decimal" min={100} max={250} step="0.5" defaultValue={profile.height_cm ?? ""} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Вес сейчас, кг</span>
        <input className="field" name="weight_kg" inputMode="decimal" defaultValue={weight.now ?? ""} placeholder="70" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Целевой вес, кг</span>
        <input className="field" name="target_weight_kg" inputMode="decimal" defaultValue={weight.target ?? ""} placeholder="можно пусто" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Главная цель</span>
        <select className="field" name="goal" defaultValue={profile.goal ?? ""}>
          <option value="">Не указана</option>
          {PLAN_GOALS.map((g) => (
            <option key={g} value={g}>
              {GOAL_LABELS[g].emoji} {GOAL_LABELS[g].title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Обычный день</span>
        <select className="field" name="activity_level" defaultValue={profile.activity_level ?? ""}>
          <option value="">Не указано</option>
          {ACTIVITY_LEVELS.map((a) => (
            <option key={a} value={a}>
              {ACTIVITY_LABELS[a].title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Тренировки</span>
        <select className="field" name="training_freq" defaultValue={profile.training_freq ?? ""}>
          <option value="">Не указано</option>
          {TRAINING_FREQS.map((t) => (
            <option key={t} value={t}>
              {TRAINING_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Часы</span>
        <select className="field" name="device" defaultValue={profile.device ?? ""}>
          <option value="">Не указаны</option>
          {DEVICES.map((d) => (
            <option key={d} value={d}>
              {DEVICE_LABELS[d].title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Часовой пояс</span>
        <select className="field" name="timezone" defaultValue={profile.timezone}>
          {timezones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="mb-1 block text-sm text-ink-2">Во сколько готовить утренний совет</span>
        <select className="field" name="sync_hour" defaultValue={String(profile.sync_hour)}>
          {[4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
            <option key={h} value={h}>
              {h}:00 (повтор в {h + 2}:00, если часы не успели синхронизироваться)
            </option>
          ))}
        </select>
      </label>
      <div className="space-y-2 sm:col-span-2">
        <Result state={state} />
        <SubmitButton pendingText="Сохраняю…">Сохранить профиль</SubmitButton>
      </div>
    </form>
  );
}

export function AiForm({
  models,
  tasks,
  current,
  budget,
}: {
  models: Array<{ id: string; label: string; price: string }>;
  tasks: Array<{ id: string; label: string; hint?: string | null }>;
  current: Record<string, string>;
  budget: number;
}) {
  const [state, action] = useActionState<FormState, FormData>(updateAiSettings, {});
  return (
    <form action={action} className="space-y-3">
      {tasks.map((t) => (
        <label key={t.id} className="block">
          <span className="mb-1 block text-sm text-ink-2">{t.label}</span>
          <select className="field" name={`model_${t.id}`} defaultValue={current[t.id]}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} · {m.price}
              </option>
            ))}
          </select>
          {t.hint && <span className="mt-1 block text-xs text-ink-3">{t.hint}</span>}
        </label>
      ))}
      <label className="block">
        <span className="mb-1 block text-sm text-ink-2">Лимит расходов на Claude в сутки, $</span>
        <input className="field" name="daily_budget_usd" type="number" inputMode="decimal" min={0.1} max={50} step="0.1" defaultValue={budget} />
      </label>
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

export function InviteForm() {
  const [state, action] = useActionState<FormState & { link?: string }, FormData>(createInvite, {});
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <form action={action} className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Кого приглашаете (для себя)</span>
          <input className="field" name="note" placeholder="Например: жена" maxLength={80} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Email (необязательно)</span>
          <input className="field" name="email" type="email" placeholder="Только этот email сможет войти" />
        </label>
        <div className="sm:col-span-2">
          <SubmitButton variant="secondary" pendingText="Создаю…">
            Создать ссылку-приглашение
          </SubmitButton>
        </div>
      </form>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.link && (
        <div className="space-y-2">
          <Notice tone="ok">{state.ok}</Notice>
          <div className="flex gap-2">
            <input className="field font-mono text-sm" readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              className={buttonClass("secondary")}
              onClick={async () => {
                await navigator.clipboard.writeText(state.link!);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              aria-label="Скопировать ссылку"
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function RevokeInvite({ code }: { code: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(() => revokeInvite(code))} className="text-sm text-critical-ink disabled:opacity-50">
      Отозвать
    </button>
  );
}

const SHARE_OPTIONS = [
  { key: "steps", label: "Шаги и активные минуты" },
  { key: "workouts", label: "Тренировки (вид, длительность, дистанция)" },
  { key: "sleep", label: "Сон (средняя длительность и рекорды)" },
] as const;

export function GameSettingsForm({
  userId,
  avatar,
  photoAvatar,
  initial,
  share,
}: {
  userId: string;
  avatar: string | null;
  photoAvatar: string | null;
  initial: string;
  share: { steps: boolean; workouts: boolean; sleep: boolean; listed: boolean };
}) {
  const [state, action] = useActionState<FormState, FormData>(updateGameSettings, {});
  return (
    <form action={action} className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm text-ink-2">{photoAvatar ? "Что показывать вместо фото, если хочется" : "Или выберите значок"}</legend>
        <div className="flex flex-wrap gap-1.5">
          {photoAvatar && (
            <label className="cursor-pointer" title="Моё фото">
              <input type="radio" name="avatar" value={photoAvatar} defaultChecked={avatar === photoAvatar} className="peer sr-only" />
              <span className="flex size-10 overflow-hidden rounded-full border border-line peer-checked:ring-2 peer-checked:ring-accent peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:ring-2">
                <Avatar id={userId} name={initial} avatar={photoAvatar} size={40} />
              </span>
            </label>
          )}
          <label className="cursor-pointer">
            <input type="radio" name="avatar" value="" defaultChecked={!avatar} className="peer sr-only" />
            <span className="flex size-10 items-center justify-center rounded-full border border-line bg-accent text-base font-semibold text-on-accent peer-checked:ring-2 peer-checked:ring-accent peer-checked:ring-offset-2 peer-checked:ring-offset-surface">
              {initial}
            </span>
          </label>
          {AVATAR_CHOICES.map((e) => (
            <label key={e} className="cursor-pointer">
              <input type="radio" name="avatar" value={e} defaultChecked={avatar === e} className="peer sr-only" />
              <span className="flex size-10 items-center justify-center rounded-full border border-line bg-surface-2 text-xl peer-checked:ring-2 peer-checked:ring-accent peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:ring-2">
                {e}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm text-ink-2">Кто вас видит</legend>
        <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
          <span className="text-sm">
            Показывать меня в разделе «Люди» всем в приложении
            <span className="block text-xs text-ink-2">Имя, фото, уровень и очки недели. Если выключить, вас увидят только участники ваших групп.</span>
          </span>
          <input type="checkbox" name="share_listed" defaultChecked={share.listed} className="size-5 shrink-0 accent-[var(--accent)]" />
        </label>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm text-ink-2">Что видят участники ваших групп, кроме очков, серий и наград</legend>
        {SHARE_OPTIONS.map((o) => (
          <label key={o.key} className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3">
            <span className="text-sm">{o.label}</span>
            <input type="checkbox" name={`share_${o.key}`} defaultChecked={share[o.key]} className="size-5 accent-[var(--accent)]" />
          </label>
        ))}
        <p className="text-xs text-ink-2">Вес, еда, пульс, HRV и готовность никогда не показываются другим.</p>
      </fieldset>
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}

/** Settings → «Здоровье и особенности»: private notes the advice, plan and food tips use. */
export function HealthForm({ health }: { health: HealthNotes }) {
  const [state, action] = useActionState<FormState, FormData>(saveHealth, {});
  return (
    <form action={action} className="space-y-3">
      <HealthFields health={health} />
      <Result state={state} />
      <SubmitButton pendingText="Сохраняю…">Сохранить</SubmitButton>
    </form>
  );
}
