/**
 * Time-zone picker data. Every zone the runtime knows, labelled the way people read it:
 * "UTC+8 · Куала-Лумпур, Малайзия", sorted west → east. Names come from the runtime's Russian
 * locale data (country for one-zone countries, city otherwise) plus a short list of main cities.
 * Pure: the server builds the list, the client formats and searches it.
 */

import { tzOffsetMinutes } from "@/lib/utils/dates";

/** One option: id = IANA name, o = offset now (minutes east of UTC), n = Russian name, s = offset in the other season. */
export type TzOption = { id: string; o: number; n: string; s?: number };

/**
 * Old IANA names the runtime still reports → today's names (all are known to Postgres too).
 * Browsers differ in which one they return, so both sides are compared through this.
 */
const MODERN: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "Africa/Asmera": "Africa/Asmara",
  "America/Godthab": "America/Nuuk",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Mendoza": "America/Argentina/Mendoza",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Coral_Harbour": "America/Atikokan",
  "Etc/UTC": "UTC",
  "Etc/GMT": "UTC",
  "Etc/Universal": "UTC",
  "Etc/Zulu": "UTC",
  GMT: "UTC",
  UCT: "UTC",
};

export function modernTz(id: string): string {
  return MODERN[id] ?? id;
}

/** Main cities people look for, shown before the country ("Малайзия" → "Куала-Лумпур, Малайзия"). */
const CITY: Record<string, string> = {
  "Asia/Kuala_Lumpur": "Куала-Лумпур",
  "Asia/Makassar": "Бали, Макасар",
  "Asia/Almaty": "Алматы, Астана",
  "Europe/Moscow": "Москва, Санкт-Петербург",
  "America/New_York": "Нью-Йорк, Майами",
  "America/Los_Angeles": "Лос-Анджелес, Сан-Франциско",
  "America/Sao_Paulo": "Сан-Паулу, Рио-де-Жанейро",
  "Asia/Bangkok": "Бангкок, Пхукет",
  "Asia/Ho_Chi_Minh": "Ханой, Хошимин",
  "Asia/Manila": "Манила",
  "Asia/Shanghai": "Пекин, Шанхай",
  "Asia/Tokyo": "Токио",
  "Asia/Seoul": "Сеул",
  "Asia/Taipei": "Тайбэй",
  "Asia/Dubai": "Дубай, Абу-Даби",
  "Asia/Tbilisi": "Тбилиси, Батуми",
  "Asia/Tashkent": "Ташкент",
  "Asia/Kolkata": "Дели, Мумбаи, Гоа",
  "Asia/Kathmandu": "Катманду",
  "Asia/Yangon": "Янгон",
  "Asia/Baku": "Баку",
  "Asia/Yerevan": "Ереван",
  "Asia/Bishkek": "Бишкек",
  "Asia/Dushanbe": "Душанбе",
  "Asia/Ashgabat": "Ашхабад",
  "Asia/Tehran": "Тегеран",
  "Asia/Riyadh": "Эр-Рияд",
  "Asia/Qatar": "Доха",
  "Asia/Bahrain": "Манама",
  "Asia/Muscat": "Маскат",
  "Asia/Amman": "Амман",
  "Asia/Baghdad": "Багдад",
  "Asia/Beirut": "Бейрут",
  "Asia/Damascus": "Дамаск",
  "Asia/Jerusalem": "Иерусалим, Тель-Авив",
  "Asia/Karachi": "Карачи, Исламабад",
  "Asia/Dhaka": "Дакка",
  "Asia/Colombo": "Коломбо",
  "Asia/Phnom_Penh": "Пномпень",
  "Asia/Vientiane": "Вьентьян",
  "Asia/Kabul": "Кабул",
  "Asia/Pyongyang": "Пхеньян",
  "Europe/Amsterdam": "Амстердам",
  "Europe/Athens": "Афины",
  "Europe/Belgrade": "Белград",
  "Europe/Berlin": "Берлин",
  "Europe/Bratislava": "Братислава",
  "Europe/Brussels": "Брюссель",
  "Europe/Bucharest": "Бухарест",
  "Europe/Budapest": "Будапешт",
  "Europe/Chisinau": "Кишинёв",
  "Europe/Copenhagen": "Копенгаген",
  "Europe/Dublin": "Дублин",
  "Europe/Helsinki": "Хельсинки",
  "Europe/Istanbul": "Стамбул, Анкара",
  "Europe/Kyiv": "Киев, Одесса, Львов",
  "Europe/Lisbon": "Лиссабон",
  "Europe/Ljubljana": "Любляна",
  "Europe/London": "Лондон",
  "Europe/Madrid": "Мадрид, Барселона",
  "Europe/Minsk": "Минск",
  "Europe/Oslo": "Осло",
  "Europe/Paris": "Париж",
  "Europe/Podgorica": "Подгорица, Будва",
  "Europe/Prague": "Прага",
  "Europe/Riga": "Рига",
  "Europe/Rome": "Рим, Милан",
  "Europe/Sarajevo": "Сараево",
  "Europe/Skopje": "Скопье",
  "Europe/Sofia": "София, Варна",
  "Europe/Stockholm": "Стокгольм",
  "Europe/Tallinn": "Таллин",
  "Europe/Tirane": "Тирана",
  "Europe/Vienna": "Вена",
  "Europe/Vilnius": "Вильнюс",
  "Europe/Warsaw": "Варшава",
  "Europe/Zagreb": "Загреб",
  "Europe/Zurich": "Цюрих, Женева",
  "Atlantic/Reykjavik": "Рейкьявик",
  "Africa/Cairo": "Каир, Хургада, Шарм-эш-Шейх",
  "Africa/Casablanca": "Касабланка, Марракеш",
  "Africa/Lagos": "Лагос",
  "Africa/Nairobi": "Найроби",
  "Africa/Johannesburg": "Йоханнесбург, Кейптаун",
  "Africa/Addis_Ababa": "Аддис-Абеба",
  "Africa/Accra": "Аккра",
  "Africa/Dar_es_Salaam": "Дар-эс-Салам, Занзибар",
  "Africa/Kampala": "Кампала",
  "Africa/Abidjan": "Абиджан",
  "Africa/Dakar": "Дакар",
  "Africa/Luanda": "Луанда",
  "Africa/Harare": "Хараре",
  "Africa/Lusaka": "Лусака",
  "Africa/Maputo": "Мапуту",
  "Africa/Windhoek": "Виндхук",
  "Africa/Khartoum": "Хартум",
  "Africa/Tripoli": "Триполи",
  "America/Bogota": "Богота",
  "America/Caracas": "Каракас",
  "America/Lima": "Лима",
  "America/La_Paz": "Ла-Пас",
  "America/Santiago": "Сантьяго",
  "America/Montevideo": "Монтевидео",
  "America/Asuncion": "Асунсьон",
  "America/Havana": "Гавана",
  "America/Guayaquil": "Кито, Гуаякиль",
  "America/Santo_Domingo": "Санто-Доминго, Пунта-Кана",
  "America/Nassau": "Нассау",
  "Pacific/Auckland": "Окленд, Веллингтон",
  "Pacific/Fiji": "Сува",
  "Indian/Maldives": "Мале",
  "Indian/Mauritius": "Порт-Луи",
  "Indian/Mahe": "Виктория",
  "Indian/Antananarivo": "Антананариву",
};

/** Countries with several zones: the locale data names these by city only, so the country is added. */
const COUNTRY_ZONES: Array<[string, string[]]> = [
  ["Россия", [
    "Europe/Moscow", "Europe/Kaliningrad", "Europe/Samara", "Europe/Kirov", "Europe/Volgograd", "Europe/Astrakhan", "Europe/Saratov",
    "Europe/Ulyanovsk", "Asia/Yekaterinburg", "Asia/Omsk", "Asia/Novosibirsk", "Asia/Barnaul", "Asia/Tomsk", "Asia/Novokuznetsk",
    "Asia/Krasnoyarsk", "Asia/Irkutsk", "Asia/Chita", "Asia/Yakutsk", "Asia/Khandyga", "Asia/Vladivostok", "Asia/Ust-Nera",
    "Asia/Magadan", "Asia/Sakhalin", "Asia/Srednekolymsk", "Asia/Kamchatka", "Asia/Anadyr",
  ]],
  ["Казахстан", ["Asia/Almaty", "Asia/Aqtau", "Asia/Aqtobe", "Asia/Atyrau", "Asia/Oral", "Asia/Qostanay", "Asia/Qyzylorda"]],
  ["Индонезия", ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "Asia/Pontianak"]],
  ["Малайзия", ["Asia/Kuching"]],
  ["Китай", ["Asia/Urumqi"]],
  ["Узбекистан", ["Asia/Samarkand"]],
  ["Монголия", ["Asia/Ulaanbaatar", "Asia/Hovd"]],
  ["Испания", ["Africa/Ceuta", "Atlantic/Canary"]],
  ["Португалия", ["Atlantic/Azores", "Atlantic/Madeira"]],
  ["Германия", ["Europe/Busingen"]],
  ["Кипр", ["Asia/Nicosia", "Asia/Famagusta"]],
  ["США", [
    "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix", "America/Anchorage",
    "America/Detroit", "America/Boise", "America/Juneau", "America/Sitka", "America/Nome", "America/Adak", "America/Yakutat",
    "America/Metlakatla", "America/Menominee", "America/Indiana/", "America/Kentucky/", "America/North_Dakota/", "Pacific/Honolulu",
  ]],
  ["Канада", [
    "America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/St_Johns",
    "America/Regina", "America/Moncton", "America/Glace_Bay", "America/Goose_Bay", "America/Whitehorse", "America/Dawson",
    "America/Dawson_Creek", "America/Fort_Nelson", "America/Creston", "America/Cambridge_Bay", "America/Inuvik", "America/Iqaluit",
    "America/Rankin_Inlet", "America/Resolute", "America/Swift_Current", "America/Blanc-Sablon", "America/Atikokan",
  ]],
  ["Мексика", [
    "America/Mexico_City", "America/Cancun", "America/Tijuana", "America/Monterrey", "America/Merida", "America/Mazatlan",
    "America/Chihuahua", "America/Ciudad_Juarez", "America/Hermosillo", "America/Matamoros", "America/Ojinaga", "America/Bahia_Banderas",
  ]],
  ["Бразилия", [
    "America/Sao_Paulo", "America/Araguaina", "America/Bahia", "America/Belem", "America/Boa_Vista", "America/Campo_Grande",
    "America/Cuiaba", "America/Eirunepe", "America/Fortaleza", "America/Maceio", "America/Manaus", "America/Noronha",
    "America/Porto_Velho", "America/Recife", "America/Rio_Branco", "America/Santarem",
  ]],
  ["Аргентина", ["America/Argentina/"]],
  ["Чили", ["America/Punta_Arenas", "America/Coyhaique", "Pacific/Easter"]],
  ["Австралия", ["Australia/"]],
  ["Новая Зеландия", ["Pacific/Chatham"]],
  ["Гренландия", ["America/Nuuk", "America/Danmarkshavn", "America/Scoresbysund", "America/Thule"]],
  ["Антарктида", ["Antarctica/"]],
];

function countryOf(id: string): string | null {
  for (const [country, zones] of COUNTRY_ZONES) {
    if (zones.some((z) => (z.endsWith("/") ? id.startsWith(z) : id === z))) return country;
  }
  return null;
}

/** The runtime's Russian name for a zone: a country ("Малайзия") or a city ("Москва"). */
function localeName(id: string, at: Date): string | null {
  try {
    const part = new Intl.DateTimeFormat("ru", { timeZone: id, timeZoneName: "shortGeneric" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    return part && !/^(GMT|UTC)/.test(part) ? part : null;
  } catch {
    return null;
  }
}

/** Last part of the IANA name as a readable fallback ("America/Port_of_Spain" → "Port of Spain"). */
function idName(id: string): string {
  return (id.split("/").pop() ?? id).replace(/_/g, " ");
}

export function tzName(id: string, at: Date = new Date()): string {
  if (id === "UTC") return "Всемирное время (UTC)";
  const base = localeName(id, at) ?? idName(id);
  const city = CITY[id];
  const country = countryOf(id);
  // Several-zone countries: the locale name is a city, so the country comes from our list.
  if (country) return `${city ?? base}${(city ?? base).includes(country) ? "" : `, ${country}`}`;
  return city ? `${city}, ${base}` : base;
}

/** "UTC+8", "UTC+5:30", "UTC−3", "UTC+0". */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? "−" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

export function tzLabel(opt: TzOption): string {
  return `${formatOffset(opt.o)} · ${opt.n}`;
}

/** "летом UTC+2" when the clock moves in summer, "зимой UTC+10" when summer time is on now. */
export function tzSeasonNote(opt: TzOption): string | null {
  if (opt.s === undefined) return null;
  return `${opt.s > opt.o ? "летом" : "зимой"} ${formatOffset(opt.s)}`;
}

export function makeTzOption(id: string, at: Date = new Date()): TzOption {
  const ms = at.getTime();
  const o = tzOffsetMinutes(id, ms);
  // Offsets in mid-January and mid-July of this year: different means the zone has summer time.
  const year = at.getUTCFullYear();
  const jan = tzOffsetMinutes(id, Date.UTC(year, 0, 15));
  const jul = tzOffsetMinutes(id, Date.UTC(year, 6, 15));
  const other = jan === jul ? undefined : o === jan ? jul : o === jul ? jan : undefined;
  return other === undefined ? { id, o, n: tzName(id, at) } : { id, o, n: tzName(id, at), s: other };
}

function allZoneIds(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["Asia/Kuala_Lumpur", "Europe/Moscow", "Europe/Kiev", "Europe/London", "America/New_York"];
  }
}

export function sortTzOptions(list: TzOption[]): TzOption[] {
  return [...list].sort((a, b) => a.o - b.o || a.n.localeCompare(b.n, "ru"));
}

let cache: { hour: number; list: TzOption[] } | null = null;

/**
 * Every time zone, west → east, plus UTC. `extra` keeps a stored zone that the runtime list
 * lacks (it stays selectable). Cached for an hour: offsets only move at summer-time switches.
 */
export function timezoneOptions(extra: Array<string | null | undefined> = [], at: Date = new Date()): TzOption[] {
  const hour = Math.floor(at.getTime() / 3_600_000);
  if (!cache || cache.hour !== hour) {
    const ids = new Set(allZoneIds().map(modernTz));
    ids.add("UTC");
    cache = { hour, list: sortTzOptions([...ids].map((id) => makeTzOption(id, at))) };
  }
  const missing = extra
    .filter((z): z is string => !!z)
    .map(modernTz)
    .filter((z, i, all) => all.indexOf(z) === i && !cache!.list.some((o) => o.id === z));
  return missing.length ? sortTzOptions([...cache.list, ...missing.map((id) => makeTzOption(id, at))]) : cache.list;
}

/** The option for a stored or detected zone, whichever of its names it uses. */
export function findTz(list: TzOption[], id: string | null | undefined): TzOption | undefined {
  if (!id) return undefined;
  const want = modernTz(id);
  return list.find((o) => o.id === want);
}

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/−/g, "-").replace(/[_/]/g, " ");
}

const OFFSET_QUERY = /^(?:utc|gmt)?([+-])?(\d{1,2})(?::?(\d{2}))?$/;

/** Search by city, country, English name or offset ("+8", "-3", "5:30", "utc+1"). Every word must match. */
export function matchTz(opt: TzOption, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = norm(`${opt.n} ${opt.id}`);
  return words.every((w) => {
    const m = OFFSET_QUERY.exec(w);
    if (m) {
      const minutes = (Number(m[2]) * 60 + Number(m[3] ?? 0)) * (m[1] === "-" ? -1 : 1);
      return opt.o === minutes;
    }
    return text.includes(w) || (w.length >= 3 && norm(formatOffset(opt.o)).includes(w));
  });
}
