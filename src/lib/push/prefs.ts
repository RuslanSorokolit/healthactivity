// Notification settings. Safe to import on the client and the server.

export type NotifyKind = "challenges" | "morning" | "evening";

export interface NotifyPrefs {
  /** Invitations, proofs to judge, results. */
  challenges: boolean;
  /** The morning advice is ready. */
  morning: boolean;
  /** 21:00: tonight's bedtime from the plan. */
  evening: boolean;
}

export const DEFAULT_NOTIFY: NotifyPrefs = { challenges: true, morning: true, evening: false };

export function notifyOf(raw: unknown): NotifyPrefs {
  const r = (raw ?? {}) as Partial<Record<NotifyKind, unknown>>;
  const pick = (k: NotifyKind) => (typeof r[k] === "boolean" ? (r[k] as boolean) : DEFAULT_NOTIFY[k]);
  return { challenges: pick("challenges"), morning: pick("morning"), evening: pick("evening") };
}

export interface PushMessage {
  kind: NotifyKind | "test";
  title: string;
  body: string;
  /** Page to open on tap (same site). */
  url: string;
  /** Same tag replaces an earlier notification instead of stacking. */
  tag?: string;
}

/** Notification text is short on a lock screen: cut long bodies on a word. */
export function clip(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,.;:—–-]+$/, "")}…`;
}
