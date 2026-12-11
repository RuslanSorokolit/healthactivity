/**
 * Seasons: every calendar month is a season. Effort points of the month decide a personal tier
 * (fair for everyone: points are measured against each person's own goals) and a place among
 * everyone in the app. Pure, shared by the server and the pages.
 */
import { addDays, daysBetween } from "../utils/dates";

export interface Season {
  /** "2026-12". */
  id: string;
  start: string;
  end: string;
  days: number;
  /** "Декабрь". */
  name: string;
  /** "Декабрь 2026". */
  fullName: string;
}

const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

export function seasonOf(date: string): Season {
  const id = date.slice(0, 7);
  const start = `${id}-01`;
  const next = new Date(`${start}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const end = addDays(next.toISOString().slice(0, 10), -1);
  const name = MONTHS[Number(id.slice(5, 7)) - 1];
  return { id, start, end, days: daysBetween(start, end) + 1, name, fullName: `${name} ${id.slice(0, 4)}` };
}

export function previousSeason(s: Season): Season {
  return seasonOf(addDays(s.start, -1));
}

export interface Tier {
  /** 1..4 (0 = no tier yet). */
  level: number;
  name: string;
  emoji: string;
  /** Average effort points per day needed (the daily norm is 100). */
  perDay: number;
  color: string;
}

export const SEASON_TIERS: Tier[] = [
  { level: 1, name: "Бронза", emoji: "🥉", perDay: 30, color: "#d08a4f" },
  { level: 2, name: "Серебро", emoji: "🥈", perDay: 60, color: "#c9d1dc" },
  { level: 3, name: "Золото", emoji: "🥇", perDay: 90, color: "#f5c542" },
  { level: 4, name: "Алмаз", emoji: "💎", perDay: 120, color: "#7dd3fc" },
];

/**
 * Points needed for each tier. Someone who joined during the month only needs points for the
 * days they had: a new member can still reach gold in their first season.
 */
export function tierThresholds(season: Season, joinedOn: string | null): number[] {
  // Joined after the season (only a tracker's history counts): the whole month.
  const from = joinedOn && joinedOn > season.start && joinedOn <= season.end ? joinedOn : season.start;
  const days = daysBetween(from, season.end) + 1;
  return SEASON_TIERS.map((t) => t.perDay * days);
}

export function tierFor(points: number, thresholds: number[]): number {
  let level = 0;
  thresholds.forEach((t, i) => {
    if (points >= t) level = i + 1;
  });
  return level;
}

export interface TierProgress {
  tier: number;
  /** The next tier, if any. */
  next: Tier | null;
  /** Points still needed for it. */
  toNext: number;
  /** 0..1 from the current tier to the next. */
  progress: number;
}

export function tierProgress(points: number, thresholds: number[]): TierProgress {
  const tier = tierFor(points, thresholds);
  if (tier >= SEASON_TIERS.length) return { tier, next: null, toNext: 0, progress: 1 };
  const lo = tier === 0 ? 0 : thresholds[tier - 1];
  const hi = thresholds[tier];
  return { tier, next: SEASON_TIERS[tier], toNext: Math.max(0, hi - points), progress: Math.max(0, Math.min(1, (points - lo) / (hi - lo || 1))) };
}

/** Places by points; ties share a place; people with no points get none. */
export function rankSeason<T extends { points: number }>(rows: T[]): Array<T & { rank: number | null }> {
  const sorted = [...rows].sort((a, b) => b.points - a.points);
  let rank = 0;
  let prev: number | null = null;
  return sorted.map((r, i) => {
    if (r.points <= 0) return { ...r, rank: null };
    if (prev === null || r.points < prev) rank = i + 1;
    prev = r.points;
    return { ...r, rank };
  });
}

/**
 * A finished season is summed up once every time zone's last day has synced: from noon UTC on
 * the second day of the next month.
 */
export function seasonDue(s: Season, nowMs: number): boolean {
  return nowMs >= Date.parse(`${addDays(s.end, 2)}T12:00:00Z`);
}

/** Days left in the season, today included. */
export function daysLeft(s: Season, today: string): number {
  return today > s.end ? 0 : daysBetween(today < s.start ? s.start : today, s.end) + 1;
}
