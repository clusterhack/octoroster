// Short-lived signed tokens that carry a user's identity from the Canvas
// iframe to the GitHub tab and the status check, without cookies.
//
// Format: base64url(JSON {userId, courseId, exp}) "." base64url(HMAC-SHA256)
// The MAC covers the encoded payload part exactly as transmitted.

import { createHmac, timingSafeEqual } from "node:crypto";

export interface TokenPayload {
  userId: string;
  courseId: string;
}

/**
 * How long a launch page's link token stays valid. Long enough for a
 * student who leaves the page open for a while; once it expires, the
 * student reopens Octoroster from Canvas to get a fresh one.
 */
export const TOKEN_TTL_MS = 30 * 60 * 1000;

/** Longest token accepted; real ones are ~150 characters. */
const MAX_TOKEN_LENGTH = 1024;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

interface Clock {
  /** Current time in epoch milliseconds (defaults to Date.now). */
  now?: () => number;
}

function mac(secret: Buffer, payloadPart: string): Buffer {
  return createHmac("sha256", secret).update(payloadPart).digest();
}

export function signToken(
  secret: Buffer,
  payload: TokenPayload,
  options: Clock & { ttlMs?: number } = {},
): string {
  const now = (options.now ?? Date.now)();
  const exp = now + (options.ttlMs ?? TOKEN_TTL_MS);
  const body = JSON.stringify({
    userId: payload.userId,
    courseId: payload.courseId,
    exp,
  });
  const payloadPart = Buffer.from(body, "utf8").toString("base64url");
  return `${payloadPart}.${mac(secret, payloadPart).toString("base64url")}`;
}

/** Returns the payload, or null if the token is malformed, forged or expired. */
export function verifyToken(
  secret: Buffer,
  token: string,
  options: Clock = {},
): TokenPayload | null {
  if (token.length > MAX_TOKEN_LENGTH) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadPart = "", sigPart = ""] = parts;
  if (!BASE64URL.test(payloadPart) || !BASE64URL.test(sigPart)) return null;

  // Compare the encoded text, not decoded bytes: base64url decoding ignores
  // the final character's padding bits, so several spellings would decode
  // to the same MAC. Only the canonical one is accepted.
  const expected = Buffer.from(
    mac(secret, payloadPart).toString("base64url"),
    "ascii",
  );
  const actual = Buffer.from(sigPart, "ascii");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }

  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return null;
  }
  const { userId, courseId, exp } = data as Record<string, unknown>;
  if (
    typeof userId !== "string" ||
    userId === "" ||
    typeof courseId !== "string" ||
    courseId === "" ||
    typeof exp !== "number"
  ) {
    return null;
  }

  const now = (options.now ?? Date.now)();
  if (now >= exp) return null;

  return { userId, courseId };
}
