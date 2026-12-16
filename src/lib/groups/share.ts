/**
 * What a member shows to one group (group_members.share). Each person chooses per group:
 * a family may see the weight, friends may not. Missing keys mean the default below; the
 * SQL twin is public.group_share_on (migration group_sharing).
 */

export const SHARE_KEYS = ["activity", "sleep", "recovery", "body", "food", "alcohol", "cycle"] as const;
export type ShareKey = (typeof SHARE_KEYS)[number];
export type GroupShare = Record<ShareKey, boolean>;

/** On by default: what a family usually wants to see. Alcohol and the cycle are never on by themselves. */
export const DEFAULT_GROUP_SHARE: GroupShare = {
  activity: true,
  sleep: true,
  recovery: true,
  body: false,
  food: false,
  alcohol: false,
  cycle: false,
};

export const SHARE_INFO: Record<ShareKey, { label: string; detail: string; /** Personal: asked separately, never on by default. */ personal?: boolean }> = {
  activity: { label: "Активность", detail: "Шаги, активные минуты и тренировки" },
  sleep: { label: "Сон", detail: "Сколько вы спали и оценка сна" },
  recovery: { label: "Готовность и восстановление", detail: "Готовность, пульс покоя, HRV и Body Battery" },
  body: { label: "Вес", detail: "Последний вес и изменение за неделю" },
  food: { label: "Еда и вода", detail: "Калории за день и сколько выпито воды" },
  alcohol: { label: "Алкоголь", detail: "Сколько порций было вечером", personal: true },
  cycle: { label: "Цикл", detail: "Только фаза и день цикла, без подробностей", personal: true },
};

export function groupShareOf(raw: unknown): GroupShare {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<ShareKey, unknown>>;
  const out = { ...DEFAULT_GROUP_SHARE };
  for (const k of SHARE_KEYS) if (typeof s[k] === "boolean") out[k] = s[k] as boolean;
  return out;
}

/** The form's checkboxes → the stored object (every key written, so later default changes don't move anyone's choice). */
export function shareFromForm(get: (name: string) => unknown): GroupShare {
  const out = {} as GroupShare;
  for (const k of SHARE_KEYS) out[k] = get(`share_${k}`) === "on";
  return out;
}

/** «шаги, сон и готовность»: what the group will see, for the invitation card. */
export function sharedText(share: GroupShare, opts: { cycle?: boolean } = {}): string {
  const parts: string[] = [];
  if (share.activity) parts.push("шаги и тренировки");
  if (share.sleep) parts.push("сон");
  if (share.recovery) parts.push("готовность, пульс и HRV");
  if (share.body) parts.push("вес");
  if (share.food) parts.push("еду и воду");
  if (share.alcohol) parts.push("алкоголь");
  if (share.cycle && opts.cycle !== false) parts.push("фазу цикла");
  if (!parts.length) return "только очки, серии и награды";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} и ${parts.at(-1)}`;
}
