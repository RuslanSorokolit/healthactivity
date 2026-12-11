/** Claude spending summed per person and for the whole app (owner's page). */

export interface UsageRow {
  user_id: string;
  cost_usd: number | string | null;
  created_at: string;
  model?: string | null;
}

export interface Spend {
  day: number;
  week: number;
  month: number;
  /** Claude calls in 30 days. */
  calls: number;
  lastAt: string | null;
}

const EMPTY: Spend = { day: 0, week: 0, month: 0, calls: 0, lastAt: null };

export function summarizeUsage(rows: UsageRow[], nowMs: number): { people: Map<string, Spend>; app: Spend; byModel: Map<string, number> } {
  const people = new Map<string, Spend>();
  const app: Spend = { ...EMPTY };
  const byModel = new Map<string, number>();
  for (const r of rows) {
    const t = Date.parse(r.created_at);
    if (!Number.isFinite(t)) continue;
    const age = nowMs - t;
    if (age > 30 * 86_400_000 || age < -3600_000) continue;
    const cost = Number(r.cost_usd ?? 0) || 0;
    const p = people.get(r.user_id) ?? { ...EMPTY };
    for (const s of [p, app]) {
      s.month += cost;
      s.calls += 1;
      if (age <= 7 * 86_400_000) s.week += cost;
      if (age <= 86_400_000) s.day += cost;
      if (!s.lastAt || r.created_at > s.lastAt) s.lastAt = r.created_at;
    }
    people.set(r.user_id, p);
    if (r.model) byModel.set(r.model, (byModel.get(r.model) ?? 0) + cost);
  }
  return { people, app, byModel };
}

export function spendOf(map: Map<string, Spend>, id: string): Spend {
  return map.get(id) ?? EMPTY;
}

/** "$0.42", "$12", "< $0.01", "$0". */
export function usd(v: number): string {
  if (v <= 0) return "$0";
  if (v < 0.01) return "< $0.01";
  if (v >= 100) return `$${Math.round(v)}`;
  return `$${v.toFixed(2).replace(/\.00$/, "")}`;
}
