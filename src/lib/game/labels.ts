/** Display helpers shared by the game screens and the feed. */
import { formatMinutes, plural } from "../utils/dates";
import { fmt, round } from "../utils/num";
import type { RecordFormat } from "./records";

export const WORKOUT_LABEL: Record<string, string> = {
  run: "Бег",
  ride: "Велосипед",
  walk: "Прогулка",
  hike: "Поход",
  swim: "Плавание",
  strength: "Силовая",
  hiit: "Интервальная",
  mobility: "Растяжка и йога",
  cardio: "Кардио",
  other: "Тренировка",
};

export function workoutLabel(type: string | null | undefined): string {
  return WORKOUT_LABEL[type ?? "other"] ?? "Тренировка";
}

export function formatRecord(value: number, format: RecordFormat): string {
  switch (format) {
    case "minutes":
      return formatMinutes(value);
    case "ms":
      return `${round(value, 0)} мс`;
    case "km":
      return `${fmt(value, 1)} км`;
    case "days":
      return `${value} ${plural(value, ["день", "дня", "дней"])}`;
    case "points":
      return `${fmt(value)} ${plural(Math.round(value), ["очко", "очка", "очков"])}`;
    default:
      return fmt(value);
  }
}

/** Deterministic avatar color from a user id. */
const AVATAR_COLORS = ["#257de0", "#f47230", "#0aac23", "#a855f7", "#e11d74", "#0891b2", "#ca8a04", "#dc3c3d"];
export function avatarColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export const AVATAR_CHOICES = ["🦊", "🐻", "🐼", "🐯", "🦁", "🐨", "🐸", "🐧", "🦉", "🐬", "🦄", "🐝", "🌵", "🌻", "🔥", "⚡", "🌊", "🏔️", "🚴", "🏃", "🧘", "🏊", "💪", "🎯"];

export const REACTIONS = ["👏", "🔥", "💪", "❤️", "😮"] as const;
export type Reaction = (typeof REACTIONS)[number];
