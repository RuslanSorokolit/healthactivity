import { headers } from "next/headers";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { formatDayRu, formatTimeIn, localDate } from "@/lib/utils/dates";
import { SHORTCUT_NAME, SHORTCUT_RUN_URL } from "@/lib/sources/apple/shortcut";
import { buttonClass } from "@/components/button-class";
import { Card, Notice } from "@/components/ui";
import { AppleConnectButton, CopyField, DisconnectApple } from "./settings-client";

export interface AppleConn {
  status: string;
  last_success_at: string | null;
  last_error: string | null;
}

export interface ApplePush {
  days?: number;
  nights?: number;
  workouts?: number;
  format?: "hae" | "shortcut";
  problems?: string[];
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

const SECTION_RU: Record<string, string> = {
  steps: "#steps (шаги)",
  energy: "#energy (энергия)",
  exercise: "#exercise (упражнения)",
  rhr: "#rhr (пульс в покое)",
  hrv: "#hrv (вариабельность)",
  weight: "#weight (вес)",
  distance: "#distance (расстояние)",
};

/** What looked wrong in the last text from the shortcut, as a hint to fix it. */
function problemText(code: string): string {
  if (code === "no_sections") return "В тексте не нашлось строк #steps, #sleep и других. Проверьте действие «Текст» (шаг 7).";
  if (code === "sleep_no_time") return "У сна пришли даты без времени. В плашках сна «Дата начала» и «Дата окончания» включите «Время ISO 8601».";
  if (code === "sleep_mismatch" || code === "sleep_dates_odd")
    return "Для сна нужны три плашки по порядку: «Дата начала», «Дата окончания» и «Значение», все из шестого действия (сон).";
  const section = code.replace(/_mismatch$/, "");
  return `В разделе ${SECTION_RU[section] ?? section} дат и значений разное число. Проверьте, что обе плашки взяты из одного и того же действия.`;
}

function Q({ children }: { children: React.ReactNode }) {
  return <b className="font-semibold">«{children}»</b>;
}

/** An English label in brackets, for iPhones set to English. */
function En({ children }: { children: React.ReactNode }) {
  return <span className="text-ink-3"> ({children})</span>;
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-surface px-1 py-0.5 font-mono text-[13px]">{children}</code>;
}

function ShortcutSteps() {
  return (
    <>
      <p className="mt-3 font-medium">Часть 1. Собрать команду (один раз, около 15 минут)</p>
      <ol className="mt-2 list-decimal space-y-2.5 pl-5">
        <li>
          Откройте приложение <Q>Быстрые команды</Q>
          <En>Shortcuts</En>. Если его нет на iPhone, оно бесплатно скачивается в App Store.
        </li>
        <li>
          На вкладке <Q>Быстрые команды</Q> нажмите <Q>+</Q> справа вверху. Нажмите на название сверху → <Q>Переименовать</Q> и введите <Code>{SHORTCUT_NAME}</Code>: латиницей,
          ровно так. По этому имени наше приложение потом запускает команду.
        </li>
        <li>
          Нажмите <Q>Поиск действий</Q> внизу, наберите <Code>образц</Code> и выберите <Q>Найти образцы здоровья</Q>
          <En>Find Health Samples</En>, это значок с сердцем.
        </li>
        <li>
          Настройте это действие: тип (синее слово) → <Q>Шаги</Q>. Условие даты → <Q>Дата начала</Q> <Q>за последние</Q> <Q>7</Q> <Q>дн.</Q> Если строки с датой нет, нажмите{" "}
          <Q>Добавить фильтр</Q>. Затем нажмите стрелку <Q>&gt;</Q>, чтобы раскрыть настройки, и в <Q>Группировать по</Q>
          <En>Group By</En> выберите <Q>День</Q>.
        </li>
        <li>
          Удерживайте палец на этом действии → <Q>Дублировать</Q>. В копии поменяйте только тип на <Q>Активная энергия</Q>. Ещё раз <Q>Дублировать</Q> и тип{" "}
          <Q>Минуты упражнений</Q>
          <En>Exercise Minutes</En>.
        </li>
        <li>
          Сделайте ещё три копии, и у каждой поставьте <Q>Группировать по</Q> → <Q>Нет</Q>. Типы: <Q>Пульс в покое</Q>, <Q>Вариабельность ЧСС</Q>
          <En>Heart Rate Variability</En> и <Q>Анализ сна</Q>
          <En>Sleep Analysis</En>. Должно получиться 6 действий по порядку: шаги, энергия, упражнения, пульс в покое, вариабельность, сон.
        </li>
        <li>
          Добавьте действие <Q>Текст</Q> и напишите в нём вот это, каждый пункт с новой строки. Слова с <Code>#</Code> печатаются как есть, а вместо скобок вставляются синие
          плашки (как это сделать, написано ниже):
          <pre className="mt-2 overflow-x-auto rounded-xl bg-surface p-3 font-mono text-[13px] leading-relaxed">
            {`#steps
[Дата начала из 1-го]
[Значение из 1-го]
#energy
[Дата начала из 2-го]
[Значение из 2-го]
#exercise
[Дата начала из 3-го]
[Значение из 3-го]
#rhr
[Дата начала из 4-го]
[Значение из 4-го]
#hrv
[Дата начала из 5-го]
[Значение из 5-го]
#sleep
[Дата начала из 6-го]
[Дата окончания из 6-го]
[Значение из 6-го]`}
          </pre>
          <span className="mt-2 block">
            Как вставить плашку: над клавиатурой нажмите <Q>Выбрать переменную</Q>
            <En>Select Variable</En>, прокрутите вверх и нажмите <Q>Образцы здоровья</Q> под нужным по счёту действием. В тексте появится синяя плашка. Нажмите на неё и выберите{" "}
            <Q>Дата начала</Q> (или <Q>Дата окончания</Q>, <Q>Значение</Q>). У плашек с датой ещё поставьте <Q>Формат даты</Q> → <Q>ISO 8601</Q>, а у двух плашек сна включите и{" "}
            <Q>Время ISO 8601</Q>
            <En>Include ISO 8601 Time</En>.
          </span>
        </li>
        <li>
          Добавьте действие <Q>Получить содержимое URL</Q>
          <En>Get Contents of URL</En>. Нажмите на <Q>URL</Q> и вставьте вашу ссылку (кнопка «Копировать» выше). Нажмите стрелку <Q>&gt;</Q>: <Q>Метод</Q> → <Q>POST</Q>,{" "}
          <Q>Тело запроса</Q> → <Q>Файл</Q>, а в поле <Q>Файл</Q> выберите переменную <Q>Текст</Q>.
        </li>
        <li>
          Нажмите <Q>Готово</Q> и запустите команду кнопкой ▶︎. iPhone спросит доступ к «Здоровью»: <Q>Включить все</Q> → <Q>Разрешить</Q>. Через минуту обновите эту страницу:
          здесь появится «Данные получены».
        </li>
      </ol>

      <p className="mt-4 font-medium">Часть 2. Чтобы данные отправлялись сами</p>
      <ol start={10} className="mt-2 list-decimal space-y-2.5 pl-5">
        <li>
          Внизу откройте <Q>Автоматизация</Q> → <Q>+</Q> (или <Q>Новая автоматизация</Q>) → <Q>Время суток</Q>. Поставьте 9:00 и <Q>Ежедневно</Q>, выберите <Q>Запускать сразу</Q>{" "}
          (на старых iOS выключите <Q>Спрашивать до запуска</Q>). Нажмите <Q>Далее</Q> и выберите <Code>{SHORTCUT_NAME}</Code>.
        </li>
        <li>Сделайте вторую такую же автоматизацию на 21:00.</li>
      </ol>
      <p className="mt-3 text-xs text-ink-2">
        Когда iPhone заблокирован, «Здоровье» закрыто для команд, и такой запуск пропускается. Ничего страшного: данные придут при следующем. Чтобы отправить их прямо сейчас,
        нажмите «📲 Отправить из Здоровья» на экране «Сегодня». Тренировки в бесплатном способе отдельно не передаются, но минуты упражнений засчитываются как активность.
      </p>
      <p className="mt-2 text-xs text-ink-2">
        Не делитесь этой командой с другими: в ней ваша личная ссылка. Если команда понадобится кому-то ещё, сначала замените в ней ссылку.
      </p>
    </>
  );
}

function HaeSteps() {
  return (
    <ol className="mt-3 list-decimal space-y-2.5 pl-5">
      <li>
        Откройте App Store, найдите <Q>Health Auto Export - JSON+CSV</Q> и установите. В приложении оформите <Q>Premium</Q> (около $6.99 в год или $24.99 навсегда, точную цену
        покажет App Store).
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
        <Q>Data Type</Q> → <Q>Health Metrics</Q>. В <Q>Select Health Metrics</Q> проще всего отметить всё (лишнее приложение само пропустит). Главное, чтобы были отмечены:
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
      <li className="list-none text-xs text-ink-2">
        Чтобы данные приходили сами: в Настройках iPhone → Основные → «Обновление контента» включите Health Auto Export и не держите режим энергосбережения. iPhone отправляет
        данные, когда разблокирован, примерно раз в час.
      </li>
    </ol>
  );
}

export async function AppleCard({ userId, timezone, conn, lastPush }: { userId: string; timezone: string; conn: AppleConn | null; lastPush: ApplePush | null }) {
  const connected = Boolean(conn && conn.status !== "disconnected");
  let link = "";
  if (connected && hasAdminKey()) {
    const { data: key } = await createAdminClient().rpc("get_source_secret", { p_user: userId, p_source: "apple_health" });
    if (typeof key === "string" && key) link = `${await origin()}/api/ingest/apple-health?key=${key}`;
  }
  const gotData = Boolean(conn?.last_success_at);
  const viaShortcut = lastPush?.format === "shortcut";
  const viaHae = gotData && lastPush?.format !== "shortcut";
  const problems = viaShortcut ? (lastPush?.problems ?? []) : [];

  return (
    <Card title="Apple Watch" className="scroll-mt-4">
      <div id="apple" />
      {!connected ? (
        <div className="space-y-3 text-sm">
          <p>Данные с Apple Watch попадают сюда через iPhone. Есть два способа, выберите любой:</p>
          <ul className="space-y-2">
            <li className="rounded-xl bg-surface-2 p-3">
              <b>Бесплатно: приложение «Быстрые команды».</b> Оно уже есть на iPhone. Один раз собрать команду по шагам, около 15 минут. Передаёт шаги, калории, минуты
              упражнений, пульс в покое, вариабельность пульса и сон.
            </li>
            <li className="rounded-xl bg-surface-2 p-3">
              <b>Платно: Health Auto Export</b>, около $6.99 в год. Настройка минут десять, передаёт ещё и тренировки, отправляет данные чаще и надёжнее.
            </li>
          </ul>
          <p className="text-ink-2">Для обоих способов сначала получите личную ссылку. Потом откроются шаги.</p>
          <AppleConnectButton />
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {gotData ? (
            <Notice tone="ok">
              Данные получены {formatDayRu(localDate(timezone, new Date(conn!.last_success_at!)))} в {formatTimeIn(timezone, conn!.last_success_at!)}
              {viaShortcut ? " через «Быстрые команды»" : viaHae ? " из Health Auto Export" : ""}
              {lastPush && (lastPush.days != null || lastPush.workouts != null) && (
                <>
                  {" "}
                  · дней {lastPush.days ?? 0}, ночей {lastPush.nights ?? 0}
                  {!viaShortcut && <>, тренировок {lastPush.workouts ?? 0}</>}
                </>
              )}
            </Notice>
          ) : (
            <Notice tone="info">Ссылка готова, данных пока не было. Выберите способ ниже и выполните шаги.</Notice>
          )}
          {conn?.last_error && <Notice tone="error">{conn.last_error}</Notice>}
          {problems.map((p) => (
            <Notice key={p} tone="warn">
              {problemText(p)}
            </Notice>
          ))}

          <div>
            <p className="mb-1.5 font-medium">Ваша личная ссылка</p>
            {link ? <CopyField value={link} label="Личная ссылка для Apple Health" /> : <Notice tone="warn">Не удалось показать ссылку. Создайте новую кнопкой ниже.</Notice>}
            <p className="mt-1.5 text-xs text-ink-3">Это как пароль: по ссылке можно отправлять данные в ваш профиль. Не пересылайте её другим.</p>
          </div>

          {viaShortcut && (
            <a href={SHORTCUT_RUN_URL} className={buttonClass("secondary")}>
              📲 Отправить из Здоровья сейчас
            </a>
          )}

          <details open={!gotData} className="group rounded-xl bg-surface-2 p-3">
            <summary className="cursor-pointer list-none font-medium text-accent-ink">Бесплатно: «Быстрые команды» (шаги настройки)</summary>
            <ShortcutSteps />
          </details>

          <details open={false} className="group rounded-xl bg-surface-2 p-3">
            <summary className="cursor-pointer list-none font-medium text-accent-ink">Платно: Health Auto Export (шаги настройки)</summary>
            <HaeSteps />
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
