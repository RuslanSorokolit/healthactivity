/**
 * The free way to bring Apple Watch data in: a "Health Sync" shortcut in Apple's own
 * Shortcuts app (Быстрые команды). It reads Health with "Find Health Samples" and POSTs one
 * plain-text body built in a Text action, section by section:
 *
 *   #steps                 (grouped by day)
 *   2026-12-04             ← every sample's Start Date (ISO 8601), one per line
 *   2026-12-05
 *   8123                   ← then every sample's Value, in the same order
 *   10456
 *   #sleep
 *   2026-12-09T23:10:00+08:00   ← starts, then ends (ISO 8601 with time), then stages
 *   …
 *
 * A list variable in a Text action prints one item per line, so dates and values arrive
 * as two lists that are paired by position. "date | value" lines (a Repeat loop) work too.
 * The parser is deliberately lenient: the ready-made shortcut prints dates and numbers in the
 * phone's language (Russian, Ukrainian, English), and some people built it by hand.
 */
import type { BodyRow, DailyMetricRow, SleepRow, SourceBatch } from "../types";
import { emptyBatch } from "../types";
import { addDays, tzOffsetMinutes } from "../../utils/dates";
import { APPLE_STAGE_CODES, sleepStageOf, type SleepStage } from "../sleep-stages";
import { cycleDaysFrom, type AppleCycleDay } from "./cycle";

/** The name the app uses to start the shortcut (shortcuts://run-shortcut?name=…). */
export const SHORTCUT_NAME = "Health Sync";
export const SHORTCUT_RUN_URL = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}`;
/**
 * The ready-made shortcut (built by scripts/shortcut/build-health-sync.py, signed on a Mac).
 * It asks for the personal link once, while it is being added, so one file serves everyone.
 */
export const SHORTCUT_INSTALL_URL = "/shortcuts/health-sync.shortcut";
/**
 * The same shortcut shared from the Shortcuts app as an iCloud link. An installed iPhone web app
 * opens other sites in an in-app browser that shows a blank page for a .shortcut download, but an
 * iCloud page has a «Get Shortcut» button that opens the Shortcuts app. Empty = use the file.
 */
export const SHORTCUT_ICLOUD_URL: string = "https://www.icloud.com/shortcuts/f6b7871550f84974a742e26b2b136c3c";
/** Where «Установить команду» leads. */
export const SHORTCUT_GET_URL = SHORTCUT_ICLOUD_URL || SHORTCUT_INSTALL_URL;

/** Days older than this are ignored. */
const KEEP_DAYS = 120;

export type ShortcutSection = "steps" | "energy" | "exercise" | "distance" | "rhr" | "hrv" | "sleep" | "weight" | "cycle" | "water" | "vo2";

/** Header word (any language, any case) → section. Order matters: the first match wins. */
const SECTION_WORDS: Array<[RegExp, ShortcutSection]> = [
  [/menstr|cycle|цикл|месяч|менстр|місяч/, "cycle"],
  [/water|hydrat|вода|воды|води|жидк|рідин/, "water"],
  // Apple Watch «Cardio Fitness» (VO2max), optional.
  [/vo2|кардио|cardio|мпк/, "vo2"],
  [/sleep|сон|сна/, "sleep"],
  [/hrv|вариаб/, "hrv"],
  [/rhr|rest|покое|пульс/, "rhr"],
  [/energ|kcal|calor|калор|энерг/, "energy"],
  [/exerc|minute|упраж|минут|трен/, "exercise"],
  [/dist|рассто|дистан|km|км/, "distance"],
  [/weight|mass|вес|масса/, "weight"],
  [/step|шаг/, "steps"],
];

export function sectionOf(header: string): ShortcutSection | null {
  const h = header.toLowerCase();
  for (const [re, s] of SECTION_WORDS) if (re.test(h)) return s;
  return null;
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

const DATE_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;

export interface Stamp {
  date: string;
  /** "HH:MM:SS" wall-clock time, when the line had a time. */
  time: string | null;
  /** The instant, when the line had a time. */
  ms: number | null;
}

/**
 * Reads an ISO 8601 date or date-time. The calendar date is the phone's own (as written);
 * a time in UTC ("Z") is moved to the person's time zone first.
 */
export function readStamp(line: string, timeZone: string): Stamp | null {
  const m = DATE_RE.exec(line.trim());
  if (!m) return readLocaleStamp(line, timeZone);
  if (!m[2]) return { date: m[1], time: null, ms: null };
  const sec = m[4] ?? "00";
  const off = m[5];
  if (off && !/^z$/i.test(off)) {
    const o = off.includes(":") ? off : `${off.slice(0, 3)}:${off.slice(3)}`;
    const ms = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${sec}${o}`);
    return Number.isFinite(ms) ? { date: m[1], time: `${m[2]}:${m[3]}:${sec}`, ms } : null;
  }
  if (off) {
    const ms = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${sec}Z`);
    if (!Number.isFinite(ms)) return null;
    const local = new Date(ms + tzOffsetMinutes(timeZone, ms) * 60_000).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 19), ms };
  }
  // No offset at all: the time is the person's wall clock.
  const guess = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${sec}Z`);
  if (!Number.isFinite(guess)) return null;
  const ms = guess - tzOffsetMinutes(timeZone, guess) * 60_000;
  return { date: m[1], time: `${m[2]}:${m[3]}:${sec}`, ms };
}

/** Russian, English and Ukrainian month names (an iPhone may be set to any of them). */
const MONTHS: Array<[RegExp, number]> = [
  [/^(янв|jan|січ)/, 1], [/^(фев|feb|лют)/, 2], [/^(мар|mar|бер)/, 3], [/^(апр|apr|квіт)/, 4], [/^(ма[йя]|may|трав)/, 5], [/^(июн|jun|черв)/, 6],
  [/^(июл|jul|лип)/, 7], [/^(авг|aug|серп)/, 8], [/^(сен|sep|вер)/, 9], [/^(окт|oct|жовт)/, 10], [/^(ноя|nov|лист)/, 11], [/^(дек|dec|груд)/, 12],
];

function monthOf(word: string): number | null {
  const w = word.toLowerCase();
  return MONTHS.find(([re]) => re.test(w))?.[1] ?? null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Dates the phone prints when "ISO 8601" was not chosen: "10 дек. 2026 г., 7:30",
 * "10 декабря 2026 г. в 07:30", "10.12.2026, 07:30", "Dec 10, 2026 at 7:30 AM".
 */
function readLocaleStamp(line: string, timeZone: string): Stamp | null {
  const s = line.trim().toLowerCase().replace(/\u202f|\u00a0/g, " ");
  let y: number | null = null;
  let mo: number | null = null;
  let d: number | null = null;
  let rest = "";
  let m = /^(\d{1,2})\s+([a-zа-яёіїєґ]+)\.?,?\s+(\d{4})(.*)$/.exec(s);
  if (m) [d, mo, y, rest] = [Number(m[1]), monthOf(m[2]), Number(m[3]), m[4]];
  else if ((m = /^([a-zа-яёіїєґ]+)\.?\s+(\d{1,2}),?\s+(\d{4})(.*)$/.exec(s))) [mo, d, y, rest] = [monthOf(m[1]), Number(m[2]), Number(m[3]), m[4]];
  else if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(.*)$/.exec(s))) [d, mo, y, rest] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4]];
  else return null;
  if (!mo || !d || !y || mo > 12 || d > 31) return null;
  const date = `${y}-${pad(mo)}-${pad(d)}`;
  const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm|дп|пп)?/.exec(rest);
  if (!t) return { date, time: null, ms: null };
  let h = Number(t[1]);
  if ((t[4] === "pm" || t[4] === "пп") && h < 12) h += 12;
  if ((t[4] === "am" || t[4] === "дп") && h === 12) h = 0;
  const time = `${pad(h)}:${t[2]}:${t[3] ?? "00"}`;
  const guess = Date.parse(`${date}T${time}Z`);
  if (!Number.isFinite(guess)) return null;
  return { date, time, ms: guess - tzOffsetMinutes(timeZone, guess) * 60_000 };
}

/**
 * "8123", "8 123", "512,3" (Russian decimal comma), "6,543" (English thousands), "52 уд/мин".
 * `max` decides between a decimal comma and a thousands separator.
 */
export function readNumber(line: string, max = Infinity): number | null {
  const s = line
    .trim()
    .replace(/(\d)[\s\u00a0\u202f'’](?=\d{3}(?!\d))/g, "$1")
    .match(/^-?\d+(?:[.,]\d+)*(?=\s*[^\d.,]*$)/)?.[0];
  if (!s) return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    const thousands = Number(s.replace(/,/g, ""));
    if (Number.isFinite(thousands) && thousands <= max) return thousands;
  }
  const v = Number(s.replace(/,(?=\d+$)/, ".").replace(/,/g, ""));
  return Number.isFinite(v) ? v : null;
}

type Stage = SleepStage;

/** A sleep stage word in any of the phone's languages; unknown words come back as "unknown". */
export const stageOf = sleepStageOf;

// ---------------------------------------------------------------------------
// Payload → sections
// ---------------------------------------------------------------------------

interface RawSection {
  stamps: Stamp[];
  numbers: number[];
  texts: string[];
  /** Lines that carried their own date: "date | value" or "start | end | stage". */
  rows: Array<{ stamps: Stamp[]; number: number | null; text: string | null }>;
  /** Units the phone printed ("kg", "lb", "mi", "kJ"…), on their own lines or after a value. */
  units: Unit[];
}

export type Unit = "kg" | "lb" | "st" | "g" | "km" | "mi" | "m" | "ft" | "yd" | "kcal" | "kj" | "ml" | "l" | "floz" | "cup";

const UNIT_WORDS: Array<[RegExp, Unit]> = [
  [/^(kg|кг|kilo|kilos|kilogram[a-zа-яёіїєґ]*|килограм[a-zа-яёіїєґ]*|кілограм[a-zа-яёіїєґ]*)$/, "kg"],
  [/^(lb|lbs|pound[a-zа-яёіїєґ]*|фунт[a-zа-яёіїєґ]*)$/, "lb"],
  [/^(st|stone|stones)$/, "st"],
  [/^(g|г|гр|gram[a-zа-яёіїєґ]*|грам[a-zа-яёіїєґ]*)$/, "g"],
  [/^(km|км|kilomet[a-zа-яёіїєґ]*|километр[a-zа-яёіїєґ]*|кілометр[a-zа-яёіїєґ]*)$/, "km"],
  [/^(mi|mile[a-zа-яёіїєґ]*|мил[a-zа-яёіїєґ]*|миль)$/, "mi"],
  [/^(m|м|meter[a-zа-яёіїєґ]*|metre[a-zа-яёіїєґ]*|метр[a-zа-яёіїєґ]*)$/, "m"],
  [/^(ft|feet|foot|фут[a-zа-яёіїєґ]*)$/, "ft"],
  [/^(yd|yds|yard[a-zа-яёіїєґ]*|ярд[a-zа-яёіїєґ]*)$/, "yd"],
  [/^(kcal|cal|ккал|кал|kilocal[a-zа-яёіїєґ]*|килокал[a-zа-яёіїєґ]*|кілокал[a-zа-яёіїєґ]*)$/, "kcal"],
  [/^(kj|кдж|kilojoule[a-zа-яёіїєґ]*|килоджоул[a-zа-яёіїєґ]*|кілоджоул[a-zа-яёіїєґ]*)$/, "kj"],
  [/^(ml|мл|millilit[a-zа-яёіїєґ]*|миллилитр[a-zа-яёіїєґ]*|мілілітр[a-zа-яёіїєґ]*)$/, "ml"],
  [/^(l|л|lit(er|re)s?|литр[a-zа-яёіїєґ]*|літр[a-zа-яёіїєґ]*)$/, "l"],
  [/^(fl ?oz|fl_oz_us|fluid ?ounces?|унц[a-zа-яёіїєґ]*)$/, "floz"],
  [/^(cups?|cup_us|чаш[a-zа-яёіїєґ]*)$/, "cup"],
];

/** "kg", "lb", "Kilometers", «ккал»… → a unit; anything else → null. */
export function unitOf(text: string): Unit | null {
  const w = text.trim().toLowerCase().replace(/[.\s]+$/g, "").replace(/^[.\s]+/, "");
  if (!w || w.length > 16) return null;
  return UNIT_WORDS.find(([re]) => re.test(w))?.[1] ?? null;
}

/** The unit most lines of a section were in, if any. */
function unitOfSection(sec: RawSection): Unit | null {
  const n = new Map<Unit, number>();
  for (const u of sec.units) n.set(u, (n.get(u) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const MAX_VALUE: Record<ShortcutSection, number> = {
  steps: 200_000,
  energy: 20_000,
  exercise: 1_440,
  distance: 500_000,
  rhr: 200,
  hrv: 400,
  sleep: 10,
  weight: 400,
  cycle: 5,
  water: 10_000,
  vo2: 95,
};

const METRES: Partial<Record<Unit, number>> = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048, yd: 0.9144 };
const KILOS: Partial<Record<Unit, number>> = { kg: 1, lb: 0.45359237, st: 6.35029318, g: 0.001 };
const WATER_ML: Partial<Record<Unit, number>> = { ml: 1, l: 1000, floz: 29.5735, cup: 236.588 };

/** Accepts the plain text, or JSON whose string fields hold sections (key = section name). */
export function shortcutText(body: string): string {
  const t = body.trim();
  if (!t.startsWith("{") && !t.startsWith('"')) return t;
  try {
    const parsed: unknown = JSON.parse(t);
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.entries(parsed as Record<string, unknown>)
        .map(([k, v]) => {
          const text = Array.isArray(v) ? v.map(String).join("\n") : typeof v === "string" || typeof v === "number" ? String(v) : "";
          return text.trim().startsWith("#") ? text : `#${k}\n${text}`;
        })
        .join("\n");
    }
  } catch {
    /* not JSON: use as text */
  }
  return t;
}

function splitSections(text: string, timeZone: string): Map<ShortcutSection, RawSection> {
  const out = new Map<ShortcutSection, RawSection>();
  let cur: RawSection | null = null;
  let curName: ShortcutSection | null = null;
  for (const rawLine of text.split(/\r?\n|\u2028/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const header = /^#+\s*(.+)$/.exec(line);
    if (header) {
      curName = sectionOf(header[1]);
      cur = curName ? (out.get(curName) ?? { stamps: [], numbers: [], texts: [], rows: [], units: [] }) : null;
      if (curName && cur) out.set(curName, cur);
      continue;
    }
    if (!cur || !curName) continue;
    const parts = line.split(/\s*[|;\t]\s*/).filter(Boolean);
    if (parts.length >= 2) {
      const stamps = parts.map((p) => readStamp(p, timeZone)).filter((s): s is Stamp => s != null);
      if (stamps.length) {
        const rest = parts.filter((p) => !readStamp(p, timeZone));
        const n = rest.length ? readNumber(rest[0], MAX_VALUE[curName]) : null;
        cur.rows.push({ stamps, number: n, text: rest[0] ?? null });
        continue;
      }
    }
    const stamp = readStamp(line, timeZone);
    if (stamp) {
      cur.stamps.push(stamp);
      continue;
    }
    const n = readNumber(line, MAX_VALUE[curName]);
    if (n != null) {
      cur.numbers.push(n);
      const tail = /[^\d.,\s'’][^\d]*$/.exec(line)?.[0];
      const u = tail ? unitOf(tail) : null;
      if (u) cur.units.push(u);
      continue;
    }
    const u = curName === "sleep" ? null : unitOf(line);
    if (u) cur.units.push(u);
    else cur.texts.push(line);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sections → rows
// ---------------------------------------------------------------------------

export interface ShortcutResult {
  batch: SourceBatch;
  from: string | null;
  to: string | null;
  /** Days or nights read per section, for the settings card and the sync log. */
  counts: Partial<Record<ShortcutSection, number>>;
  /** Short codes of what looked wrong (shown as hints in settings). */
  problems: string[];
  /** Sleep stage words nobody taught the parser (counted as light sleep when they fill gaps). */
  unknownStages: string[];
  /** Menstrual flow by day (optional #cycle section; private). */
  cycle: AppleCycleDay[];
  /** Water drunk by day, ml (optional #water section). */
  water: Array<{ date: string; ml: number }>;
}

export interface Pair {
  stamp: Stamp;
  value: number;
}

function pairsOf(sec: RawSection, problems: string[], name: string): Pair[] {
  const pairs: Pair[] = sec.rows.filter((r) => r.number != null).map((r) => ({ stamp: r.stamps[0], value: r.number! }));
  if (sec.stamps.length || sec.numbers.length) {
    if (sec.stamps.length !== sec.numbers.length) problems.push(`${name}_mismatch`);
    const n = Math.min(sec.stamps.length, sec.numbers.length);
    for (let i = 0; i < n; i++) pairs.push({ stamp: sec.stamps[i], value: sec.numbers[i] });
  }
  return pairs;
}

interface Interval {
  s: number;
  e: number;
  stage: Stage;
  start: Stamp;
  end: Stamp;
}

/** Total length of the union of intervals, in minutes. */
function unionMin(list: Interval[]): number {
  const sorted = [...list].sort((a, b) => a.s - b.s);
  let total = 0;
  let cs = -Infinity;
  let ce = -Infinity;
  for (const i of sorted) {
    if (i.s > ce) {
      if (ce > cs) total += ce - cs;
      cs = i.s;
      ce = i.e;
    } else if (i.e > ce) ce = i.e;
  }
  if (ce > cs) total += ce - cs;
  return Math.round(total / 60_000);
}

function sleepIntervals(sec: RawSection, problems: string[], unknownWords: Set<string>): Interval[] {
  const out: Interval[] = [];
  const stageNoting = (text: string): Stage => {
    const st = stageOf(text);
    if (st === "unknown") unknownWords.add(text.trim().slice(0, 40));
    return st;
  };
  for (const r of sec.rows) {
    if (r.stamps.length >= 2) out.push(toInterval(r.stamps[0], r.stamps[1], r.text ? stageNoting(r.text) : "asleep"));
  }
  const n = Math.floor(sec.stamps.length / 2);
  if (n > 0) {
    if (sec.stamps.length % 2) problems.push("sleep_dates_odd");
    // Stages arrive as words ("Core", "Глубокий"), or as Apple's numeric codes.
    const codes = sec.texts.length === 0 && sec.numbers.length === n && sec.numbers.every((v) => Number.isInteger(v) && v >= 0 && v <= 5);
    const stages: Stage[] = codes ? sec.numbers.map((v) => APPLE_STAGE_CODES[v]) : sec.texts.map(stageNoting);
    if (stages.length && stages.length !== n) problems.push("sleep_mismatch");
    for (let i = 0; i < n; i++) out.push(toInterval(sec.stamps[i], sec.stamps[n + i], stages[i] ?? "asleep"));
  }
  if ([...sec.stamps, ...sec.rows.flatMap((r) => r.stamps)].some((s) => s.ms == null)) problems.push("sleep_no_time");
  // The same sample can come twice (two runs pasted together); drop exact repeats.
  const seen = new Set<string>();
  return out.filter((i) => {
    const k = `${i.s}|${i.e}|${i.stage}`;
    if (!Number.isFinite(i.s) || !Number.isFinite(i.e) || i.e <= i.s || i.e - i.s > 24 * 3600_000 || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function toInterval(start: Stamp, end: Stamp, stage: Stage): Interval {
  return { s: start.ms ?? NaN, e: end.ms ?? NaN, stage, start, end };
}

const STAGED: Stage[] = ["deep", "rem", "core"];

/** How much of `u` the intervals in `list` cover, in ms. */
function overlapMs(u: Interval, list: Interval[]): number {
  let total = 0;
  let reached = u.s;
  for (const i of [...list].sort((a, b) => a.s - b.s)) {
    const s0 = Math.max(i.s, reached);
    const e0 = Math.min(i.e, u.e);
    if (e0 > s0) {
      total += e0 - s0;
      reached = e0;
    }
  }
  return total;
}

/** Groups sleep samples into nights (a gap over 3 h starts a new one), dated by the wake-up day. */
export function nightsFrom(intervals: Interval[]): SleepRow[] {
  const sorted = [...intervals].sort((a, b) => a.s - b.s);
  const sessions: Interval[][] = [];
  let cur: Interval[] = [];
  let curEnd = -Infinity;
  for (const i of sorted) {
    if (cur.length && i.s - curEnd > 3 * 3600_000) {
      sessions.push(cur);
      cur = [];
    }
    cur.push(i);
    curEnd = Math.max(curEnd, i.e);
  }
  if (cur.length) sessions.push(cur);

  const byDate = new Map<string, SleepRow>();
  for (const s of sessions) {
    const staged = s.filter((i) => STAGED.includes(i.stage));
    const asleep = s.filter((i) => i.stage === "asleep");
    // A stage word nobody listed (a new language, a renamed stage): when it fills the gaps
    // between known stages it is a stage too, so it counts as light sleep; when it covers them
    // (like "in bed" does) it is left out. Without known stages it counts as plain sleep.
    const unknown = s.filter((i) => i.stage === "unknown");
    if (unknown.length && staged.length) {
      const known = [...staged];
      for (const u of unknown) if (overlapMs(u, known) < 0.5 * (u.e - u.s)) staged.push({ ...u, stage: "core" });
    } else asleep.push(...unknown);
    const inBed = s.filter((i) => i.stage === "inbed");
    const awake = s.filter((i) => i.stage === "awake");
    const sleepish = staged.length ? staged : asleep.length ? asleep : inBed;
    if (!sleepish.length) continue;
    let total = staged.length ? unionMin(staged) : asleep.length ? unionMin(asleep) : unionMin(inBed) - unionMin(awake);
    if (total < 30) continue;
    total = Math.min(total, 16 * 60);
    const first = sleepish.reduce((a, b) => (b.s < a.s ? b : a));
    const last = sleepish.reduce((a, b) => (b.e > a.e ? b : a));
    const sum = (st: Stage) => unionMin(staged.filter((i) => i.stage === st));
    const wakes = awake.filter((a) => a.s > first.s && a.e < last.e).length;
    const row: SleepRow = {
      date: last.end.date,
      source: "apple_health",
      start_at: new Date(first.s).toISOString(),
      end_at: new Date(last.e).toISOString(),
      bedtime_local: first.start.time,
      wake_local: last.end.time,
      total_min: total,
      deep_min: staged.length ? sum("deep") : null,
      light_min: staged.length ? sum("core") : null,
      rem_min: staged.length ? sum("rem") : null,
      awake_min: awake.length ? unionMin(awake) : null,
      awake_count: awake.length ? wakes : null,
      extras: { in_bed_min: inBed.length ? unionMin(inBed) : null, via: "shortcut" },
    };
    const prev = byDate.get(row.date);
    if (!prev || (row.total_min ?? 0) > (prev.total_min ?? 0)) byDate.set(row.date, row);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export type HrvWindow = "sleep" | "night" | "day";

/** Before this local hour, a sample with no night around it still counts as a night one. */
const NIGHT_UNTIL = "09:00:00";

/**
 * The day's HRV from Apple's samples. The watch measures HRV every couple of hours, day and
 * night, and daytime readings are much lower (moving, talking, coffee). Readiness compares
 * like with like, as Garmin, Oura and Whoop do: the night's average. So a day's value is the
 * average of the samples taken during that night's sleep (window "sleep"); while the night
 * hasn't reached the phone yet, of the samples between midnight and 9:00 ("night"). A day with
 * daytime readings only (the watch was off at night) keeps their average marked "day", which
 * readiness leaves out. Samples without a time (hand-built shortcuts) give the day's average.
 */
export function hrvByNight(pairs: Pair[], nights: SleepRow[]): Array<{ date: string; hrv_ms: number; window: HrvWindow | null; day_avg: number }> {
  const windows = nights
    .map((n) => ({ date: n.date, s: Date.parse(n.start_at ?? ""), e: Date.parse(n.end_at ?? "") }))
    .filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e));
  const nightDates = new Set(nights.map((n) => n.date));
  const all = new Map<string, number[]>();
  const inNight = new Map<string, { list: number[]; window: HrvWindow }>();
  const untimed = new Set<string>();
  for (const p of pairs) {
    const date = p.stamp.date;
    all.set(date, [...(all.get(date) ?? []), p.value]);
    if (p.stamp.ms == null) {
      untimed.add(date);
      continue;
    }
    const w = windows.find((x) => p.stamp.ms! >= x.s && p.stamp.ms! <= x.e);
    const key = w ? w.date : !nightDates.has(date) && (p.stamp.time ?? "99") < NIGHT_UNTIL ? date : null;
    if (!key) continue;
    const cur = inNight.get(key) ?? { list: [], window: w ? "sleep" : "night" };
    cur.list.push(p.value);
    inNight.set(key, cur);
  }
  const avg = (v: number[]) => Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10;
  const out: Array<{ date: string; hrv_ms: number; window: HrvWindow | null; day_avg: number }> = [];
  for (const date of new Set([...all.keys(), ...inNight.keys()])) {
    const dayList = all.get(date) ?? [];
    const night = inNight.get(date);
    const dayAvg = dayList.length ? avg(dayList) : avg(night!.list);
    if (night) out.push({ date, hrv_ms: avg(night.list), window: night.window, day_avg: dayAvg });
    else if (untimed.has(date)) out.push({ date, hrv_ms: dayAvg, window: null, day_avg: dayAvg });
    else out.push({ date, hrv_ms: dayAvg, window: "day", day_avg: dayAvg });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Turns the shortcut's text into unified rows. `today` is the person's local date.
 * Day totals (steps, energy, minutes) come grouped by day; the oldest day of a list may
 * be cut by the "last 7 days" window, so it is left out when newer days are present.
 */
export function parseShortcut(body: string, timeZone: string, today: string): ShortcutResult {
  const problems: string[] = [];
  const sections = splitSections(shortcutText(body), timeZone);
  const oldest = addDays(today, -KEEP_DAYS);
  const newest = addDays(today, 1);
  const ok = (date: string) => date >= oldest && date <= newest;
  const counts: Partial<Record<ShortcutSection, number>> = {};

  const days = new Map<string, DailyMetricRow>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) {
      d = { date, source: "apple_health", extras: { via: "shortcut" } };
      days.set(date, d);
    }
    return d;
  };

  const SUMS: Array<[ShortcutSection, "steps" | "active_kcal" | "intensity_moderate_min" | "distance_m"]> = [
    ["steps", "steps"],
    ["energy", "active_kcal"],
    ["exercise", "intensity_moderate_min"],
    ["distance", "distance_m"],
  ];
  for (const [name, col] of SUMS) {
    const sec = sections.get(name);
    if (!sec) continue;
    const totals = new Map<string, number>();
    for (const p of pairsOf(sec, problems, name)) {
      if (!ok(p.stamp.date) || p.value < 0 || p.value > MAX_VALUE[name]) continue;
      totals.set(p.stamp.date, (totals.get(p.stamp.date) ?? 0) + p.value);
    }
    const dates = [...totals.keys()].sort();
    const keep = dates.length >= 2 ? dates.slice(1) : dates;
    const unit = unitOfSection(sec);
    for (const date of keep) {
      let v = totals.get(date)!;
      if (name === "distance") {
        if (unit) v *= METRES[unit] ?? 1000;
        // No unit printed: Health gives km (or miles); anything under 300 is not metres.
        else if (v < 300) v *= 1000;
      }
      if (name === "energy" && unit === "kj") v /= 4.184;
      day(date)[col] = Math.round(v);
    }
    counts[name] = keep.length;
  }

  // Sleep first: the nights tell which HRV samples were taken in sleep.
  const sleepSec = sections.get("sleep");
  const unknownWords = new Set<string>();
  const allNights = sleepSec ? nightsFrom(sleepIntervals(sleepSec, problems, unknownWords)).filter((n) => ok(n.date)) : [];

  // Resting heart rate: Apple keeps one value per day and works it out again as the day goes on.
  // Today's value is so far only from the night (lower than a whole day's), so it is marked
  // as not final; readiness leaves it out until the day is over.
  const rhrSec = sections.get("rhr");
  if (rhrSec) {
    const acc = new Map<string, { sum: number; n: number }>();
    for (const p of pairsOf(rhrSec, problems, "rhr")) {
      if (!ok(p.stamp.date) || p.value <= 0 || p.value > MAX_VALUE.rhr) continue;
      const a = acc.get(p.stamp.date) ?? { sum: 0, n: 0 };
      a.sum += p.value;
      a.n += 1;
      acc.set(p.stamp.date, a);
    }
    for (const [date, a] of acc) {
      const d = day(date);
      d.resting_hr = Math.round(a.sum / a.n);
      d.extras = { ...(d.extras ?? {}), rhr_partial: date >= today };
    }
    counts.rhr = acc.size;
  }

  const hrvSec = sections.get("hrv");
  if (hrvSec) {
    const rows = hrvByNight(
      pairsOf(hrvSec, problems, "hrv").filter((p) => ok(p.stamp.date) && p.value > 0 && p.value <= MAX_VALUE.hrv),
      allNights,
    );
    for (const r of rows) {
      const d = day(r.date);
      d.hrv_ms = r.hrv_ms;
      d.hrv_method = "sdnn";
      d.extras = { ...(d.extras ?? {}), hrv_window: r.window, hrv_day_avg: r.day_avg };
    }
    counts.hrv = rows.length;
  }

  // VO2max (Cardio Fitness): the day's value goes into extras.
  const vo2Sec = sections.get("vo2");
  if (vo2Sec) {
    const byDate = new Map<string, number>();
    for (const p of pairsOf(vo2Sec, problems, "vo2")) {
      if (!ok(p.stamp.date) || p.value < 10 || p.value > 95) continue;
      byDate.set(p.stamp.date, p.value);
    }
    for (const [date, v] of byDate) {
      const d = day(date);
      d.extras = { ...(d.extras ?? {}), vo2max: Math.round(v * 10) / 10 };
    }
    counts.vo2 = byDate.size;
  }

  const batch = emptyBatch();
  batch.daily = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));

  if (sleepSec) {
    if (unknownWords.size) problems.push("sleep_unknown_stage");
    // The oldest night may be cut by the window; it was sent complete on an earlier day.
    batch.sleep = allNights.length >= 2 ? allNights.slice(1) : allNights;
    counts.sleep = batch.sleep.length;
  }

  const weightSec = sections.get("weight");
  if (weightSec) {
    const byDate = new Map<string, Pair>();
    const toKg = KILOS[unitOfSection(weightSec) ?? "kg"] ?? 1;
    for (const raw of pairsOf(weightSec, problems, "weight")) {
      const p = { ...raw, value: raw.value * toKg };
      if (!ok(p.stamp.date) || p.value < 20 || p.value > 400) continue;
      byDate.set(p.stamp.date, p);
    }
    batch.body = [...byDate.values()].map(
      (p): BodyRow => ({
        source: "apple_health",
        source_record_id: `day:${p.stamp.date}`,
        measured_at: p.stamp.ms != null ? new Date(p.stamp.ms).toISOString() : `${p.stamp.date}T00:00:00Z`,
        date: p.stamp.date,
        weight_kg: Math.round(p.value * 100) / 100,
      }),
    );
    counts.weight = batch.body.length;
  }

  // Menstrual flow: start dates, then values (words in the phone's language, or codes).
  let cycle: AppleCycleDay[] = [];
  const cycleSec = sections.get("cycle");
  if (cycleSec) {
    const values: unknown[] = cycleSec.texts.length ? cycleSec.texts : cycleSec.numbers;
    const samples: Array<{ date: string; value: unknown }> = cycleSec.rows.map((r) => ({ date: r.stamps[0].date, value: r.text ?? r.number }));
    if (cycleSec.stamps.length !== values.length) problems.push("cycle_mismatch");
    for (let i = 0; i < Math.min(cycleSec.stamps.length, values.length); i++) samples.push({ date: cycleSec.stamps[i].date, value: values[i] });
    cycle = cycleDaysFrom(samples.filter((x) => ok(x.date)));
    counts.cycle = cycle.length;
  }

  // Water: start dates, then amounts (ml unless the phone printed another unit).
  let water: Array<{ date: string; ml: number }> = [];
  const waterSec = sections.get("water");
  if (waterSec) {
    const toMl = WATER_ML[unitOfSection(waterSec) ?? "ml"] ?? 1;
    const totals = new Map<string, number>();
    for (const p of pairsOf(waterSec, problems, "water")) {
      const ml = p.value * toMl;
      if (!ok(p.stamp.date) || ml <= 0 || ml > 5000) continue;
      totals.set(p.stamp.date, (totals.get(p.stamp.date) ?? 0) + ml);
    }
    const dates = [...totals.keys()].sort();
    // The oldest day may be cut by the window (it was sent complete earlier).
    water = (dates.length >= 2 ? dates.slice(1) : dates).map((date) => ({ date, ml: Math.round(Math.min(MAX_VALUE.water, totals.get(date)!)) }));
    counts.water = water.length;
  }

  if (!sections.size) problems.push("no_sections");
  const dates = [...batch.daily.map((d) => d.date), ...batch.sleep.map((s) => s.date), ...batch.body.map((b) => b.date)].sort();
  return { batch, from: dates[0] ?? null, to: dates.at(-1) ?? null, counts, problems: [...new Set(problems)], unknownStages: [...unknownWords], cycle, water };
}
