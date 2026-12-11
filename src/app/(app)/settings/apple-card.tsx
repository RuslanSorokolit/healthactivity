import { headers } from "next/headers";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { formatDayRu, formatTimeIn, localDate } from "@/lib/utils/dates";
import { SHORTCUT_GET_URL, SHORTCUT_ICLOUD_URL, SHORTCUT_NAME, SHORTCUT_RUN_URL } from "@/lib/sources/apple/shortcut";
import { buttonClass } from "@/components/button-class";
import { sanityText } from "@/lib/sources/sanity";
import { Card, Notice } from "@/components/ui";
import { AppleConnectButton, CopyField, DisconnectApple, InstallShortcutButton, LangTabs } from "./settings-client";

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
  "Dietary Water (вода, если отмечаете её в «Здоровье»)",
];

const SECTION_RU: Record<string, string> = {
  steps: "#steps (шаги)",
  energy: "#energy (энергия)",
  exercise: "#exercise (упражнения)",
  rhr: "#rhr (пульс в покое)",
  hrv: "#hrv (вариабельность)",
  weight: "#weight (вес)",
  distance: "#distance (расстояние)",
  water: "#water (вода)",
};

/** What looked wrong in the last text from the shortcut, as a hint to fix it. */
function problemText(code: string): string {
  if (code === "no_sections") return "В тексте не нашлось строк #steps, #sleep и других. Проверьте действие «Текст» (шаг 7).";
  if (code === "sleep_no_time") return "У сна пришли даты без времени. В плашках сна «Дата начала» и «Дата окончания» включите «Время ISO 8601».";
  if (code === "sleep_mismatch" || code === "sleep_dates_odd")
    return "Для сна нужны три плашки по порядку: «Дата начала», «Дата окончания» и «Значение», все из шестого действия (сон).";
  const sanity = sanityText(code);
  if (sanity) return sanity;
  const section = code.replace(/_mismatch$/, "");
  if (!code.endsWith("_mismatch")) return "Часть данных пришла в непривычном виде, мы уже знаем об этом.";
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

/** Button names on an iPhone in Russian and in Ukrainian (the steps themselves stay in Russian). */
const LABELS = {
  ru: {
    app: "Быстрые команды",
    rename: "Переименовать",
    search: "Поиск действий",
    searchWord: "образц",
    find: "Найти образцы здоровья",
    steps: "Шаги",
    startDate: "Дата начала",
    inLast: "за последние",
    days: "дн.",
    addFilter: "Добавить фильтр",
    groupBy: "Группировать по",
    day: "День",
    none: "Нет",
    duplicate: "Дублировать",
    energy: "Активная энергия",
    exercise: "Минуты упражнений",
    rhr: "Пульс в покое",
    hrv: "Вариабельность ЧСС",
    sleep: "Анализ сна",
    text: "Текст",
    selectVar: "Выбрать переменную",
    samples: "Образцы здоровья",
    endDate: "Дата окончания",
    value: "Значение",
    dateFormat: "Формат даты",
    isoTime: "Время ISO 8601",
    getUrl: "Получить содержимое URL",
    method: "Метод",
    body: "Тело запроса",
    file: "Файл",
    done: "Готово",
    allowAll: "Включить все",
    allow: "Разрешить",
    automation: "Автоматизация",
    newAutomation: "Новая автоматизация",
    timeOfDay: "Время суток",
    daily: "Ежедневно",
    runNow: "Запускать сразу",
    askBefore: "Спрашивать до запуска",
    next: "Далее",
    open: "Открыть",
    scripting: "Скрипты",
    confirmRun: "Подтверждать перед запуском",
    skipSetup: "Пропустить настройку",
    edit: "Редактировать",
    settings: "Настройки",
    apps: "Приложения",
    advanced: "Дополнительно",
    getShortcut: "Получить быструю команду",
    setUp: "Настроить быструю команду",
    addShortcut: "Добавить быструю команду",
    paste: "Вставить",
    download: "Загрузить",
    alwaysAllow: "Всегда разрешать",
  },
  uk: {
    app: "Швидкі команди",
    rename: "Перейменувати",
    search: "Пошук дій",
    searchWord: "зразк",
    find: "Знайти зразки Здоровʼя",
    steps: "Кроки",
    startDate: "Дата початку",
    inLast: "за останні",
    days: "дн.",
    addFilter: "Додати фільтр",
    groupBy: "Групувати за",
    day: "День",
    none: "Немає",
    duplicate: "Дублювати",
    energy: "Активна енергія",
    exercise: "Хвилини вправ",
    rhr: "Пульс у спокої",
    hrv: "Варіабельність серцевого ритму",
    sleep: "Аналіз сну",
    text: "Текст",
    selectVar: "Вибрати змінну",
    samples: "Зразки Здоровʼя",
    endDate: "Дата завершення",
    value: "Значення",
    dateFormat: "Формат дати",
    isoTime: "Час ISO 8601",
    getUrl: "Отримати вміст URL",
    method: "Метод",
    body: "Тіло запиту",
    file: "Файл",
    done: "Готово",
    allowAll: "Увімкнути всі",
    allow: "Дозволити",
    automation: "Автоматизація",
    newAutomation: "Нова автоматизація",
    timeOfDay: "Час доби",
    daily: "Щодня",
    runNow: "Запускати одразу",
    askBefore: "Запитувати перед запуском",
    next: "Далі",
    open: "Відкрити",
    scripting: "Скрипти",
    confirmRun: "Підтверджувати перед запуском",
    skipSetup: "Пропустити налаштування",
    edit: "Редагувати",
    settings: "Параметри",
    apps: "Програми",
    advanced: "Експертні",
    getShortcut: "Отримати швидку команду",
    setUp: "Налаштувати швидку команду",
    addShortcut: "Додати швидку команду",
    paste: "Вставити",
    download: "Завантажити",
    alwaysAllow: "Завжди дозволяти",
  },
} as const;

type Labels = (typeof LABELS)[keyof typeof LABELS];

/**
 * Run the shortcut by itself at 9:00 and 21:00. iOS 27 dropped the Automation tab: a trigger is
 * now the first step inside the shortcut (Automation chip in the action list), and one shortcut
 * may have several. iOS 26 and older still have the tab.
 */
function AutoRunSteps({ t, start }: { t: Labels; start: number }) {
  return (
    <>
      <p className="mt-2 text-xs text-ink-2">
        Если внизу <Q>{t.app}</Q> нет вкладки <Q>{t.automation}</Q>, у вас новая iOS 27: делайте шаги «А». Если вкладка есть, шаги «Б».
      </p>
      <p className="mt-2 text-sm font-medium">А. Новая iOS (нет вкладки внизу)</p>
      <ol start={start} className="mt-1 list-decimal space-y-2.5 pl-5">
        <li>
          В <Q>{t.app}</Q> подержите палец на плитке <Code>{SHORTCUT_NAME}</Code> → <Q>{t.edit}</Q>.
        </li>
        <li>
          Внизу, в панели с поиском, нажмите <Q>{t.automation}</Q> (рядом с <Q>{t.scripting}</Q>) и выберите <Q>{t.timeOfDay}</Q>
          <En>Time of Day</En>. Блок встанет в самый верх команды.
        </li>
        <li>
          В этом блоке поставьте 9:00 и <Q>{t.daily}</Q>. Нажмите стрелку <Q>›</Q> в блоке и выключите <Q>{t.confirmRun}</Q>
          <En>Confirm Before Run</En>.
        </li>
        <li>Повторите два прошлых шага для 21:00 (одна команда может запускаться несколько раз в день) и нажмите <Q>&lt;</Q> вверху слева.</li>
      </ol>
      <p className="mt-3 text-sm font-medium">Б. iOS 26 и более ранние (есть вкладка внизу)</p>
      <ol start={start} className="mt-1 list-decimal space-y-2.5 pl-5">
        <li>
          Внизу нажмите <Q>{t.automation}</Q> → <Q>+</Q> (или <Q>{t.newAutomation}</Q>) → <Q>{t.timeOfDay}</Q>. Поставьте 9:00 и <Q>{t.daily}</Q>, выберите <Q>{t.runNow}</Q>{" "}
          (на старых iOS выключите <Q>{t.askBefore}</Q>). Нажмите <Q>{t.next}</Q> и выберите <Code>{SHORTCUT_NAME}</Code>.
        </li>
        <li>Сделайте вторую такую же автоматизацию на 21:00.</li>
      </ol>
    </>
  );
}

/** First step number of part 2: the iCloud page adds one step to part 1. */
const PART2 = SHORTCUT_ICLOUD_URL ? 6 : 5;

/** The ready-made shortcut: one button installs it, the link is pasted once. */
function ReadyShortcutSteps({ t, link }: { t: Labels; link: string }) {
  return (
    <>
      <p className="mt-3 font-medium">Часть 1. Установить команду (около 3 минут)</p>
      <ol className="mt-2 list-decimal space-y-2.5 pl-5">
        <li>Делайте всё на том iPhone, к которому подключены часы. Откройте на нём эту страницу.</li>
        <li>
          Нажмите кнопку ниже. Она скопирует вашу личную ссылку и откроет готовую команду.
          <div className="mt-2">{link ? <InstallShortcutButton link={link} href={SHORTCUT_GET_URL} /> : null}</div>
          {!SHORTCUT_ICLOUD_URL && (
            <span className="mt-2 block text-xs text-ink-2">
              Если iPhone спросит, загрузить ли файл, нажмите <Q>{t.download}</Q>. Потом нажмите на значок загрузок (кружок со стрелкой вниз) в адресной строке Safari и выберите{" "}
              <Code>{SHORTCUT_NAME}</Code>.
            </span>
          )}
        </li>
        {SHORTCUT_ICLOUD_URL ? (
          <>
            <li>
              Откроется страница iCloud с красным сердечком <Code>{SHORTCUT_NAME}</Code>. Нажмите на ней <Q>{t.getShortcut}</Q>
              <En>Get Shortcut</En>. Если iPhone спросит, открыть ли <Q>{t.app}</Q>, нажмите <Q>{t.open}</Q>.
            </li>
            <li>
              В приложении <Q>{t.app}</Q> нажмите <Q>{t.setUp}</Q>
              <En>Set Up Shortcut</En>.
            </li>
            <li>
              Появится поле для ссылки. Нажмите на него, затем <Q>{t.paste}</Q>
              <En>Paste</En>: вставится ваша ссылка. Нажмите <Q>{t.addShortcut}</Q>
              <En>Add Shortcut</En> внизу.
              <span className="mt-2 block text-xs text-ink-2">
                Если кнопка ничего не делает: нажмите <Q>{t.skipSetup}</Q>. Потом в <Q>{t.app}</Q> подержите палец на плитке <Code>{SHORTCUT_NAME}</Code> → <Q>{t.edit}</Q>, нажмите на
                пустое поле в блоке <Q>{t.text}</Q> → <Q>{t.paste}</Q> и <Q>{t.done}</Q>.
              </span>
            </li>
          </>
        ) : (
          <>
            <li>
              Откроется приложение <Q>{t.app}</Q> с командой <Code>{SHORTCUT_NAME}</Code>. Нажмите <Q>{t.addShortcut}</Q>
              <En>Add Shortcut</En>.
            </li>
            <li>
              Появится поле для ссылки. Нажмите на него, затем <Q>{t.paste}</Q>
              <En>Paste</En>: вставится ваша ссылка. Нажмите синюю кнопку внизу экрана.
            </li>
          </>
        )}
      </ol>

      <p className="mt-4 font-medium">Часть 2. Первый запуск</p>
      <ol start={PART2} className="mt-2 list-decimal space-y-2.5 pl-5">
        <li>
          Разрешите командам отправлять много данных (иначе iPhone остановит отправку со словами «это можно разрешить в настройках»): откройте <Q>{t.settings}</Q> →{" "}
          <Q>{t.apps}</Q> → <Q>{t.app}</Q> → <Q>{t.advanced}</Q> и включите переключатель про большие объёмы данных
          <En>Allow Sharing Large Amounts of Data</En>.
        </li>
        <li>
          Вернитесь на эту страницу и нажмите:
          <a href={SHORTCUT_RUN_URL} className={`${buttonClass("secondary")} mt-2 flex w-full sm:w-auto`}>
            ▶︎ Отправить данные сейчас
          </a>
        </li>
        <li>
          iPhone спросит доступ к «Здоровью»: нажмите <Q>{t.allowAll}</Q>, потом <Q>{t.allow}</Q>. Затем спросит, можно ли отправить данные на <Code>health-activities.vercel.app</Code>:
          нажмите <Q>{t.alwaysAllow}</Q>
          <En>Always Allow</En>.
        </li>
        <li>Через минуту обновите эту страницу: вверху появится «Данные получены». Готово, часы подключены.</li>
      </ol>

      <p className="mt-4 font-medium">Часть 3. Чтобы данные отправлялись сами</p>
      <AutoRunSteps t={t} start={PART2 + 4} />
      <p className="mt-3 text-xs text-ink-2">
        Когда iPhone заблокирован, «Здоровье» закрыто для команд, и такой запуск пропускается. Ничего страшного: данные придут при следующем запуске. Чтобы отправить их прямо сейчас,
        нажмите «Обновить» на экране «Сегодня». Тренировки в бесплатном способе отдельно не передаются, но минуты упражнений засчитываются как активность.
      </p>
      <p className="mt-2 text-xs text-ink-2">Ссылка личная: каждый вставляет свою, из своих настроек. Саму команду можно ставить кому угодно, в ней нет ничего личного.</p>
    </>
  );
}

/** Building the same shortcut by hand: a fallback if the ready-made one cannot be installed. */
function ShortcutSteps({ t }: { t: Labels }) {
  return (
    <>
      <p className="mt-3 font-medium">Часть 1. Собрать команду (один раз, около 15 минут)</p>
      <ol className="mt-2 list-decimal space-y-2.5 pl-5">
        <li>
          Откройте приложение <Q>{t.app}</Q>
          <En>Shortcuts</En>. Если его нет на iPhone, оно бесплатно скачивается в App Store.
        </li>
        <li>
          На вкладке <Q>{t.app}</Q> нажмите <Q>+</Q> справа вверху. Нажмите на название сверху → <Q>{t.rename}</Q> и введите <Code>{SHORTCUT_NAME}</Code>: латиницей, ровно так.
          По этому имени наше приложение потом запускает команду.
        </li>
        <li>
          Нажмите <Q>{t.search}</Q> внизу, наберите <Code>{t.searchWord}</Code> и выберите <Q>{t.find}</Q>
          <En>Find Health Samples</En>, это значок с сердцем.
        </li>
        <li>
          Настройте это действие: тип (синее слово) → <Q>{t.steps}</Q>. Условие даты → <Q>{t.startDate}</Q> <Q>{t.inLast}</Q> <Q>7</Q> <Q>{t.days}</Q> Если строки с датой нет,
          нажмите <Q>{t.addFilter}</Q>. Затем нажмите стрелку <Q>&gt;</Q>, чтобы раскрыть настройки, и в <Q>{t.groupBy}</Q>
          <En>Group By</En> выберите <Q>{t.day}</Q>.
        </li>
        <li>
          Удерживайте палец на этом действии → <Q>{t.duplicate}</Q>. В копии поменяйте только тип на <Q>{t.energy}</Q>
          <En>Active Energy</En>. Ещё раз <Q>{t.duplicate}</Q> и тип <Q>{t.exercise}</Q>
          <En>Exercise Minutes</En>.
        </li>
        <li>
          Сделайте ещё три копии, и у каждой поставьте <Q>{t.groupBy}</Q> → <Q>{t.none}</Q>. Типы: <Q>{t.rhr}</Q>
          <En>Resting Heart Rate</En>, <Q>{t.hrv}</Q>
          <En>Heart Rate Variability</En> и <Q>{t.sleep}</Q>
          <En>Sleep Analysis</En>. Должно получиться 6 действий по порядку: шаги, энергия, упражнения, пульс в покое, вариабельность, сон.
        </li>
        <li>
          Добавьте действие <Q>{t.text}</Q> и напишите в нём вот это, каждый пункт с новой строки. Слова с <Code>#</Code> печатаются как есть, а вместо скобок вставляются синие
          плашки (как это сделать, написано ниже):
          <pre className="mt-2 overflow-x-auto rounded-xl bg-surface p-3 font-mono text-[13px] leading-relaxed">
            {`#steps
[${t.startDate} из 1-го]
[${t.value} из 1-го]
#energy
[${t.startDate} из 2-го]
[${t.value} из 2-го]
#exercise
[${t.startDate} из 3-го]
[${t.value} из 3-го]
#rhr
[${t.startDate} из 4-го]
[${t.value} из 4-го]
#hrv
[${t.startDate} из 5-го]
[${t.value} из 5-го]
#sleep
[${t.startDate} из 6-го]
[${t.endDate} из 6-го]
[${t.value} из 6-го]`}
          </pre>
          <span className="mt-2 block">
            Как вставить плашку: над клавиатурой нажмите <Q>{t.selectVar}</Q>
            <En>Select Variable</En>, прокрутите вверх и нажмите <Q>{t.samples}</Q> под нужным по счёту действием. В тексте появится синяя плашка. Нажмите на неё и выберите{" "}
            <Q>{t.startDate}</Q> (или <Q>{t.endDate}</Q>, <Q>{t.value}</Q>). У плашек с датой ещё поставьте <Q>{t.dateFormat}</Q> → <Q>ISO 8601</Q>, а у двух плашек сна включите и{" "}
            <Q>{t.isoTime}</Q>
            <En>Include ISO 8601 Time</En>.
          </span>
        </li>
        <li>
          Добавьте действие <Q>{t.getUrl}</Q>
          <En>Get Contents of URL</En>. Нажмите на <Q>URL</Q> и вставьте вашу ссылку (кнопка «Копировать» выше). Нажмите стрелку <Q>&gt;</Q>: <Q>{t.method}</Q> → <Q>POST</Q>,{" "}
          <Q>{t.body}</Q> → <Q>{t.file}</Q>, а в поле <Q>{t.file}</Q> выберите переменную <Q>{t.text}</Q>.
        </li>
        <li>
          Нажмите <Q>{t.done}</Q> и запустите команду кнопкой ▶︎. iPhone спросит доступ к «Здоровью»: <Q>{t.allowAll}</Q> → <Q>{t.allow}</Q>. Через минуту обновите эту страницу:
          здесь появится «Данные получены».
        </li>
      </ol>

      <p className="mt-4 font-medium">Часть 2. Чтобы данные отправлялись сами</p>
      <AutoRunSteps t={t} start={10} />
      <p className="mt-3 text-xs text-ink-2">
        Названия кнопок на вашем iPhone могут чуть отличаться: тогда ориентируйтесь на английское название в скобках и на значки. Когда iPhone заблокирован, «Здоровье» закрыто для
        команд, и такой запуск пропускается. Ничего страшного: данные придут при следующем запуске. Чтобы отправить их прямо сейчас, нажмите «Обновить» на экране «Сегодня». Тренировки в
        бесплатном способе отдельно не передаются, но минуты упражнений засчитываются как активность.
      </p>
      <p className="mt-2 text-xs text-ink-2">
        Ссылка и команда личные: данные по ним попадают в профиль того, кто создал ссылку. Не делитесь ими. Каждому нужна своя ссылка из его собственных настроек.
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
        Название: например, «Health Activities». Тип: <Q>REST API</Q>. Формат: <Q>JSON</Q>. Нажмите кнопку продолжения.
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
  const viaHae = gotData && lastPush?.format === "hae";
  const problems = lastPush?.problems ?? [];

  return (
    <Card title="Apple Watch" className="scroll-mt-4">
      <div id="apple" />
      {!connected ? (
        <div className="space-y-3 text-sm">
          <p>Данные с Apple Watch попадают сюда через iPhone. Есть два способа, выберите любой:</p>
          <ul className="space-y-2">
            <li className="rounded-xl bg-surface-2 p-3">
              <b>Бесплатно: приложение «Быстрые команды».</b> Оно уже есть на iPhone. Готовая команда ставится одной кнопкой, около 3 минут. Передаёт шаги, калории, минуты
              упражнений, расстояние, пульс в покое, вариабельность пульса, вес и сон.
            </li>
            <li className="rounded-xl bg-surface-2 p-3">
              <b>Платно: Health Auto Export</b>, около $6.99 в год. Настройка займёт минут десять, передаёт ещё и тренировки, отправляет данные чаще и надёжнее.
            </li>
          </ul>
          <p className="text-ink-2">Для обоих способов сначала получите личную ссылку. Потом откроется инструкция.</p>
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
                  · дни: {lastPush.days ?? 0}, ночи: {lastPush.nights ?? 0}
                  {!viaShortcut && <>, тренировки: {lastPush.workouts ?? 0}</>}
                </>
              )}
            </Notice>
          ) : (
            <Notice tone="info">Ссылка готова, данных пока не было. Выберите способ ниже и следуйте инструкции.</Notice>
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
            <summary className="cursor-pointer list-none font-medium text-accent-ink">Бесплатно: готовая команда для «Быстрых команд» (инструкция)</summary>
            <LangTabs
              tabs={[
                { label: "iPhone на русском", content: <ReadyShortcutSteps t={LABELS.ru} link={link} /> },
                { label: "iPhone українською", content: <ReadyShortcutSteps t={LABELS.uk} link={link} /> },
              ]}
            />
          </details>

          <details open={false} className="group rounded-xl bg-surface-2 p-3">
            <summary className="cursor-pointer list-none font-medium text-accent-ink">Если кнопка не сработала: собрать команду вручную</summary>
            <LangTabs
              tabs={[
                { label: "iPhone на русском", content: <ShortcutSteps t={LABELS.ru} /> },
                { label: "iPhone українською", content: <ShortcutSteps t={LABELS.uk} /> },
              ]}
            />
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
