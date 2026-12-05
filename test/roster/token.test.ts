import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TOKEN_TTL_MS, signToken, verifyToken } from "../../src/lib/token.js";
import { rosterTokenKey, signRosterToken } from "../../src/roster/token.js";

const SECRET = Buffer.alloc(32, 7);
const PAYLOAD = {
  userId: "aaaaaaaaaaaaaaaaaaaaaaaa",
  courseId: "bbbbbbbbbbbbbbbbbbbbbbbb",
};
const T0 = Date.UTC(2027, 0, 15, 10);
const at = (ms: number) => ({ now: () => ms });

describe("rosterTokenKey", () => {
  it("is HMAC-SHA256 of the label under TOKEN_SECRET", () => {
    expect(rosterTokenKey(SECRET)).toEqual(
      createHmac("sha256", SECRET)
        .update("octoroster roster-token v1")
        .digest(),
    );
  });

  it("differs from the secret and between secrets", () => {
    const key = rosterTokenKey(SECRET);
    expect(key).toHaveLength(32);
    expect(key.equals(SECRET)).toBe(false);
    expect(key.equals(rosterTokenKey(Buffer.alloc(32, 8)))).toBe(false);
  });
});

describe("signRosterToken", () => {
  it("verifies under the roster key, with the same payload", () => {
    const token = signRosterToken(SECRET, PAYLOAD, at(T0));
    expect(verifyToken(rosterTokenKey(SECRET), token, at(T0))).toEqual(PAYLOAD);
  });

  it("lasts as long as a link token", () => {
    const token = signRosterToken(SECRET, PAYLOAD, at(T0));
    const key = rosterTokenKey(SECRET);
    expect(verifyToken(key, token, at(T0 + TOKEN_TTL_MS - 1))).toEqual(PAYLOAD);
    expect(verifyToken(key, token, at(T0 + TOKEN_TTL_MS))).toBeNull();
  });

  it("is not a link token, and a link token is not a roster token", () => {
    const roster = signRosterToken(SECRET, PAYLOAD, at(T0));
    const link = signToken(SECRET, PAYLOAD, at(T0));
    expect(roster).not.toBe(link);
    expect(verifyToken(SECRET, roster, at(T0))).toBeNull();
    expect(verifyToken(rosterTokenKey(SECRET), link, at(T0))).toBeNull();
  });

  it("does not verify under another secret's roster key", () => {
    const token = signRosterToken(SECRET, PAYLOAD, at(T0));
    expect(
      verifyToken(rosterTokenKey(Buffer.alloc(32, 8)), token, at(T0)),
    ).toBeNull();
  });
});
