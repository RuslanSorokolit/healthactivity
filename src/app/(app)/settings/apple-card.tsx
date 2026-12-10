import { headers } from "next/headers";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { formatDayRu, formatTimeIn } from "@/lib/utils/dates";
import { Card, Notice } from "@/components/ui";
import { AppleConnectButton, CopyField, DisconnectApple } from "./settings-client";

export interface AppleConn {
  status: string;
  last_success_at: string | null;
  last_error: string | null;
}

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const METRICS = [
  "Step Count",
  "Active Energy",
  "Resting Energy (Basal Energy Burned)",
  "Exercise Time (Apple Exercise Time)",
  "Walking + Running Distance",
  "Flights Climbed",
  "Resting Heart Rate",
  "Heart Rate",
  "Heart Rate Variability",
  "Respiratory Rate",
  "Blood Oxygen Saturation",
  "Sleep Analysis",
  "Weight & Body Mass",
  "Body Fat Percentage",
];

function Q({ children }: { children: React.ReactNode }) {
  return <b className="font-semibold">«{children}»</b>;
}

export async function AppleCard({ userId, timezone, conn, lastPush }: { userId: string; timezone: string; conn: AppleConn | null; lastPush: { days?: number; nights?: number; workouts?: number } | null }) {
  const connected = Boolean(conn && conn.status !== "disconnected");
  let link = "";
  if (connected && hasAdminKey()) {
    const { data: key } = await createAdminClient().rpc("get_source_secret", { p_user: userId, p_source: "apple_health" });
    if (typeof key === "string" && key) link = `${await origin()}/api/ingest/apple-health?key=${key}`;
  }
  const gotData = Boolean(conn?.last_success_at);

  return (
    <Card title="Apple Watch" className="scroll-mt-4">
      <div id="apple" />
      {!connected ? (
        <div className="space-y-3 text-sm">
          <p>
            Данные с Apple Watch на сервер передаёт приложение <b>Health Auto Export</b> на iPhone. Нужна его версия Premium: в App Store она стоит около $6.99 в год или $24.99
            навсегда (цену покажет App Store перед покупкой).
          </p>
          <p className="text-ink-2">Сначала получите личную ссылку, потом по шагам вставите её в Health Auto Export. Займёт минут десять, один раз.</p>
          <AppleConnectButton />
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {gotData ? (
            <Notice tone="ok">
              Данные получены {formatDayRu(conn!.last_success_at!.slice(0, 10))} в {formatTimeIn(timezone, conn!.last_success_at!)}
              {lastPush && (lastPush.days != null || lastPush.workouts != null) && (
                <>
                  {" "}
                  · дней {lastPush.days ?? 0}, ночей {lastPush.nights ?? 0}, тренировок {lastPush.workouts ?? 0}
                </>
              )}
            </Notice>
          ) : (
            <Notice tone="info">Ссылка готова, данных пока не было. Выполните шаги ниже, в конце нажмите «Run Now» в Health Auto Export.</Notice>
          )}
          {conn?.last_error && <Notice tone="error">{conn.last_error}</Notice>}

          <div>
            <p className="mb-1.5 font-medium">Ваша личная ссылка</p>
            {link ? <CopyField value={link} label="Ссылка для Health Auto Export" /> : <Notice tone="warn">Не удалось показать ссылку. Создайте новую кнопкой ниже.</Notice>}
            <p className="mt-1.5 text-xs text-ink-3">Это как пароль: по ссылке можно отправлять данные в ваш профиль. Не пересылайте её другим.</p>
          </div>

          <details open={!gotData} className="group rounded-xl bg-surface-2 p-3">
            <summary className="cursor-pointer list-none font-medium text-accent-ink">
              <span className="group-open:hidden">Показать шаги настройки</span>
              <span className="hidden group-open:inline">Шаги настройки на iPhone</span>
            </summary>
            <ol className="mt-3 list-decimal space-y-2.5 pl-5">
              <li>
                Откройте App Store, найдите <Q>Health Auto Export - JSON+CSV</Q> и установите. В приложении оформите <Q>Premium</Q>.
              </li>
              <li>
                При первом запуске разрешите доступ к «Здоровью»: <Q>Turn On All</Q> → <Q>Allow</Q>.
              </li>
              <li>
                Внизу нажмите <Q>Export</Q>, сверху выберите <Q>Automated</Q>, затем <Q>New Automation</Q>.
              </li>
              <li>
                Название: например, «Health данные». Тип: <Q>REST API</Q>. Формат: <Q>JSON</Q>. Нажмите кнопку продолжения.
              </li>
              <li>
                В поле <Q>URL</Q> вставьте вашу ссылку (кнопка «Копировать» выше). Заголовки (<Q>HTTP Headers</Q>) не нужны.
              </li>
              <li>
                <Q>Data Type</Q> → <Q>Health Metrics</Q>. В <Q>Select Health Metrics</Q> проще всего отметить всё (лишнее приложение само пропустит). Главное, чтобы были
                отмечены:
                <span className="mt-1 block text-ink-2">{METRICS.join(", ")}.</span>
              </li>
              <li>
                <Q>Export Version</Q> → <Q>Version 2</Q>. <Q>Date Range</Q> → <Q>Default</Q>. Включите <Q>Summarize Data</Q>, а <Q>Time Grouping</Q> поставьте <Q>Day</Q>.
              </li>
              <li>
                <Q>Sync Frequency</Q>: 1 и <Q>Hours</Q>. Включите <Q>Enabled</Q> и нажмите <Q>Save</Q>. Затем нажмите <Q>Run Now</Q>: через минуту эта карточка покажет «Данные получены».
              </li>
              <li>
                Тренировки отправляет вторая автоматизация: снова <Q>New Automation</Q>, тот же <Q>REST API</Q>, <Q>JSON</Q> и та же ссылка, но <Q>Data Type</Q> → <Q>Workouts</Q>,{" "}
                <Q>Export Version</Q> → <Q>Version 2</Q>, <Q>Include Route Data</Q> выключить, <Q>Date Range</Q> → <Q>Default</Q>, частота 1 час, <Q>Enabled</Q>, <Q>Save</Q>, <Q>Run Now</Q>.
              </li>
              <li>
                История за 3 месяца: откройте каждую из двух автоматизаций → <Q>Manual Upload</Q> → в <Q>Start</Q> выберите дату 90 дней назад → <Q>Begin Export</Q>.
              </li>
            </ol>
            <p className="mt-3 text-xs text-ink-2">
              Чтобы данные приходили сами: в Настройках iPhone → Основные → «Обновление контента» включите Health Auto Export и не держите режим энергосбережения. iPhone отправляет данные, когда разблокирован, примерно раз в час.
            </p>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <AppleConnectButton rotate />
            <DisconnectApple />
          </div>
        </div>
      )}
    </Card>
  );
}
