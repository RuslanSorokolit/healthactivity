// Personal photos: paths, URLs and avatar frames. Safe to import on the client and the server.

export const PHOTO_BUCKET = "photos";
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

export type PhotoKind = "avatar" | "body" | "workout";

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** <owner_id>/<kind>/<name>.jpg, the only shape the app stores. */
export const PHOTO_PATH_RE = new RegExp(`^${UUID_PART}/(avatar|body|workout)/[A-Za-z0-9_-]{1,80}\\.jpg$`);

/** Same-origin URL that serves a stored photo to whoever may see it. Paths never change, so it caches forever. */
export function photoUrl(path: string): string {
  return `/api/photo?p=${encodeURIComponent(path)}`;
}

/** profiles.avatar holds an emoji, or "photo:<version>" when the person uploaded a photo. */
export function avatarPhotoPath(userId: string, avatar: string | null | undefined): string | null {
  if (!avatar || !avatar.startsWith("photo:")) return null;
  const ver = avatar.slice(6);
  return /^[a-z0-9]{1,10}$/.test(ver) ? `${userId}/avatar/${ver}.jpg` : null;
}

export function isPhotoAvatar(avatar: string | null | undefined): boolean {
  return Boolean(avatar?.startsWith("photo:"));
}

/** A short, sortable version for file names: base36 milliseconds. */
export function photoVersion(now = Date.now()): string {
  return now.toString(36);
}

export interface LevelFrame {
  name: string;
  /** Level at which this frame starts. */
  from: number;
  background: string;
  badge: string;
  badgeText: string;
  glow: boolean;
}

export const LEVEL_FRAMES: LevelFrame[] = [
  { name: "Бронза", from: 1, background: "linear-gradient(135deg, #f6c99a 0%, #c27a3e 55%, #8a4b1f 100%)", badge: "#b4682d", badgeText: "#ffffff", glow: false },
  { name: "Серебро", from: 5, background: "linear-gradient(135deg, #ffffff 0%, #c3ccd8 50%, #8d99aa 100%)", badge: "#d5dce6", badgeText: "#1f2a3a", glow: false },
  { name: "Золото", from: 10, background: "linear-gradient(135deg, #fff1a8 0%, #f5c443 50%, #c98a00 100%)", badge: "#f5c443", badgeText: "#3d2a00", glow: false },
  { name: "Легенда", from: 20, background: "conic-gradient(from 200deg, #ffd34d, #ff6fb1, #a855f7, #4f8bff, #39d6c3, #ffd34d)", badge: "#8b5cf6", badgeText: "#ffffff", glow: true },
];

export function levelFrame(level: number): LevelFrame {
  let frame = LEVEL_FRAMES[0];
  for (const f of LEVEL_FRAMES) if (level >= f.from) frame = f;
  return frame;
}
