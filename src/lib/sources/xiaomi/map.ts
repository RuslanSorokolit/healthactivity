/**
 * Xiaomi scale weighings → body_measurements rows. Pure functions (unit-tested).
 *
 * Xiaomi Home returns pages of items { model, uid, accountId, did, createTime (ms), data, fromSource }.
 * `data` is a JSON string whose shape depends on the scale family (fromSource 1/2/3, see
 * SmartScaleConnect pkg/xiaomi/client.go): short keys such as bfp (fat %), bwp (water %),
 * bmc (bone kg), slm (muscle kg), vfl (visceral fat), bmr, ma (metabolic age), sbc (score),
 * sometimes nested in a `bodyResData` JSON string, plus `user.name` (whose weighing it is).
 * Mi Fitness uses long names (body_fat_rate, moisture_rate…); both are read here.
 */
import type { BodyComposition, BodyRow } from "../types";
import { localDate } from "../../utils/dates";

export interface ScaleRecord {
  /** Stable id of the weighing: "<scale>:<createTime>". */
  key: string;
  /** When it was measured (UTC ms). */
  time: number;
  /** Profile name on the scale (family members share one scale); "" when unknown. */
  member: string;
  model: string | null;
  weight: number | null;
  fat_pct: number | null;
  muscle_kg: number | null;
  composition: BodyComposition;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseJson(v: unknown): Obj | null {
  if (isObj(v)) return v;
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const parsed = JSON.parse(v);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** First positive number among the keys (scales send 0 for "not measured"). */
function pick(o: Obj, ...keys: string[]): number | null {
  for (const k of keys) {
    const n = num(o[k]);
    if (n != null && n > 0) return n;
  }
  return null;
}

/** Keeps a value only inside the range the database accepts; anything else is a misreading. */
function within(v: number | null, min: number, max: number, digits = 1): number | null {
  if (v == null || v < min || v > max) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** One cloud item → a weighing, or null when it has no usable weight. */
export function parseScaleItem(item: unknown): ScaleRecord | null {
  if (!isObj(item)) return null;
  const data = parseJson(item.data) ?? parseJson(item.value) ?? {};
  const nested = parseJson(data.bodyResData);
  const d: Obj = { ...data, ...(nested ?? {}) };
  // A weight-only reading has no nested analysis; the outer weight is the one to trust.
  if (nested && data.weight != null) d.weight = data.weight;

  let weight = pick(d, "weight");
  if (weight != null && weight > 1000) weight = weight / 1000; // grams
  weight = within(weight, 20, 400, 2);
  if (weight == null) return null;

  const createTime = num(item.createTime) ?? num(item.time) ?? num(d.time);
  if (createTime == null || createTime <= 0) return null;
  // createTime is ms; Mi Fitness and some fields use seconds.
  const time = createTime < 1e11 ? createTime * 1000 : createTime;

  const user = isObj(d.user) ? d.user : {};
  const member = typeof user.name === "string" ? user.name.trim().slice(0, 60) : "";

  const fat = within(pick(d, "bfp", "body_fat_rate", "fatRate"), 2, 75);
  let muscle = pick(d, "slm", "muscle_mass");
  if (muscle != null && muscle >= weight) muscle = null;
  const proteinPct = pick(d, "pp", "protein_rate") ?? (() => {
    const kg = pick(d, "pm", "protein_mass");
    return kg != null ? (kg / weight) * 100 : null;
  })();
  const extras: Obj = {};
  const extra = (name: string, ...keys: string[]) => {
    const v = pick(d, ...keys);
    if (v != null) extras[name] = Math.round(v * 100) / 100;
  };
  extra("fat_mass_kg", "bfm", "fat_mass");
  extra("lean_mass_kg", "ffm", "fat_free_body");
  extra("water_kg", "bwm", "body_moisture_mass");
  extra("protein_kg", "pm", "protein_mass");
  extra("ideal_weight_kg", "swt", "standard_weight_v2", "standard_weight");
  extra("whr", "whr");
  extra("body_type", "bt", "somatotype", "body_shape");
  extra("impedance", "bodyRes", "impedance");
  if (typeof d.reportFrom === "string") extras.report_from = d.reportFrom;

  const scale = String(item.did ?? item.sn ?? item.sid ?? item.model ?? "scale");
  return {
    key: `${scale}:${Math.round(time)}`,
    time,
    member,
    model: typeof item.model === "string" ? item.model : null,
    weight,
    fat_pct: fat,
    muscle_kg: within(muscle, 5, 300),
    composition: {
      bmi: within(pick(d, "bmi"), 8, 80),
      body_water_pct: within(pick(d, "bwp", "moisture_rate", "bodyWaterRate"), 20, 85),
      visceral_fat: within(pick(d, "vfl", "visceral_fat", "visceralFat"), 1, 60),
      bmr_kcal: within(pick(d, "bmr", "basal_metabolism", "metabolism"), 500, 5000, 0),
      bone_mass_kg: within(pick(d, "bmc", "bone_mass", "boneMass"), 0.5, 10, 2),
      protein_pct: within(proteinPct, 3, 40),
      skeletal_muscle_kg: within(pick(d, "smm", "skeletal_muscle_mass"), 5, 100, 2),
      metabolic_age: within(pick(d, "ma", "body_age"), 10, 100, 0),
      body_score: within(pick(d, "sbc", "body_score"), 1, 100, 0),
      heart_rate: within(pick(d, "heartRate", "bpm"), 25, 220, 0),
      extras,
    },
  };
}

export function parseScaleItems(items: unknown[]): ScaleRecord[] {
  const out = new Map<string, ScaleRecord>();
  for (const it of items) {
    const r = parseScaleItem(it);
    if (r) out.set(r.key, r);
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

export interface ScaleMember {
  name: string;
  count: number;
  /** Last weighing (UTC ms). */
  last: number;
  /** Weight at the last weighing, kg: helps the person tell whose profile it is. */
  weight?: number | null;
}

/** Profiles on the scale, the most used first. */
export function membersOf(records: ScaleRecord[]): ScaleMember[] {
  const by = new Map<string, ScaleMember>();
  for (const r of records) {
    const m = by.get(r.member) ?? { name: r.member, count: 0, last: 0, weight: null };
    m.count += 1;
    if (r.time >= m.last) {
      m.last = r.time;
      m.weight = r.weight;
    }
    by.set(r.member, m);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

/** Adds new weighings to stored counts (without re-reading the whole history). */
export function mergeMembers(members: ScaleMember[], fresh: ScaleRecord[]): ScaleMember[] {
  const by = new Map(members.map((m) => [m.name, { ...m }]));
  for (const m of membersOf(fresh)) {
    const prev = by.get(m.name);
    const newer = !prev || m.last >= prev.last;
    by.set(m.name, prev ? { name: m.name, count: prev.count + m.count, last: Math.max(prev.last, m.last), weight: newer ? m.weight : prev.weight } : m);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

const LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "ye", ё: "e", ж: "zh", з: "z", и: "i", і: "i", ї: "yi", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/** "Руслан", "ruslan " and "Ruslan" all become "ruslan". */
export function nameKey(name: string): string {
  return [...name.toLowerCase()].map((c) => LATIN[c] ?? c).join("").replace(/[^a-z0-9]/g, "");
}

/**
 * Whose weighings to import into this person's account. Only a profile the person picked, or one
 * named like them in the app ("Руслан" = "Ruslan"), is ever imported: a Xiaomi account can hold
 * another family member's weighings (on 2026-12-11 a wife's profile landed in the husband's
 * account because the only profile was taken automatically). Null = nothing until they pick.
 */
export function pickMember(
  cfg: { member?: string | null; member_chosen?: boolean },
  members: ScaleMember[],
  personName?: string | null,
): string | null {
  if (cfg.member_chosen) return cfg.member != null && members.some((m) => m.name === cfg.member) ? cfg.member : null;
  const me = personName ? nameKey(personName) : "";
  if (me.length < 3) return null;
  const same =
    members.find((m) => nameKey(m.name) === me) ??
    members.find((m) => {
      const k = nameKey(m.name);
      return k.length >= 3 && (k.startsWith(me) || me.startsWith(k));
    });
  return same?.name ?? null;
}

/** Rows of one profile; null = no profile picked yet, so nothing. */
export function toBodyRows(records: ScaleRecord[], member: string | null, timeZone: string): BodyRow[] {
  if (member == null) return [];
  return records
    .filter((r) => r.member === member)
    .map((r) => ({
      source: "xiaomi" as const,
      source_record_id: r.key,
      measured_at: new Date(r.time).toISOString(),
      date: localDate(timeZone, new Date(r.time)),
      weight_kg: r.weight,
      body_fat_pct: r.fat_pct,
      muscle_mass_kg: r.muscle_kg,
      composition: r.composition,
    }));
}
