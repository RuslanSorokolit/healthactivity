import { describe, expect, it } from "vitest";
import { PHOTO_PATH_RE, avatarPhotoPath, isPhotoAvatar, levelFrame, photoUrl, photoVersion } from "../photos";

const ID = "0829c0f8-aaf0-4b48-8a58-b5e7ecf3a41a";

describe("photos", () => {
  it("maps a photo avatar to its storage path", () => {
    expect(avatarPhotoPath(ID, "photo:mj0abc12")).toBe(`${ID}/avatar/mj0abc12.jpg`);
    expect(avatarPhotoPath(ID, "🏃")).toBeNull();
    expect(avatarPhotoPath(ID, null)).toBeNull();
    expect(avatarPhotoPath(ID, "photo:../x")).toBeNull();
    expect(isPhotoAvatar("photo:a")).toBe(true);
    expect(isPhotoAvatar("🔥")).toBe(false);
  });

  it("fits photo avatars into the 16-character profile column", () => {
    expect(`photo:${photoVersion()}`.length).toBeLessThanOrEqual(16);
  });

  it("accepts only the stored path shape", () => {
    expect(PHOTO_PATH_RE.test(`${ID}/avatar/mj0abc12.jpg`)).toBe(true);
    expect(PHOTO_PATH_RE.test(`${ID}/body/3f1c7a8e-1111-4222-8333-944455556666.jpg`)).toBe(true);
    expect(PHOTO_PATH_RE.test(`${ID}/workout/3f1c7a8e-1111-4222-8333-944455556666_mj0abc12.jpg`)).toBe(true);
    expect(PHOTO_PATH_RE.test(`${ID}/other/x.jpg`)).toBe(false);
    expect(PHOTO_PATH_RE.test(`${ID}/avatar/../x.jpg`)).toBe(false);
    expect(PHOTO_PATH_RE.test(`../${ID}/avatar/x.jpg`)).toBe(false);
    expect(photoUrl(`${ID}/avatar/a.jpg`)).toBe(`/api/photo?p=${encodeURIComponent(`${ID}/avatar/a.jpg`)}`);
  });

  it("gives frames by level", () => {
    expect(levelFrame(1).name).toBe("Бронза");
    expect(levelFrame(4).name).toBe("Бронза");
    expect(levelFrame(5).name).toBe("Серебро");
    expect(levelFrame(10).name).toBe("Золото");
    expect(levelFrame(19).name).toBe("Золото");
    expect(levelFrame(20).glow).toBe(true);
  });
});
