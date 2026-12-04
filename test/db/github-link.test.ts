import { ObjectId, type Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureIndexes } from "../../src/db/client.js";
import {
  OAUTH_STATES,
  OAUTH_STATE_TTL_SECONDS,
  consumeOAuthState,
  createOAuthState,
} from "../../src/db/oauthStates.js";
import { linkGithub, upsertUser } from "../../src/db/users.js";
import { pkceChallenge } from "../../src/github/oauth.js";
import { createTestDb, type TestDb } from "../helpers/db.js";

const T0 = new Date("2027-01-15T10:00:00Z");
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

let testDb: TestDb;
let db: Db;

beforeEach(async () => {
  testDb = await createTestDb();
  db = testDb.db;
  await ensureIndexes(db);
});

afterEach(async () => {
  await testDb.cleanup();
});

async function newUser(login = "ts123") {
  return upsertUser(
    db,
    {
      platformGuid: "guid-1",
      canvasLoginId: login,
      ltiUserId: `lti-${login}`,
      canvasUserId: String(login.length * 1000 + login.charCodeAt(0)),
      name: null,
      givenName: null,
      familyName: null,
      email: null,
      sourcedId: null,
    },
    T0,
  );
}

describe("OAuth states", () => {
  const ids = { userId: new ObjectId(), courseId: new ObjectId() };

  it("stores a random state with a PKCE verifier for the user and course", async () => {
    const a = await createOAuthState(db, ids, T0);
    const b = await createOAuthState(db, ids, T0);
    expect(a.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.state).not.toBe(b.state);
    expect(a.codeChallenge).toBe(pkceChallenge(a.codeVerifier));
    expect(
      await db.collection(OAUTH_STATES).findOne({ state: a.state }),
    ).toMatchObject({ ...ids, codeVerifier: a.codeVerifier, createdAt: T0 });
  });

  it("can be consumed once", async () => {
    const { state, codeVerifier } = await createOAuthState(db, ids, T0);
    expect(await consumeOAuthState(db, state, later(60))).toMatchObject({
      ...ids,
      codeVerifier,
    });
    expect(await consumeOAuthState(db, state, later(61))).toBeNull();
    expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(0);
  });

  it("rejects an unknown state", async () => {
    expect(await consumeOAuthState(db, "no-such-state", T0)).toBeNull();
  });

  it("rejects a state past its TTL even before MongoDB deletes it", async () => {
    const { state } = await createOAuthState(db, ids, T0);
    expect(
      await consumeOAuthState(db, state, later(OAUTH_STATE_TTL_SECONDS)),
    ).toBeNull();
  });

  it("gives exactly one of two concurrent consumers the state", async () => {
    const { state } = await createOAuthState(db, ids, T0);
    const results = await Promise.all([
      consumeOAuthState(db, state, later(1)),
      consumeOAuthState(db, state, later(1)),
    ]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it("has a unique state index and a 10-minute TTL index", async () => {
    const indexes = await db.collection(OAUTH_STATES).indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { state: 1 }, unique: true }),
        expect.objectContaining({
          key: { createdAt: 1 },
          expireAfterSeconds: 600,
        }),
      ]),
    );
  });
});

describe("linkGithub", () => {
  const octocat = { id: 583231, login: "octocat" };

  it("links a user who has no link", async () => {
    const user = await newUser();
    expect(await linkGithub(db, user._id, octocat, later(5))).toEqual({
      status: "linked",
      github: { ...octocat, linkedAt: later(5) },
    });
    expect(
      await db.collection("users").findOne({ _id: user._id }),
    ).toMatchObject({
      github: { ...octocat, linkedAt: later(5) },
      updatedAt: later(5),
    });
  });

  it("never overwrites an existing link", async () => {
    const user = await newUser();
    await linkGithub(db, user._id, octocat, later(5));
    const result = await linkGithub(
      db,
      user._id,
      { id: 999, login: "other" },
      later(9),
    );
    expect(result).toEqual({
      status: "already-linked",
      github: { ...octocat, linkedAt: later(5) },
    });
    expect(
      (await db.collection("users").findOne({ _id: user._id }))?.github,
    ).toEqual({ ...octocat, linkedAt: later(5) });
  });

  it("gives exactly one link when two callbacks race", async () => {
    const user = await newUser();
    const results = await Promise.all([
      linkGithub(db, user._id, octocat, later(5)),
      linkGithub(db, user._id, { id: 999, login: "other" }, later(5)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "already-linked",
      "linked",
    ]);
    const winner = results.find((r) => r.status === "linked");
    expect(
      (await db.collection("users").findOne({ _id: user._id }))?.github,
    ).toEqual(winner?.status === "linked" ? winner.github : undefined);
  });

  it("reports a user that doesn't exist", async () => {
    expect(await linkGithub(db, new ObjectId(), octocat, T0)).toEqual({
      status: "unknown-user",
    });
  });
});
