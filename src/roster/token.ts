// The roster token: what a staff launch page posts to /roster.csv.
//
// Same format and lifetime as the page's link token (lib/token.ts), but
// signed with its own key, derived from TOKEN_SECRET, so neither kind of
// token verifies as the other: a forwarded "Proceed to GitHub" link can't
// download the roster, and a roster token can't start a GitHub sign-in.
// Only staff pages carry one, and only in a form body, never in a URL.

import { createHmac } from "node:crypto";
import { signToken, type TokenPayload } from "../lib/token.js";

const KEY_LABEL = "octoroster roster-token v1";

/** The key roster tokens are signed and verified with. */
export function rosterTokenKey(tokenSecret: Buffer): Buffer {
  return createHmac("sha256", tokenSecret).update(KEY_LABEL).digest();
}

export function signRosterToken(
  tokenSecret: Buffer,
  payload: TokenPayload,
  options: Parameters<typeof signToken>[2] = {},
): string {
  return signToken(rosterTokenKey(tokenSecret), payload, options);
}
