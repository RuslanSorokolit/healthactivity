import "server-only";
import { createHash, randomBytes } from "node:crypto";

/** A random upload key for the personal Health Auto Export link (43 url-safe characters). */
export function newIngestKey(): string {
  return randomBytes(32).toString("base64url");
}

export function hashIngestKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export const INGEST_KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
