// Shared-token check for incoming connections.

import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time token comparison. Both sides are hashed first so the
 * comparison takes the same time whatever the lengths, and timingSafeEqual
 * never throws on a length mismatch.
 */
export function tokensMatch(given: string | undefined | null, expected: string): boolean {
  if (typeof given !== "string" || given.length === 0 || expected.length === 0) return false;
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** Pulls the token out of an `Authorization: Bearer <token>` header. */
export function extractBearerToken(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string") return undefined;
  const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  return match?.[1];
}

/** True when the request's Authorization header carries the expected token. */
export function isAuthorized(header: string | string[] | undefined, expected: string): boolean {
  return tokensMatch(extractBearerToken(header), expected);
}
