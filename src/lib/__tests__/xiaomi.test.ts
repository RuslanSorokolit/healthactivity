import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptBody, encryptForm, genNonce, parseLoginJson, rc4 } from "../sources/xiaomi/crypto";
import { membersOf, mergeMembers, parseScaleItem, parseScaleItems, pickMember, toBodyRows } from "../sources/xiaomi/map";
import { compositionChange, compositionForPrompt, dedupeWeighings, fatZone, visceralZone, waterZone, type CompositionPoint } from "../body/composition";

describe("xiaomi crypto", () => {
  it("rc4 drops the first 1024 bytes (matches a reference ARC4)", () => {
    const key = createHash("sha256").update("test-key").digest();
    expect(Buffer.from(rc4(key, Buffer.from('{"hello":"world"}'))).toString("base64")).toBe("4yMLvc0De0mtL3BVggkdTIE=");
  });

  it("signs and encrypts a request exactly like the Xiaomi Home app (reference vectors)", () => {
    const ssecurity = Buffer.from(Array.from({ length: 16 }, (_, i) => i)).toString("base64");
    const nonce = genNonce(1_700_000_000_000, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(nonce.toString("base64")).toBe("AQIDBAUGBwgBsFUV");
    const data = '{"endTime":1,"beginTime":1700000000000,"model":"yunmai.scales.ms104","uid":"123","did":0,"accountId":0}';
    const { form, signed } = encryptForm("/eco/common/scale/getUserDataByPage", data, ssecurity, nonce);
    expect(form.get("data")).toBe(
      "J+nXtO28M5QLHBml/zzhA8p/uonlJ0WpIIn/KLLgs6Ac6dkxVY/OnFqUd96aKUtwY/PLDWVh+ADoxJW+0M1xLFBY6R8P89LmwchSYwyMlGYhm9oW8qDTKM9e5SwkvNVIqpwL4i7ykg==",
    );
    expect(form.get("rc4_hash__")).toBe("JvLo7sihK74tS1vdpHHzLp9Cuu3oJ2LEc+D4JQ==");
    expect(form.get("signature")).toBe("6TICI1IxczXwPW12SzAmAxp8z3M=");
    expect(form.get("_nonce")).toBe("AQIDBAUGBwgBsFUV");
    expect(decryptBody("J+nRte2NeMNeEgH5tm3wB8pz9ueuJUupNpq6ffGl7+QO47JcGA==", signed)).toBe('{"code":0,"message":"ok","result":[]}');
  });

  it("reads login answers with the &&&START&&& prefix", () => {
    expect(parseLoginJson('&&&START&&&{"code":0,"userId":5}')).toEqual({ code: 0, userId: 5 });
    expect(parseLoginJson("<html>")).toBeNull();
  });
});

// Shapes from the Xiaomi Home cloud (see SmartScaleConnect pkg/xiaomi/client.go).
const s400 = (createTime: number, name: string, extra: Record<string, unknown> = {}) => ({
  model: "yunmai.scales.ms104",
  uid: 123,
  accountId: 0,
  did: "blt.3.abc",
  createTime,
  fromSource: 1,
  data: JSON.stringify({
    weight: 87.8,
    bmi: 25.7,
    bfp: 22.9,
    bwp: 58.8,
    bmc: 3.7,
    ma: 55,
    slm: 63.9,
    bt: 4,
    pm: 11.6,
    vfl: 9,
    bmr: 1832,
    sbc: 80,
    heartRate: 73,
    smm: 37.6,
    pp: 13.2,
    bfm: 20.1,
    ffm: 67.6,
    reportFrom: "Regular",
    user: { name, height: 185 },
    ...extra,
  }),
});

describe("xiaomi scale mapping", () => {
  it("maps a full S400 weighing", () => {
    const r = parseScaleItem(s400(1_755_927_448_000, "Ruslan"))!;
    expect(r.member).toBe("Ruslan");
    expect(r.weight).toBe(87.8);
    expect(r.fat_pct).toBe(22.9);
    expect(r.muscle_kg).toBe(63.9);
    expect(r.composition).toMatchObject({
      bmi: 25.7,
      body_water_pct: 58.8,
      bone_mass_kg: 3.7,
      metabolic_age: 55,
      visceral_fat: 9,
      bmr_kcal: 1832,
      body_score: 80,
      heart_rate: 73,
      skeletal_muscle_kg: 37.6,
      protein_pct: 13.2,
    });
    expect(r.composition.extras).toMatchObject({ fat_mass_kg: 20.1, lean_mass_kg: 67.6, protein_kg: 11.6 });
    expect(r.key).toBe("blt.3.abc:1755927448000");
  });

  it("reads string values and the nested bodyResData analysis (fromSource 3)", () => {
    const r = parseScaleItem({
      did: "blt.3.x",
      createTime: 1_700_000_000_000,
      fromSource: 3,
      data: JSON.stringify({
        weight: "40.7",
        bmi: "19.1",
        heartRate: 70,
        time: "1700000000000",
        user: { name: "Liza" },
        bodyResData: JSON.stringify({ bfp: "12.1", slm: "32.2", bwp: "52.1", bmc: "1.6", vfl: "5", pp: "31", smm: "15.39", bmr: "1143", ma: "14", sbc: "86" }),
      }),
    })!;
    expect(r.weight).toBe(40.7);
    expect(r.fat_pct).toBe(12.1);
    expect(r.composition.visceral_fat).toBe(5);
    expect(r.composition.protein_pct).toBe(31);
    expect(r.member).toBe("Liza");
  });

  it("drops zeros, impossible values and items without weight", () => {
    const r = parseScaleItem(s400(1_700_000_000_000, "A", { bfp: 0, vfl: 99, bwp: 0, ma: 0, sbc: 0 }))!;
    expect(r.fat_pct).toBeNull();
    expect(r.composition.visceral_fat).toBeNull();
    expect(r.composition.body_water_pct).toBeNull();
    expect(parseScaleItem({ createTime: 1, data: "{}" })).toBeNull();
    expect(parseScaleItem({ createTime: 1_700_000_000_000, data: "not json" })).toBeNull();
  });

  it("reads Mi Fitness long names and seconds timestamps", () => {
    const r = parseScaleItem({
      sid: "blt.3.y",
      key: "weight",
      time: 1_732_550_224,
      value: JSON.stringify({ weight: 69.8, body_fat_rate: 19.6, moisture_rate: 51, bone_mass: 2.8, body_age: 36, muscle_mass: 53.3, protein_rate: 24.6, visceral_fat: 11, basal_metabolism: 1582, body_score: 82, bpm: 62, skeletal_muscle_mass: 24.2 }),
    })!;
    expect(r.time).toBe(1_732_550_224_000);
    expect(r.fat_pct).toBe(19.6);
    expect(r.composition).toMatchObject({ body_water_pct: 51, visceral_fat: 11, bmr_kcal: 1582, metabolic_age: 36, protein_pct: 24.6 });
  });

  it("splits a shared scale by profile and dates weighings in the person's time zone", () => {
    const items = [s400(Date.UTC(2026, 11, 10, 23, 30), "Ruslan"), s400(Date.UTC(2026, 11, 11, 0, 30), "Ruslan"), s400(Date.UTC(2026, 11, 11, 1, 0), "Liza", { weight: 55.1 })];
    const records = parseScaleItems(items);
    const members = membersOf(records);
    expect(members.map((m) => [m.name, m.count])).toEqual([
      ["Ruslan", 2],
      ["Liza", 1],
    ]);
    expect(members.find((m) => m.name === "Liza")?.weight).toBe(55.1);
    // Nothing is taken on a guess: only a picked profile or one named like the app user.
    expect(pickMember({}, members)).toBeNull();
    expect(pickMember({}, members, "Andrey")).toBeNull();
    expect(pickMember({ member: "Liza", member_chosen: true }, members)).toBe("Liza");
    expect(pickMember({ member: "Nobody", member_chosen: true }, members)).toBeNull();
    expect(pickMember({ member: null, member_chosen: true }, members, "Ruslan")).toBeNull();
    // An auto-picked (not chosen) member from an older run does not stick.
    expect(pickMember({ member: "Ruslan" }, members, "Liza")).toBe("Liza");
    // The app user's own profile is found in any alphabet.
    expect(pickMember({}, members, "Лиза")).toBe("Liza");
    expect(pickMember({}, members, "Руслан")).toBe("Ruslan");
    // 2026-12-11: the only profile was the wife's ("Lizzik") in the husband's account.
    const wife = membersOf(parseScaleItems([s400(Date.UTC(2026, 11, 10), "Lizzik", { weight: 76 })]));
    expect(pickMember({}, wife, "Ruslan")).toBeNull();
    expect(toBodyRows(parseScaleItems([s400(Date.UTC(2026, 11, 10), "Lizzik", { weight: 76 })]), null, "Asia/Kuala_Lumpur")).toEqual([]);
    const rows = toBodyRows(records, "Ruslan", "Asia/Kuala_Lumpur");
    expect(rows).toHaveLength(2);
    // 23:30 UTC on Dec 10 is 7:30 on Dec 11 in Kuala Lumpur.
    expect(rows[0].date).toBe("2026-12-11");
    expect(rows[0].source).toBe("xiaomi");
    const merged = mergeMembers(members, parseScaleItems([s400(Date.UTC(2026, 11, 12), "Liza", { weight: 55 }), s400(Date.UTC(2026, 11, 13), "Liza", { weight: 55 })]));
    expect(merged.map((m) => [m.name, m.count])).toEqual([
      ["Liza", 3],
      ["Ruslan", 2],
    ]);
    expect(merged.find((m) => m.name === "Liza")?.weight).toBe(55);
  });
});

const point = (date: string, weight: number, fat: number | null, muscle: number | null, extra: Partial<CompositionPoint> = {}): CompositionPoint => ({
  id: date,
  source: "xiaomi",
  date,
  measured_at: `${date}T00:00:00Z`,
  weight_kg: weight,
  body_fat_pct: fat,
  muscle_mass_kg: muscle,
  bmi: null,
  body_water_pct: null,
  visceral_fat: null,
  bmr_kcal: null,
  bone_mass_kg: null,
  protein_pct: null,
  skeletal_muscle_kg: null,
  metabolic_age: null,
  body_score: null,
  ...extra,
});

describe("body composition helpers", () => {
  it("zones follow sex- and age-specific ranges", () => {
    expect(fatZone(18, "male", 35)).toBe("normal");
    expect(fatZone(23, "male", 35)).toBe("high");
    expect(fatZone(26, "male", 35)).toBe("very_high");
    expect(fatZone(23, "female", 35)).toBe("normal");
    expect(fatZone(20, null, 35)).toBeNull();
    expect(visceralZone(9)).toBe("normal");
    expect(visceralZone(12)).toBe("high");
    expect(waterZone(48, "male")).toBe("low");
  });

  it("30-day change compares weekly averages (fat lost, muscle kept)", () => {
    const pts = [point("2026-11-05", 90, 25, 64), point("2026-11-08", 90, 25, 64), point("2026-12-06", 88, 23, 64), point("2026-12-10", 88, 23, 64)];
    const c = compositionChange(pts, "2026-12-10", 30)!;
    expect(c.weight_kg).toBe(-2);
    expect(c.fat_kg).toBeCloseTo(-2.3, 1);
    expect(c.muscle_kg).toBe(0);
    const block = compositionForPrompt(pts, "2026-12-10", "male", 40)!;
    expect(block.fat_zone).toBe("high");
    expect(block.weighings_30d).toBe(2);
    expect(compositionForPrompt([point("2026-09-01", 90, 25, 64)], "2026-12-10", "male", 40)).toBeNull();
  });

  it("shows a weighing that arrived from two sources once, keeping the scale analysis", () => {
    const apple = { source: "apple_health", measured_at: "2026-12-10T23:30:10Z", weight_kg: 87.8, body_fat_pct: null };
    const scale = { source: "xiaomi", measured_at: "2026-12-10T23:30:00Z", weight_kg: 87.8, body_fat_pct: 22.9 };
    const manual = { source: "manual", measured_at: "2026-12-10T23:31:00Z", weight_kg: 87.8, body_fat_pct: null };
    const out = dedupeWeighings([apple, scale, manual]);
    expect(out.map((p) => p.source).sort()).toEqual(["manual", "xiaomi"]);
    // Both with fat: the scale's own reading still wins over the copy.
    const garmin = { source: "garmin", measured_at: "2026-12-10T23:29:50Z", weight_kg: 87.8, body_fat_pct: 22.9 };
    expect(dedupeWeighings([garmin, scale]).map((p) => p.source)).toEqual(["xiaomi"]);
  });

  it("keeps only the corrected reading when one source sends two within minutes", () => {
    const typo = { source: "garmin", measured_at: "2026-12-10T08:20:18Z", weight_kg: 88, body_fat_pct: null };
    const fixed = { source: "garmin", measured_at: "2026-12-10T08:21:27Z", weight_kg: 94, body_fat_pct: null };
    const later = { source: "garmin", measured_at: "2026-12-10T20:00:00Z", weight_kg: 93.4, body_fat_pct: null };
    expect(dedupeWeighings([typo, fixed, later]).map((p) => p.weight_kg)).toEqual([94, 93.4]);
    // Two entries made in the app both stay: the person can delete the wrong one.
    const m1 = { source: "manual", measured_at: "2026-12-10T08:20:00Z", weight_kg: 88, body_fat_pct: null };
    const m2 = { source: "manual", measured_at: "2026-12-10T08:21:00Z", weight_kg: 94, body_fat_pct: null };
    expect(dedupeWeighings([m1, m2])).toHaveLength(2);
  });
});
