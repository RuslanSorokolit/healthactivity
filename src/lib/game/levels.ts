/**
 * Levels from lifetime points (XP). Each level costs a bit more than the previous one:
 * about 3 good days for level 2, three weeks for level 5, ~80 days for level 10.
 */

export function levelCost(level: number): number {
  return 300 + 150 * (level - 1);
}

/** XP needed to reach `level` from zero. */
export function xpForLevel(level: number): number {
  let xp = 0;
  for (let l = 1; l < level; l++) xp += levelCost(l);
  return xp;
}

const TITLES: Array<[number, string]> = [
  [1, "Новичок"],
  [2, "Разминка"],
  [4, "В движении"],
  [6, "Атлет"],
  [9, "Железный"],
  [12, "Чемпион"],
  [16, "Мастер"],
  [21, "Легенда"],
];

export function levelTitle(level: number): string {
  let title = TITLES[0][1];
  for (const [from, t] of TITLES) if (level >= from) title = t;
  return title;
}

export interface LevelInfo {
  level: number;
  title: string;
  xp: number;
  /** XP at the start of the current level and at the next one. */
  floor: number;
  next: number;
  progress: number;
}

export function levelFor(xp: number): LevelInfo {
  let level = 1;
  let floor = 0;
  while (xp >= floor + levelCost(level)) {
    floor += levelCost(level);
    level += 1;
  }
  const next = floor + levelCost(level);
  return { level, title: levelTitle(level), xp, floor, next, progress: (xp - floor) / (next - floor) };
}
