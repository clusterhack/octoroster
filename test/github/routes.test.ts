import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Db, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { ensureIndexes } from "../../src/db/client.js";
import { recordLaunch } from "../../src/db/launches.js";
import { OAUTH_STATES } from "../../src/db/oauthStates.js";
import { linkGithub } from "../../src/db/users.js";
import { createGithubClient, pkceChallenge } from "../../src/github/oauth.js";
import { TOKEN_TTL_MS, signToken } from "../../src/lib/token.js";
import { testConfig } from "../helpers/config.js";
import { createTestDb, type TestDb } from "../helpers/db.js";
import {
  fakeGithub,
  issuedTokenPattern,
  type FakeGithub,
} from "../helpers/github.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const config = testConfig();
const LINK_EXPIRED =
  "This link has expired. Please reopen Octoroster from your Canvas course to get a new one.";
const OCTOCAT = { id: 583231, login: "octocat" };

let testDb: TestDb;
let db: Db;
let gh: FakeGithub;
let app: FastifyInstance;
let logLines: string[];

beforeEach(async () => {
  testDb = await createTestDb();
  db = testDb.db;
  await ensureIndexes(db);
  gh = fakeGithub();
  logLines = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
      done();
    },
  });
  app = buildApp({
    db,
    config,
    logger: { stream },
    now: () => NOW,
    github: createGithubClient({
      clientId: config.github.clientId,
      clientSecret: config.github.clientSecret,
      publicBaseUrl: config.publicBaseUrl,
      fetch: gh.fetch,
    }),
  });
});

afterEach(async () => {
  await app.close();
  await testDb.cleanup();
});

/** A launched user, plus a link token for them. */
async function launchedUser(login = "ts123", signedAt = NOW) {
  const { user, course } = await recordLaunch(
    db,
    {
      user: {
        platformGuid: "guid-1",
        canvasLoginId: login,
        ltiUserId: `lti-${login}`,
        canvasUserId: String(100000 + login.charCodeAt(login.length - 1)),
        name: `User ${login}`,
        givenName: null,
        familyName: null,
        email: null,
        sourcedId: null,
      },
      course: {
        platformGuid: "guid-1",
        contextId: "ctx-1",
        canvasCourseId: "7890",
        title: "Intro",
        label: null,
      },
      roles: ["Learner"],
      extRoles: [],
    },
    NOW,
  );
  const token = signToken(
    config.tokenSecret,
    { userId: user._id.toHexString(), courseId: course._id.toHexString() },
    { now: () => signedAt.getTime() },
  );
  return { user, course, token };
}

const getUser = (id: ObjectId) => db.collection("users").findOne({ _id: id });

function start(token?: string) {
  return app.inject({
    method: "GET",
    url:
      token === undefined
        ? "/github/start"
        : `/github/start?t=${encodeURIComponent(token)}`,
  });
}

/** Starts a sign-in and returns what the browser would carry onwards. */
async function startedSignIn(token: string) {
  const res = await start(token);
  expect(res.statusCode, res.body).toBe(302);
  const location = new URL(String(res.headers.location));
  const setCookie = String(res.headers["set-cookie"]);
  const cookie = setCookie.split(";")[0] ?? "";
  return {
    res,
    location,
    setCookie,
    cookie,
    state: location.searchParams.get("state") ?? "",
  };
}

function callback(query: Record<string, string>, cookie?: string) {
  return app.inject({
    method: "GET",
    url: `/github/callback?${new URLSearchParams(query).toString()}`,
    headers: cookie === undefined ? {} : { cookie },
  });
}

/** Runs start → GitHub → callback for a user signing in as `account`. */
async function signIn(token: string, account = OCTOCAT, code = "code-1") {
  const { state, cookie } = await startedSignIn(token);
  gh.willSignIn(code, account);
  return callback({ code, state }, cookie);
}

describe("GET /github/start", () => {
  it("stores a state and redirects to GitHub with PKCE and the account picker", async () => {
    const { user, course, token } = await launchedUser();
    const { res, location, setCookie, state } = await startedSignIn(token);

    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    const params = Object.fromEntries(location.searchParams);
    expect(params).toMatchObject({
      client_id: config.github.clientId,
      redirect_uri: `${config.publicBaseUrl}/github/callback`,
      prompt: "select_account",
      code_challenge_method: "S256",
    });
    expect(params).not.toHaveProperty("scope");

    const stored = await db.collection(OAUTH_STATES).findOne({ state });
    expect(stored).toMatchObject({
      userId: user._id,
      courseId: course._id,
      createdAt: NOW,
    });
    expect(params.code_challenge).toBe(
      pkceChallenge(String(stored?.codeVerifier)),
    );
    // The verifier itself never goes to the browser.
    expect(res.headers.location).not.toContain(String(stored?.codeVerifier));

    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    const attributes = setCookie.split(";").map((a) => a.trim());
    expect(attributes).toEqual(
      expect.arrayContaining([
        `octoroster_oauth=${state}`,
        "Path=/github",
        "Max-Age=600",
        "HttpOnly",
        "SameSite=Lax",
        "Secure",
      ]),
    );
  });

  it.each([
    ["no token", undefined],
    ["a malformed token", "not-a-token"],
    ["a tampered token", "TAMPER"],
    ["a token just past its 30-minute TTL", "EXPIRED"],
  ])("refuses %s with 401 and the expired-link message", async (_l, t) => {
    const { token } = await launchedUser(
      "ts123",
      t === "EXPIRED" ? new Date(NOW.getTime() - TOKEN_TTL_MS - 1) : NOW,
    );
    const sent =
      t === "TAMPER"
        ? `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`
        : t === "EXPIRED"
          ? token
          : t;
    const res = await start(sent);
    expect(res.statusCode).toBe(401);
    expect(res.body).toContain(LINK_EXPIRED);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(0);
  });

  it("accepts a token 1 ms before its TTL", async () => {
    const { token } = await launchedUser(
      "ts123",
      new Date(NOW.getTime() - TOKEN_TTL_MS + 1),
    );
    expect((await start(token)).statusCode).toBe(302);
  });

  it("refuses an already-linked user, showing the link and no redirect", async () => {
    const { user, token } = await launchedUser();
    await linkGithub(db, user._id, OCTOCAT, NOW);
    const res = await start(token);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain("octocat");
    expect(res.body).toContain("contact course staff");
    expect(res.headers.location).toBeUndefined();
    expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(0);
  });

  it("treats a token for a user that no longer exists as expired", async () => {
    const { user, token } = await launchedUser();
    await db.collection("users").deleteOne({ _id: user._id });
    const res = await start(token);
    expect(res.statusCode).toBe(401);
    expect(res.body).toContain(LINK_EXPIRED);
  });
});

describe("GET /github/callback", () => {
  it("links the account, consumes the state and shows success", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    const { codeVerifier } = (await db
      .collection(OAUTH_STATES)
      .findOne({ state })) as unknown as { codeVerifier: string };
    gh.willSignIn("code-1", OCTOCAT);

    const res = await callback({ code: "code-1", state }, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("octocat");
    expect(res.body).toContain("ts123");
    expect(res.body).toContain("close this tab");
    expect((await getUser(user._id))?.github).toEqual({
      ...OCTOCAT,
      linkedAt: NOW,
    });

    // PKCE: the exchange carried the stored verifier.
    expect(gh.exchanges).toEqual([
      expect.objectContaining({ code: "code-1", code_verifier: codeVerifier }),
    ]);
    expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(0);
    // The sign-in cookie is cleared.
    expect(String(res.headers["set-cookie"])).toMatch(
      /^octoroster_oauth=;.*Max-Age=0/,
    );
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("escapes the GitHub login on the page", async () => {
    const { token } = await launchedUser();
    const res = await signIn(token, { id: 7, login: "<script>x</script>" });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("<script>x");
    expect(res.body).toContain("&lt;script&gt;x&lt;/script&gt;");
  });

  describe("refuses a sign-in it can't tie to this browser (400)", () => {
    it.each([
      ["no cookie", undefined],
      ["another sign-in's cookie", "octoroster_oauth=someone-elses-state"],
      ["an empty cookie", "octoroster_oauth="],
    ])("with %s, leaving the state unused", async (_l, cookie) => {
      const { user, token } = await launchedUser();
      const { state } = await startedSignIn(token);
      gh.willSignIn("code-1", OCTOCAT);
      const res = await callback({ code: "code-1", state }, cookie);
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain("Proceed to GitHub again");
      expect((await getUser(user._id))?.github).toBeUndefined();
      expect(gh.calls).toEqual([]);
      expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(1);
    });
  });

  it("rejects a reused state", async () => {
    const { token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    gh.willSignIn("code-1", OCTOCAT);
    expect((await callback({ code: "code-1", state }, cookie)).statusCode).toBe(
      200,
    );
    gh.willSignIn("code-2", OCTOCAT);
    const again = await callback({ code: "code-2", state }, cookie);
    expect(again.statusCode).toBe(400);
    expect(again.body).toContain("Proceed to GitHub again");
  });

  it("rejects an unknown state, even with a matching cookie", async () => {
    await launchedUser();
    const res = await callback(
      { code: "code-1", state: "made-up-state" },
      "octoroster_oauth=made-up-state",
    );
    expect(res.statusCode).toBe(400);
    expect(gh.calls).toEqual([]);
  });

  it("rejects a state older than 10 minutes", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    await db
      .collection(OAUTH_STATES)
      .updateOne(
        { state },
        { $set: { createdAt: new Date(NOW.getTime() - 600_000) } },
      );
    gh.willSignIn("code-1", OCTOCAT);
    const res = await callback({ code: "code-1", state }, cookie);
    expect(res.statusCode).toBe(400);
    expect((await getUser(user._id))?.github).toBeUndefined();
  });

  it.each([
    ["no state", { code: "code-1" }],
    ["no code", { state: "STATE" }],
  ])("rejects a callback with %s", async (_l, query) => {
    const { token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    const q = Object.fromEntries(
      Object.entries(query).map(([k, v]) => [k, v === "STATE" ? state : v]),
    );
    const res = await callback(q, cookie);
    expect(res.statusCode).toBe(400);
    expect(gh.calls).toEqual([]);
  });

  it("handles a sign-in cancelled on GitHub", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    const res = await callback(
      {
        error: "access_denied",
        error_description: "The user has denied your application access.",
        state,
      },
      cookie,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("cancelled");
    expect((await getUser(user._id))?.github).toBeUndefined();
    expect(gh.calls).toEqual([]);
    expect(await db.collection(OAUTH_STATES).countDocuments()).toBe(0);
  });

  it("shows a try-again page (502) for another authorize error", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    const res = await callback(
      { error: "redirect_uri_mismatch", state },
      cookie,
    );
    expect(res.statusCode).toBe(502);
    expect((await getUser(user._id))?.github).toBeUndefined();
    expect(gh.calls).toEqual([]);
    expect(logLines.join("\n")).toContain(
      '"githubError":"redirect_uri_mismatch"',
    );
  });

  it("refuses (400) when the user was deleted during sign-in", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    await db.collection("users").deleteOne({ _id: user._id });
    gh.willSignIn("code-1", OCTOCAT);
    const res = await callback({ code: "code-1", state }, cookie);
    expect(res.statusCode).toBe(400);
    expect(await db.collection("users").countDocuments()).toBe(0);
  });

  it("treats a code GitHub rejects as an expired sign-in (400)", async () => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    // No willSignIn: the fake answers error=bad_verification_code.
    const res = await callback({ code: "stale-code", state }, cookie);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("Proceed to GitHub again");
    expect((await getUser(user._id))?.github).toBeUndefined();
  });

  it.each([
    [
      "the token endpoint fails",
      (g: FakeGithub) => g.failTokenWith({ status: 500 }),
    ],
    [
      "the client credentials are wrong",
      (g: FakeGithub) =>
        g.failTokenWith({ body: { error: "incorrect_client_credentials" } }),
    ],
    ["GET /user fails", (g: FakeGithub) => g.failUserWith(500)],
  ])("shows a try-again page (502) when %s", async (_l, breakIt) => {
    const { user, token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    gh.willSignIn("code-1", OCTOCAT);
    breakIt(gh);
    const res = await callback({ code: "code-1", state }, cookie);
    expect(res.statusCode).toBe(502);
    expect(res.body).toContain("try again");
    expect((await getUser(user._id))?.github).toBeUndefined();
  });

  describe("for a user who got linked after starting", () => {
    it("leaves a different link unchanged (409, contact course staff)", async () => {
      const { user, token } = await launchedUser();
      const { state, cookie } = await startedSignIn(token);
      await linkGithub(db, user._id, { id: 42, login: "first" }, NOW);
      gh.willSignIn("code-1", OCTOCAT);
      const res = await callback({ code: "code-1", state }, cookie);
      expect(res.statusCode).toBe(409);
      expect(res.body).toContain("first");
      expect(res.body).toContain("contact course staff");
      expect((await getUser(user._id))?.github).toEqual({
        id: 42,
        login: "first",
        linkedAt: NOW,
      });
    });

    it("says so when it's the same account (200)", async () => {
      const { user, token } = await launchedUser();
      const { state, cookie } = await startedSignIn(token);
      await linkGithub(db, user._id, OCTOCAT, NOW);
      gh.willSignIn("code-1", OCTOCAT);
      const res = await callback({ code: "code-1", state }, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain("already linked");
      expect(res.body).toContain("octocat");
    });
  });

  it("gives exactly one link when two sign-ins for one user complete at once", async () => {
    const { user, token } = await launchedUser();
    const a = await startedSignIn(token);
    const b = await startedSignIn(token);
    gh.willSignIn("code-a", OCTOCAT);
    gh.willSignIn("code-b", { id: 999, login: "other" });
    const results = await Promise.all([
      callback({ code: "code-a", state: a.state }, a.cookie),
      callback({ code: "code-b", state: b.state }, b.cookie),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const stored = (await getUser(user._id))?.github as { login: string };
    expect(["octocat", "other"]).toContain(stored.login);
  });
});

describe("secrets", () => {
  it("never stores or logs the code, state, verifier, cookie or access token", async () => {
    const { token } = await launchedUser();
    const { state, cookie } = await startedSignIn(token);
    const { codeVerifier } = (await db
      .collection(OAUTH_STATES)
      .findOne({ state })) as unknown as { codeVerifier: string };
    gh.willSignIn("secret-code-xyz", OCTOCAT);
    expect(
      (await callback({ code: "secret-code-xyz", state }, cookie)).statusCode,
    ).toBe(200);

    const logs = logLines.join("\n");
    for (const secret of [token, state, codeVerifier, "secret-code-xyz"]) {
      expect(logs).not.toContain(secret);
    }
    expect(logs).not.toMatch(issuedTokenPattern());
    expect(logs).toContain('"msg":"github: linked"');

    const everything = JSON.stringify(
      await Promise.all(
        (await db.listCollections().toArray()).map((c) =>
          db.collection(c.name).find().toArray(),
        ),
      ),
    );
    expect(everything).not.toMatch(issuedTokenPattern());
    expect(everything).not.toContain("secret-code-xyz");
  });
});
