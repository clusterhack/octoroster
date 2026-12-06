import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureIndexes } from "../../src/db/client.js";
import { recordLaunch } from "../../src/db/launches.js";
import { recordNonce } from "../../src/db/nonces.js";
import { IdentityMismatchError, upsertUser } from "../../src/db/users.js";
import type { Launch } from "../../src/lti/params.js";
import { createTestDb, type TestDb } from "../helpers/db.js";

const T1 = new Date("2027-01-15T10:00:00Z");
const T2 = new Date("2027-01-15T11:00:00Z");

function launch(
  overrides: {
    user?: Partial<Launch["user"]>;
    course?: Partial<Launch["course"]>;
    roles?: string[];
    extRoles?: string[];
    sections?: Launch["sections"];
  } = {},
): Launch {
  return {
    user: {
      platformGuid: "guid-1",
      canvasLoginId: "ts123",
      ltiUserId: "lti-user-1",
      canvasUserId: "123456",
      name: null,
      givenName: "Test",
      familyName: "Student",
      email: "ts@example.edu",
      sourcedId: null,
      ...overrides.user,
    },
    course: {
      platformGuid: "guid-1",
      contextId: "ctx-1",
      canvasCourseId: "7890",
      title: "Intro",
      label: "CS 101",
      ...overrides.course,
    },
    roles: overrides.roles ?? ["Learner"],
    extRoles: overrides.extRoles ?? ["urn:lti:instrole:ims/lis/Student"],
    sections: overrides.sections ?? { status: "not-sent" },
  };
}

const counts = async (db: Db) => ({
  users: await db.collection("users").countDocuments(),
  courses: await db.collection("courses").countDocuments(),
  enrollments: await db.collection("enrollments").countDocuments(),
});

let testDb: TestDb;
let db: Db;

beforeEach(async () => {
  testDb = await createTestDb();
  db = testDb.db;
});

afterEach(async () => {
  await testDb.cleanup();
});

describe("indexes", () => {
  async function indexSummary(collection: string) {
    const indexes = await db.collection(collection).indexes();
    return indexes
      .filter((i) => i.name !== "_id_")
      .map((i) => ({
        key: i.key,
        unique: i.unique === true,
        ttl: i.expireAfterSeconds,
        ...(i.partialFilterExpression && {
          partial: i.partialFilterExpression,
        }),
      }));
  }

  it("creates the spec's indexes on users", async () => {
    expect(await indexSummary("users")).toEqual(
      expect.arrayContaining([
        {
          key: { platformGuid: 1, canvasLoginId: 1 },
          unique: true,
          ttl: undefined,
        },
        {
          key: { platformGuid: 1, ltiUserId: 1 },
          unique: true,
          ttl: undefined,
        },
        {
          key: { platformGuid: 1, canvasUserId: 1 },
          unique: true,
          ttl: undefined,
        },
        // No shared GitHub accounts; unlinked users don't take part.
        {
          key: { platformGuid: 1, "github.id": 1 },
          unique: true,
          ttl: undefined,
          partial: { "github.id": { $exists: true } },
        },
      ]),
    );
    expect(await indexSummary("users")).toHaveLength(4);
  });

  it("creates the spec's indexes on courses and enrollments", async () => {
    expect(await indexSummary("courses")).toEqual([
      { key: { platformGuid: 1, contextId: 1 }, unique: true, ttl: undefined },
    ]);
    expect(await indexSummary("enrollments")).toEqual([
      { key: { userId: 1, courseId: 1 }, unique: true, ttl: undefined },
      // V2: a course's enrollments, for the roster export and counts.
      { key: { courseId: 1 }, unique: false, ttl: undefined },
    ]);
  });

  it("adds the V2 courseId index to a database that has V1's", async () => {
    const v1 = await createTestDb();
    try {
      const enrollments = v1.db.collection("enrollments");
      await enrollments.dropIndex("courseId");
      await enrollments.insertOne({ userId: 1, courseId: 2 });
      expect((await enrollments.indexes()).map((i) => i.name).sort()).toEqual([
        "_id_",
        "userId_courseId",
      ]);

      await ensureIndexes(v1.db);
      expect((await enrollments.indexes()).map((i) => i.name).sort()).toEqual([
        "_id_",
        "courseId",
        "userId_courseId",
      ]);
      expect(await enrollments.countDocuments()).toBe(1);
    } finally {
      await v1.cleanup();
    }
  });

  it("creates the unique and 10-minute TTL indexes on ltiNonces", async () => {
    expect(await indexSummary("ltiNonces")).toEqual(
      expect.arrayContaining([
        { key: { consumerKey: 1, nonce: 1 }, unique: true, ttl: undefined },
        { key: { createdAt: 1 }, unique: false, ttl: 600 },
      ]),
    );
    expect(await indexSummary("ltiNonces")).toHaveLength(2);
  });
});

describe("recordLaunch", () => {
  it("creates one user, course and enrollment on the first launch", async () => {
    const result = await recordLaunch(db, launch(), T1);
    expect(await counts(db)).toEqual({ users: 1, courses: 1, enrollments: 1 });

    const user = await db.collection("users").findOne({});
    expect(user).toMatchObject({
      _id: result.user._id,
      platformGuid: "guid-1",
      canvasLoginId: "ts123",
      ltiUserId: "lti-user-1",
      canvasUserId: "123456",
      name: null,
      givenName: "Test",
      email: "ts@example.edu",
      createdAt: T1,
      updatedAt: T1,
    });
    expect(user).not.toHaveProperty("github");

    expect(await db.collection("courses").findOne({})).toMatchObject({
      _id: result.course._id,
      contextId: "ctx-1",
      canvasCourseId: "7890",
      title: "Intro",
      label: "CS 101",
      createdAt: T1,
      updatedAt: T1,
    });
    expect(await db.collection("enrollments").findOne({})).toMatchObject({
      userId: result.user._id,
      courseId: result.course._id,
      roles: ["Learner"],
      extRoles: ["urn:lti:instrole:ims/lis/Student"],
      lastLaunchAt: T1,
      createdAt: T1,
      updatedAt: T1,
    });
  });

  it("updates the same records on a repeat launch", async () => {
    const first = await recordLaunch(db, launch(), T1);
    const second = await recordLaunch(
      db,
      launch({
        user: { name: "Test Student", email: null },
        course: { title: "Intro (renamed)", label: null, canvasCourseId: null },
        roles: ["Learner", "urn:lti:role:ims/lis/TeachingAssistant"],
        extRoles: [],
      }),
      T2,
    );
    expect(await counts(db)).toEqual({ users: 1, courses: 1, enrollments: 1 });
    expect(second.user._id).toEqual(first.user._id);
    expect(second.course._id).toEqual(first.course._id);

    expect(await db.collection("users").findOne({})).toMatchObject({
      name: "Test Student", // a later value fills an earlier null
      email: "ts@example.edu", // a later null keeps the last known value
      createdAt: T1,
      updatedAt: T2,
    });
    expect(await db.collection("courses").findOne({})).toMatchObject({
      title: "Intro (renamed)",
      label: "CS 101",
      canvasCourseId: "7890",
      createdAt: T1,
      updatedAt: T2,
    });
    expect(await db.collection("enrollments").findOne({})).toMatchObject({
      roles: ["Learner", "urn:lti:role:ims/lis/TeachingAssistant"],
      extRoles: [], // both lists are replaced on every launch
      lastLaunchAt: T2,
      createdAt: T1,
      updatedAt: T2,
    });
  });

  it("stores absent optional fields as null on the first launch", async () => {
    await recordLaunch(
      db,
      launch({
        user: { givenName: null, familyName: null, email: null },
        course: { canvasCourseId: null, title: null, label: null },
      }),
      T1,
    );
    expect(await db.collection("users").findOne({})).toMatchObject({
      name: null,
      givenName: null,
      familyName: null,
      email: null,
      sourcedId: null,
    });
    expect(await db.collection("courses").findOne({})).toMatchObject({
      canvasCourseId: null,
      title: null,
      label: null,
    });
  });

  it("never touches an existing GitHub link", async () => {
    await recordLaunch(db, launch(), T1);
    const github = { id: 42, login: "octocat", linkedAt: T1 };
    await db.collection("users").updateOne({}, { $set: { github } });
    await recordLaunch(db, launch({ user: { name: "New Name" } }), T2);
    expect(await db.collection("users").findOne({})).toMatchObject({
      name: "New Name",
      github,
    });
  });

  it("keeps users on different platforms apart", async () => {
    await recordLaunch(db, launch(), T1);
    await recordLaunch(
      db,
      launch({
        user: { platformGuid: "guid-2" },
        course: { platformGuid: "guid-2" },
      }),
      T1,
    );
    expect(await counts(db)).toEqual({ users: 2, courses: 2, enrollments: 2 });
  });

  it("enrolls one user in several courses", async () => {
    await recordLaunch(db, launch(), T1);
    await recordLaunch(db, launch({ course: { contextId: "ctx-2" } }), T1);
    expect(await counts(db)).toEqual({ users: 1, courses: 2, enrollments: 2 });
  });

  it("handles concurrent first launches by the same user", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => recordLaunch(db, launch(), T1)),
    );
    const userIds = new Set(results.map((r) => r.user._id.toHexString()));
    const courseIds = new Set(results.map((r) => r.course._id.toHexString()));
    expect(userIds.size).toBe(1);
    expect(courseIds.size).toBe(1);
    expect(await counts(db)).toEqual({ users: 1, courses: 1, enrollments: 1 });
  });
});

describe("recordLaunch: sections", () => {
  const T3 = new Date("2027-01-15T12:00:00Z");
  const sent = (...names: string[]): Launch["sections"] => ({
    status: "sent",
    sections: names.map((name, i) => ({
      canvasSectionId: String(100 + i),
      name,
    })),
  });
  const stored = async () =>
    (await db.collection("enrollments").findOne({}))?.sections as unknown;

  it("has no sections field until a launch sends them", async () => {
    await recordLaunch(db, launch(), T1);
    const enrollment = await db.collection("enrollments").findOne({});
    expect(enrollment).not.toHaveProperty("sections");
  });

  it("stores the sections a launch sent, as given", async () => {
    const result = await recordLaunch(
      db,
      launch({ sections: sent("Section 01", "Lab B") }),
      T1,
    );
    const expected = [
      { canvasSectionId: "100", name: "Section 01" },
      { canvasSectionId: "101", name: "Lab B" },
    ];
    expect(await stored()).toEqual(expected);
    expect(result.enrollment.sections).toEqual(expected);
  });

  it("replaces them with what a later launch sent, an empty list included", async () => {
    await recordLaunch(db, launch({ sections: sent("Section 01") }), T1);
    await recordLaunch(db, launch({ sections: sent("Section 02") }), T2);
    expect(await stored()).toEqual([
      { canvasSectionId: "100", name: "Section 02" },
    ]);
    await recordLaunch(db, launch({ sections: sent() }), T3);
    expect(await stored()).toEqual([]);
  });

  it.each([
    ["not sent", { status: "not-sent" }],
    ["malformed", { status: "malformed" }],
  ] as const)(
    "keeps the stored sections when a later launch's are %s",
    async (_label, sections) => {
      await recordLaunch(db, launch({ sections: sent("Section 01") }), T1);
      const later = await recordLaunch(db, launch({ sections }), T2);
      expect(await stored()).toEqual([
        { canvasSectionId: "100", name: "Section 01" },
      ]);
      expect(later.enrollment.sections).toEqual([
        { canvasSectionId: "100", name: "Section 01" },
      ]);
      // The launch itself is still recorded.
      expect(await db.collection("enrollments").findOne({})).toMatchObject({
        lastLaunchAt: T2,
      });
    },
  );

  it("keeps each course's sections on its own enrollment", async () => {
    await recordLaunch(db, launch({ sections: sent("Section 01") }), T1);
    await recordLaunch(
      db,
      launch({ course: { contextId: "ctx-2" }, sections: sent("Lab B") }),
      T1,
    );
    const names = (await db.collection("enrollments").find({}).toArray()).map(
      (e) => (e.sections as { name: string }[])[0]?.name,
    );
    expect(names.sort()).toEqual(["Lab B", "Section 01"]);
  });
});

describe("identity mismatch", () => {
  beforeEach(async () => {
    await recordLaunch(db, launch(), T1);
  });

  it.each([
    ["same NetID, different user_id", { ltiUserId: "lti-user-OTHER" }],
    ["same NetID, different Canvas id", { canvasUserId: "999999" }],
    [
      "same user_id, different NetID",
      { canvasLoginId: "renamed", canvasUserId: "999999" },
    ],
    [
      "same Canvas id, different NetID",
      { canvasLoginId: "renamed", ltiUserId: "lti-user-OTHER" },
    ],
  ])("rejects %s and writes nothing", async (_label, userOverride) => {
    const before = await db.collection("users").findOne({});
    const err = await recordLaunch(
      db,
      launch({ user: userOverride, course: { contextId: "ctx-NEW" } }),
      T2,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IdentityMismatchError);
    expect(await counts(db)).toEqual({ users: 1, courses: 1, enrollments: 1 });
    expect(await db.collection("users").findOne({})).toEqual(before);
  });

  it("names the clashing id", async () => {
    // Only the NetID clashes (both other ids are new), so exactly one
    // unique index can reject the insert.
    const err = await upsertUser(
      db,
      launch({ user: { ltiUserId: "lti-user-OTHER", canvasUserId: "999999" } })
        .user,
      T2,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IdentityMismatchError);
    expect((err as IdentityMismatchError).field).toBe("canvasLoginId");
  });
});

describe("recordNonce", () => {
  it("accepts a new nonce and rejects its replay", async () => {
    expect(await recordNonce(db, "key", "n-1", T1)).toBe(true);
    expect(await recordNonce(db, "key", "n-1", T2)).toBe(false);
    expect(await db.collection("ltiNonces").countDocuments()).toBe(1);
    expect(await db.collection("ltiNonces").findOne({})).toMatchObject({
      consumerKey: "key",
      nonce: "n-1",
      createdAt: T1,
    });
  });

  it("scopes nonces by consumer key", async () => {
    expect(await recordNonce(db, "key-a", "n-1", T1)).toBe(true);
    expect(await recordNonce(db, "key-b", "n-1", T1)).toBe(true);
  });

  it("lets exactly one of concurrent identical nonces through", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => recordNonce(db, "key", "n-race", T1)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
