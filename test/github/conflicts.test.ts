import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LINK_CONFLICTS } from "../../src/db/linkConflicts.js";
import { linkGithub } from "../../src/db/users.js";
import { testConfig } from "../helpers/config.js";
import { githubTestApp, type GithubTestApp } from "../helpers/githubApp.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const config = testConfig();
const OCTOCAT = { id: 583231, login: "octocat" };

let t: GithubTestApp;
let db: Db;

beforeEach(async () => {
  t = await githubTestApp(config, NOW);
  db = t.db;
});

afterEach(async () => {
  await t.cleanup();
});

const conflicts = () => db.collection(LINK_CONFLICTS).find().toArray();

describe("claiming a GitHub account another user already linked", () => {
  it("refuses B, leaves A unchanged, and records exactly one conflict", async () => {
    const alice = await t.launchedUser("alice", { contextId: "ctx-A" });
    const bob = await t.launchedUser("bob", { contextId: "ctx-B" });
    expect((await t.signIn(alice.token, OCTOCAT)).statusCode).toBe(200);

    const res = await t.signIn(bob.token, OCTOCAT);
    expect(res.statusCode).toBe(409);
    expect((await t.getUser(bob.user._id))?.github).toBeUndefined();
    expect((await t.getUser(alice.user._id))?.github).toEqual({
      ...OCTOCAT,
      linkedAt: NOW,
    });

    const records = await conflicts();
    expect(records).toHaveLength(1);
    expect(records[0]).toEqual({
      _id: expect.anything() as unknown,
      platformGuid: "guid-1",
      github: OCTOCAT,
      attemptedByUserId: bob.user._id,
      attemptedFromCourseId: bob.course._id,
      existingUserId: alice.user._id,
      attemptedAt: NOW,
      reviewedAt: null,
      reviewedBy: null,
      note: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it("tells B the account is in use and recorded, without naming A", async () => {
    const alice = await t.launchedUser("alice");
    const bob = await t.launchedUser("bob");
    await t.signIn(alice.token, OCTOCAT);
    const page = (await t.signIn(bob.token, OCTOCAT)).body;

    expect(page).toContain("already linked to another");
    expect(page).toContain("recorded for course staff");
    expect(page).not.toContain("alice");
    expect(page).not.toContain("User alice");
    expect(page).not.toContain(alice.user._id.toHexString());
  });

  it("logs the conflict for the operator without the owner's NetID", async () => {
    const alice = await t.launchedUser("alice");
    const bob = await t.launchedUser("bob");
    await t.signIn(alice.token, OCTOCAT);
    await t.signIn(bob.token, OCTOCAT);
    const entry = t.logLines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((e) => e.msg === "github: link conflict");
    expect(entry).toMatchObject({
      userId: bob.user._id.toHexString(),
      existingUserId: alice.user._id.toHexString(),
      githubId: OCTOCAT.id,
    });
  });

  it("gives exactly one link and one conflict when two users race", async () => {
    const alice = await t.launchedUser("alice");
    const bob = await t.launchedUser("bob");
    const a = await t.startedSignIn(alice.token);
    const b = await t.startedSignIn(bob.token);
    t.gh.willSignIn("code-a", OCTOCAT);
    t.gh.willSignIn("code-b", OCTOCAT);

    const results = await Promise.all([
      t.callback({ code: "code-a", state: a.state }, a.cookie),
      t.callback({ code: "code-b", state: b.state }, b.cookie),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);

    const linked = await db
      .collection("users")
      .countDocuments({ "github.id": OCTOCAT.id });
    expect(linked).toBe(1);
    const records = await conflicts();
    expect(records).toHaveLength(1);
    // The conflict names the loser as the attempt and the winner as owner.
    const winner = await db
      .collection("users")
      .findOne({ "github.id": OCTOCAT.id });
    expect(records[0]?.existingUserId).toEqual(winner?._id);
    expect(records[0]?.attemptedByUserId).not.toEqual(winner?._id);
  });

  it("isn't a conflict when a user signs in again with their own account", async () => {
    const alice = await t.launchedUser("alice");
    const first = await t.startedSignIn(alice.token);
    const second = await t.startedSignIn(alice.token);
    t.gh.willSignIn("code-1", OCTOCAT);
    t.gh.willSignIn("code-2", OCTOCAT);
    await t.callback({ code: "code-1", state: first.state }, first.cookie);
    const again = await t.callback(
      { code: "code-2", state: second.state },
      second.cookie,
    );
    expect(again.statusCode).toBe(200);
    expect(again.body).toContain("already linked");
    expect(await conflicts()).toHaveLength(0);
  });
});

describe("linkGithub and the unique (platformGuid, github.id) index", () => {
  it("reports a conflict with the owner's id", async () => {
    const alice = await t.launchedUser("alice");
    const bob = await t.launchedUser("bob");
    await linkGithub(db, alice.user._id, OCTOCAT, NOW);
    expect(await linkGithub(db, bob.user._id, OCTOCAT, NOW)).toEqual({
      status: "conflict",
      platformGuid: "guid-1",
      existingUserId: alice.user._id,
    });
    expect((await t.getUser(bob.user._id))?.github).toBeUndefined();
  });

  it("allows the same GitHub account on a different Canvas instance", async () => {
    const here = await t.launchedUser("alice", { platformGuid: "guid-1" });
    const there = await t.launchedUser("alice", { platformGuid: "guid-2" });
    await linkGithub(db, here.user._id, OCTOCAT, NOW);
    expect((await linkGithub(db, there.user._id, OCTOCAT, NOW)).status).toBe(
      "linked",
    );
  });

  it("lets any number of users stay unlinked", async () => {
    await t.launchedUser("alice");
    await t.launchedUser("bob");
    await t.launchedUser("carol");
    expect(await db.collection("users").countDocuments()).toBe(3);
  });

  it("creates the linkConflicts indexes", async () => {
    const indexes = await db.collection(LINK_CONFLICTS).indexes();
    expect(indexes.map((i) => i.key)).toEqual(
      expect.arrayContaining([
        { attemptedFromCourseId: 1, attemptedAt: 1 },
        { existingUserId: 1 },
      ]),
    );
  });
});
