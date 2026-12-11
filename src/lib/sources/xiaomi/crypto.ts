/**
 * Request signing and encryption of the Xiaomi cloud (api.io.mi.com), the same scheme the
 * Xiaomi Home app uses: the form is RC4-encrypted with sha256(ssecurity + nonce) and signed
 * with SHA-1. Ported from SmartScaleConnect (MIT, github.com/AlexxIT/SmartScaleConnect,
 * pkg/xiaomi/auth.go). Pure functions, so they can be unit-tested without the network.
 */
import { createHash, randomBytes } from "node:crypto";

/** RC4 with the first 1024 bytes of the key stream dropped ("RC4-drop[1024]"). */
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let a = 0;
  let b = 0;
  const next = () => {
    a = (a + 1) & 0xff;
    b = (b + s[a]) & 0xff;
    [s[a], s[b]] = [s[b], s[a]];
    return s[(s[a] + s[b]) & 0xff];
  };
  for (let k = 0; k < 1024; k++) next();
  const out = new Uint8Array(data.length);
  for (let k = 0; k < data.length; k++) out[k] = data[k] ^ next();
  return out;
}

/** 8 random bytes + the current minute since 1970 (big-endian uint32). */
export function genNonce(nowMs = Date.now(), random: Uint8Array = randomBytes(8)): Buffer {
  const nonce = Buffer.alloc(12);
  Buffer.from(random).copy(nonce, 0, 0, 8);
  nonce.writeUInt32BE(Math.floor(nowMs / 60_000) >>> 0, 8);
  return nonce;
}

export function signedNonce(ssecurityB64: string, nonce: Uint8Array): Buffer {
  return createHash("sha256").update(Buffer.from(ssecurityB64, "base64")).update(nonce).digest();
}

export function signature(method: string, path: string, data: string, rc4Hash: string | null, signed: Uint8Array): string {
  let s = `${method}&${path}&data=${data}`;
  if (rc4Hash != null) s += `&rc4_hash__=${rc4Hash}`;
  s += `&${Buffer.from(signed).toString("base64")}`;
  return createHash("sha1").update(s).digest("base64");
}

const enc = (key: Uint8Array, text: string) => Buffer.from(rc4(key, Buffer.from(text, "utf8"))).toString("base64");

/**
 * The encrypted form for one API call. `path` is the part after "/app" (for example
 * "/home/device_list"); `data` is the JSON parameter string.
 */
export function encryptForm(path: string, data: string, ssecurityB64: string, nonce: Buffer = genNonce()): { form: URLSearchParams; signed: Buffer } {
  const signed = signedNonce(ssecurityB64, nonce);
  const hash = signature("POST", path, data, null, signed);
  const encData = enc(signed, data);
  const encHash = enc(signed, hash);
  const form = new URLSearchParams();
  form.set("data", encData);
  form.set("rc4_hash__", encHash);
  form.set("signature", signature("POST", path, encData, encHash, signed));
  form.set("_nonce", nonce.toString("base64"));
  return { form, signed };
}

/** The response body is base64 of the RC4-encrypted JSON. */
export function decryptBody(bodyB64: string, signed: Uint8Array): string {
  return Buffer.from(rc4(signed, Buffer.from(bodyB64.trim(), "base64"))).toString("utf8");
}

/** Login answers start with "&&&START&&&" before the JSON. */
export function parseLoginJson(text: string): Record<string, unknown> | null {
  const body = text.startsWith("&&&START&&&") ? text.slice("&&&START&&&".length) : text;
  try {
    const v = JSON.parse(body);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
