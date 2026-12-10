import { addDays } from "../utils/dates";
import { round } from "../utils/num";

export interface LoadActivity {
  local_date: string;
  type: string;
  duration_s?: number | null;
  training_load?: number | null;
  hr_zones_s?: number[] | null;
  avg_hr?: number | null;
}

const TYPE_FACTOR: Record<string, number> = {
  run: 1.6, ride: 1.3, swim: 1.5, hiit: 1.8, strength: 1.3, cardio: 1.3, hike: 1.1, walk: 0.6, mobility: 0.4, other: 1,
};

/**
 * Training load of one activity, comparable across trackers:
 * Garmin's own EPOC-based load when present, else Edwards TRIMP from HR zones,
 * else duration × a per-sport intensity factor.
 */
export function activityLoad(a: LoadActivity): number {
  if (a.training_load != null && a.training_load > 0) return a.training_load;
  if (a.hr_zones_s && a.hr_zones_s.some((s) => s > 0)) {
    return round(a.hr_zones_s.reduce((sum, sec, i) => sum + (sec / 60) * (i + 1), 0), 1);
  }
  const min = (a.duration_s ?? 0) / 60;
  return round(min * (TYPE_FACTOR[a.type] ?? 1), 1);
}

export interface LoadSummary {
  acute7: number;
  chronicWeekly: number;
  acwr: number | null;
  yesterday: number;
  dailyAvg28: number;
  sessions7: number;
}

/** Acute (7 days) vs chronic (28 days, per week) load ending the day before `today`. */
export function loadSummary(activities: LoadActivity[], today: string): LoadSummary {
  const yesterday = addDays(today, -1);
  const from7 = addDays(today, -7);
  const from28 = addDays(today, -28);
  let acute = 0;
  let chronic = 0;
  let y = 0;
  let sessions = 0;
  for (const a of activities) {
    if (a.local_date >= today || a.local_date < from28) continue;
    const l = activityLoad(a);
    chronic += l;
    if (a.local_date >= from7) {
      acute += l;
      sessions++;
    }
    if (a.local_date === yesterday) y += l;
  }
  const chronicWeekly = chronic / 4;
  return {
    acute7: round(acute, 1),
    chronicWeekly: round(chronicWeekly, 1),
    acwr: chronicWeekly > 20 ? round(acute / chronicWeekly, 2) : null,
    yesterday: round(y, 1),
    dailyAvg28: round(chronic / 28, 1),
    sessions7: sessions,
  };
}
