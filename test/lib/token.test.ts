import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TOKEN_TTL_MS, signToken, verifyToken } from "../../src/lib/token.js";

const SECRET = Buffer.alloc(32, 9);
const OTHER_SECRET = Buffer.alloc(32, 10);
const PAYLOAD = { userId: "665f1c2ab1e4a3d2c1b0a999", courseId: "course-42" };
const T0 = 1_800_000_000_000;
const at = (ms: number) => () => ms;

/** Signs an arbitrary payload part the way token.ts does, for forgery tests. */
function forge(payloadJson: string, secret = SECRET): string {
  const part = Buffer.from(payloadJson).toString("base64url");
  const sig = createHmac("sha256", secret).update(part).digest("base64url");
  return `${part}.${sig}`;
}

describe("signToken / verifyToken", () => {
  it("round-trips the payload", () => {
    const token = signToken(SECRET, PAYLOAD, { now: at(T0) });
    expect(verifyToken(SECRET, token, { now: at(T0) })).toEqual(PAYLOAD);
  });

  it("uses the real clock by default", () => {
    const token = signToken(SECRET, PAYLOAD);
    expect(verifyToken(SECRET, token)).toEqual(PAYLOAD);
    expect(
      verifyToken(SECRET, token, { now: () => Date.now() + TOKEN_TTL_MS + 1 }),
    ).toBeNull();
  });

  it("produces URL-safe tokens", () => {
    const token = signToken(
      SECRET,
      { userId: "ü/+?=&", courseId: "x".repeat(50) },
      { now: at(T0) },
    );
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(encodeURIComponent(token)).toBe(token);
  });

  it("is valid until the 10-minute TTL elapses", () => {
    expect(TOKEN_TTL_MS).toBe(10 * 60 * 1000);
    const token = signToken(SECRET, PAYLOAD, { now: at(T0) });
    expect(
      verifyToken(SECRET, token, { now: at(T0 + TOKEN_TTL_MS - 1) }),
    ).toEqual(PAYLOAD);
    expect(
      verifyToken(SECRET, token, { now: at(T0 + TOKEN_TTL_MS) }),
    ).toBeNull();
  });

  it("honors a custom TTL", () => {
    const token = signToken(SECRET, PAYLOAD, { now: at(T0), ttlMs: 1000 });
    expect(verifyToken(SECRET, token, { now: at(T0 + 999) })).toEqual(PAYLOAD);
    expect(verifyToken(SECRET, token, { now: at(T0 + 1000) })).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const token = signToken(SECRET, PAYLOAD, { now: at(T0) });
    const [, sig] = token.split(".");
    const evil = Buffer.from(
      JSON.stringify({ ...PAYLOAD, userId: "someone-else", exp: T0 + 1e6 }),
    ).toString("base64url");
    expect(verifyToken(SECRET, `${evil}.${sig}`, { now: at(T0) })).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const token = signToken(SECRET, PAYLOAD, { now: at(T0) });
    // Flip a character in the middle of the signature (every bit there is
    // significant, unlike the final base64url character).
    const i = token.indexOf(".") + 10;
    const flipped = token[i] === "A" ? "B" : "A";
    expect(
      verifyToken(SECRET, token.slice(0, i) + flipped + token.slice(i + 1), {
        now: at(T0),
      }),
    ).toBeNull();
    const [part] = token.split(".");
    expect(verifyToken(SECRET, `${part}.`, { now: at(T0) })).toBeNull();
    expect(verifyToken(SECRET, `${part}.AAAA`, { now: at(T0) })).toBeNull();
  });

  it("rejects non-canonical encodings of a valid signature", () => {
    // A 32-byte MAC is 43 base64url chars; the last char's 2 low bits are
    // padding, so flipping them decodes to the same bytes. Only the
    // canonical spelling may verify, so each token has exactly one form.
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const token = signToken(SECRET, PAYLOAD, { now: at(T0) });
    const last = alphabet.indexOf(token.at(-1) ?? "");
    const variant = token.slice(0, -1) + alphabet.charAt(last ^ 1);
    const [, sig] = variant.split(".");
    const [, origSig] = token.split(".");
    expect(Buffer.from(sig ?? "", "base64url")).toEqual(
      Buffer.from(origSig ?? "", "base64url"),
    );
    expect(verifyToken(SECRET, variant, { now: at(T0) })).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const token = signToken(OTHER_SECRET, PAYLOAD, { now: at(T0) });
    expect(verifyToken(SECRET, token, { now: at(T0) })).toBeNull();
  });

  it.each([
    "",
    "abc",
    "a.b.c",
    "!!!.???",
    `${"A".repeat(2000)}.${"B".repeat(43)}`,
  ])("rejects malformed token %j", (token) => {
    expect(verifyToken(SECRET, token, { now: at(T0) })).toBeNull();
  });

  it.each([
    ["not JSON", "not json"],
    ["a JSON array", "[1,2]"],
    ["missing userId", JSON.stringify({ courseId: "c", exp: T0 + 1 })],
    [
      "empty courseId",
      JSON.stringify({ userId: "u", courseId: "", exp: T0 + 1 }),
    ],
    [
      "non-numeric exp",
      JSON.stringify({ userId: "u", courseId: "c", exp: "x" }),
    ],
  ])("rejects a correctly signed payload that is %s", (_label, json) => {
    expect(verifyToken(SECRET, forge(json), { now: at(T0) })).toBeNull();
  });

  it("returns only userId and courseId, not extra signed fields", () => {
    const json = JSON.stringify({ ...PAYLOAD, exp: T0 + 1, admin: true });
    expect(verifyToken(SECRET, forge(json), { now: at(T0) })).toEqual(PAYLOAD);
  });
});
