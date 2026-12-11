import { headers } from "next/headers";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { formatDayRu, formatTimeIn, localDate } from "@/lib/utils/dates";
import { sanityText } from "@/lib/sources/sanity";
import { Card, Notice } from "@/components/ui";
import { AndroidConnectButton, CopyField, DisconnectAndroid } from "./settings-client";

export interface AndroidConn {
  status: string;
  last_success_at: string | null;
  last_error: string | null;
}

export interface AndroidPush {
  days?: number;
  nights?: number;
  workouts?: number;
  /** Codes from the sanity check (src/lib/sources/sanity.ts). */
  problems?: string[];
}

const RELEASES = "https://github.com/mcnaveen/health-connect-webhook/releases/latest";

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function Q({ children }: { children: React.ReactNode }) {
  return <b className="font-semibold">«{children}»</b>;
}

function Steps() {
  return (
    <ol className="mt-3 list-decimal space-y-2.5 pl-5">
      <li>
        <b>Health Connect.</b> На Android 14 и новее он уже встроен: Настройки → <Q>Безопасность и конфиденциальность</Q> → <Q>Конфиденциальность</Q> → <Q>Health Connect</Q> (или
        наберите «Health Connect» в поиске настроек). На Android 13 и более ранних установите <Q>Health Connect</Q> из Google Play.
      </li>
      <li>
        <b>Передача из приложения часов.</b> В приложении ваших часов найдите в настройках пункт <Q>Health Connect</Q> и включите передачу данных. Обычно он здесь:
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-2">
          <li>Pixel Watch и Fitbit: приложение Fitbit → значок профиля → <Q>Health Connect</Q>.</li>
          <li>Samsung Galaxy Watch: Samsung Health → ⋮ → <Q>Настройки</Q> → <Q>Health Connect</Q>.</li>
          <li>Xiaomi: Mi Fitness → <Q>Профиль</Q> → <Q>Health Connect</Q> (или «Сторонние приложения»).</li>
          <li>Amazfit: Zepp → <Q>Профиль</Q> → <Q>Добавить аккаунты</Q> → <Q>Health Connect</Q>.</li>
          <li>WHOOP: <Q>More</Q> → <Q>App Settings</Q> → <Q>Integrations</Q> → <Q>Health Connect</Q>.</li>
        </ul>
      </li>
      <li>
        <b>HC Webhook</b>, приложение, которое отправляет данные сюда. Бесплатно: откройте на телефоне в Chrome{" "}
        <a href={RELEASES} target="_blank" rel="noreferrer" className="font-medium text-accent-ink underline">
          страницу загрузки
        </a>
        , в разделе <Q>Assets</Q> нажмите на файл, который заканчивается на <b>.apk</b>, потом <Q>Скачать</Q> → <Q>Открыть</Q>, разрешите установку из Chrome и нажмите{" "}
        <Q>Установить</Q>. Или платно: в Google Play найдите <Q>Health Connect Webhook</Q> (разовая покупка, цену покажет Google Play).
      </li>
      <li>
        Откройте HC Webhook и нажмите <Q>Grant Permissions</Q>. Проще всего включить <Q>Разрешить все</Q> (Allow all). Главное: шаги, расстояние, активные и все калории, пульс, пульс в
        покое, вариабельность пульса, сон, тренировки, вес и процент жира. Если отмечаете выпитую воду в другом приложении, включите и <Q>Hydration</Q> (вода).
      </li>
      <li>
        В разделе webhooks добавьте адрес (URL): вставьте вашу ссылку (кнопка «Копировать» выше). Отметьте те же типы данных. Режим синхронизации: <Q>Interval</Q>, 60 минут.
      </li>
      <li>
        Нажмите <Q>Save Configuration</Q>, затем <Q>Sync Now</Q> в разделе <Q>Manual Sync</Q>. Через минуту обновите эту страницу: здесь появится «Данные получены». Health Connect
        отдаёт историю примерно за последние 30 дней.
      </li>
      <li>
        Чтобы телефон не усыплял отправку: Настройки → <Q>Приложения</Q> → <Q>HC Webhook</Q> → <Q>Батарея</Q> → <Q>Без ограничений</Q>.
      </li>
    </ol>
  );
}

export async function AndroidCard({ userId, timezone, conn, lastPush }: { userId: string; timezone: string; conn: AndroidConn | null; lastPush: AndroidPush | null }) {
  const connected = Boolean(conn && conn.status !== "disconnected");
  let link = "";
  if (connected && hasAdminKey()) {
    const { data: key } = await createAdminClient().rpc("get_source_secret", { p_user: userId, p_source: "health_connect" });
    if (typeof key === "string" && key) link = `${await origin()}/api/ingest/health-connect?key=${key}`;
  }
  const gotData = Boolean(conn?.last_success_at);

  return (
    <Card title="Android-часы" className="scroll-mt-4">
      <div id="android" />
      {!connected ? (
        <div className="space-y-3 text-sm">
          <p>
            Pixel Watch, Fitbit, Samsung Galaxy Watch, Xiaomi, Amazfit, WHOOP и другие часы с Android-телефоном складывают данные в <b>Health Connect</b>, общее хранилище здоровья на
            телефоне. Оттуда их забирает приложение <b>HC Webhook</b> и присылает сюда: шаги, калории, пульс, вариабельность, сон, тренировки и вес.
          </p>
          <p className="text-ink-2">HC Webhook бесплатно скачивается с GitHub или покупается один раз в Google Play. Сначала получите личную ссылку, потом откроются шаги, минут на десять.</p>
          <AndroidConnectButton />
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {gotData ? (
            <Notice tone="ok">
              Данные получены {formatDayRu(localDate(timezone, new Date(conn!.last_success_at!)))} в {formatTimeIn(timezone, conn!.last_success_at!)}
              {lastPush && lastPush.days != null && (
                <>
                  {" "}
                  · дни: {lastPush.days}, ночи: {lastPush.nights ?? 0}, тренировки: {lastPush.workouts ?? 0}
                </>
              )}
            </Notice>
          ) : (
            <Notice tone="info">Ссылка готова, данных пока не было. Выполните шаги ниже, в конце нажмите «Sync Now» в HC Webhook.</Notice>
          )}
          {conn?.last_error && <Notice tone="error">{conn.last_error}</Notice>}
          {(lastPush?.problems ?? []).map((p) => {
            const text = sanityText(p);
            return text ? (
              <Notice key={p} tone="warn">
                {text}
              </Notice>
            ) : null;
          })}

          <div>
            <p className="mb-1.5 font-medium">Ваша личная ссылка</p>
            {link ? <CopyField value={link} label="Ссылка для HC Webhook" /> : <Notice tone="warn">Не удалось показать ссылку. Создайте новую кнопкой ниже.</Notice>}
            <p className="mt-1.5 text-xs text-ink-3">Это как пароль: по ссылке можно отправлять данные в ваш профиль. Не пересылайте её другим.</p>
          </div>

          <details open={!gotData} className="group rounded-xl bg-surface-2 p-3">
            <summary className="cursor-pointer list-none font-medium text-accent-ink">
              <span className="group-open:hidden">Показать шаги настройки</span>
              <span className="hidden group-open:inline">Шаги настройки на телефоне</span>
            </summary>
            <Steps />
          </details>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <AndroidConnectButton rotate />
            <DisconnectAndroid />
          </div>
        </div>
      )}
    </Card>
  );
}
