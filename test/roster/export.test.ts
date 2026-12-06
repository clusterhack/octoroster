import type { Db, ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordLaunch } from "../../src/db/launches.js";
import { linkGithub, type UserDoc } from "../../src/db/users.js";
import type { CourseSection, LaunchUser } from "../../src/lti/params.js";
import {
  ROSTER_HEADER,
  exportSection,
  loadRoster,
  rosterCounts,
  rosterCsv,
  rosterFilename,
} from "../../src/roster/export.js";
import { createTestDb, type TestDb } from "../helpers/db.js";

const T0 = new Date("2027-01-10T00:00:00Z");
const LEARNER = "Learner";
const INSTRUCTOR = "Instructor";
const TA = "urn:lti:role:ims/lis/TeachingAssistant";
const DESIGNER = "urn:lti:role:ims/lis/ContentDeveloper";
const OBSERVER = "urn:lti:role:ims/lis/Learner/NonCreditLearner";

let testDb: TestDb;
let db: Db;
let users: Record<string, ObjectId>;
let courses: Record<string, ObjectId>;
let launches: number;
let githubIds: number;
let canvasUserIds: Map<string, string>;

/** A Canvas user id per NetID, stable across relaunches. */
function canvasUserId(netid: string): string {
  let id = canvasUserIds.get(netid);
  if (id === undefined) {
    id = String(5000 + canvasUserIds.size);
    canvasUserIds.set(netid, id);
  }
  return id;
}

/** Records a launch of `netid` from course `courseKey` with `roles`. */
async function launch(
  netid: string,
  courseKey: string,
  roles: string[],
  profile: Partial<LaunchUser> = {},
  sections?: CourseSection[],
) {
  launches += 1;
  const { user, course } = await recordLaunch(
    db,
    {
      user: {
        platformGuid: "guid-1",
        canvasLoginId: netid,
        ltiUserId: `lti-${netid}`,
        canvasUserId: canvasUserId(netid),
        name: `${netid} full`,
        givenName: `given-${netid}`,
        familyName: `family-${netid}`,
        email: `${netid}@example.edu`,
        sourcedId: null,
        ...profile,
      },
      course: {
        platformGuid: "guid-1",
        contextId: `ctx-${courseKey}`,
        canvasCourseId: courseKey,
        title: `Course ${courseKey}`,
        label: null,
      },
      roles,
      extRoles: [],
      sections:
        sections === undefined
          ? { status: "not-sent" }
          : { status: "sent", sections },
    },
    new Date(T0.getTime() + launches * 1000),
  );
  users[netid] ??= user._id;
  courses[courseKey] = course._id;
}

async function link(netid: string) {
  githubIds += 1;
  const result = await linkGithub(
    db,
    users[netid] as ObjectId,
    { id: githubIds, login: `gh-${netid}` },
    T0,
  );
  expect(result.status).toBe("linked");
}

// Course 111: students abc123, Zed9, mno345 (linked) and def456 (unlinked);
// staff, an observer and a designer-learner (all linked); cross1, a linked
// student here and an instructor in course 222. Course 222: b222 (a linked
// student) and cross1.
beforeEach(async () => {
  testDb = await createTestDb();
  db = testDb.db;
  users = {};
  courses = {};
  launches = 0;
  githubIds = 1000;
  canvasUserIds = new Map();
  await launch("mno345", "111", [LEARNER]);
  await launch("abc123", "111", [LEARNER]);
  await launch("Zed9", "111", ["urn:lti:role:ims/lis/Learner"]);
  await launch("def456", "111", [LEARNER]);
  await launch("ta001", "111", [TA]);
  await launch("prof1", "111", [INSTRUCTOR]);
  await launch("obs1", "111", [OBSERVER]);
  await launch("des1", "111", [DESIGNER, LEARNER]);
  await launch("cross1", "111", [LEARNER]);
  await launch("cross1", "222", [INSTRUCTOR]);
  await launch("b222", "222", [LEARNER]);
  for (const netid of [
    "mno345",
    "abc123",
    "Zed9",
    "ta001",
    "prof1",
    "obs1",
    "des1",
    "cross1",
    "b222",
  ]) {
    await link(netid);
  }
});

afterEach(async () => {
  await testDb.cleanup();
});

describe("loadRoster", () => {
  it("returns the course's linked students, sorted by NetID in code-unit order", async () => {
    const roster = await loadRoster(db, courses["111"] as ObjectId);
    // Uppercase sorts before lowercase in code-unit order.
    expect(roster.map((u) => u.canvasLoginId)).toEqual([
      "Zed9",
      "abc123",
      "cross1",
      "mno345",
    ]);
    expect(
      roster.every((u) => u.github.login === `gh-${u.canvasLoginId}`),
    ).toBe(true);
  });

  it("lists a user only in courses where they are a student", async () => {
    const roster = await loadRoster(db, courses["222"] as ObjectId);
    expect(roster.map((u) => u.canvasLoginId)).toEqual(["b222"]);
  });

  it("follows the latest launch's roles", async () => {
    // abc123 becomes a TA in course 111; ta001 becomes a student.
    await launch("abc123", "111", [TA]);
    await launch("ta001", "111", [LEARNER]);
    const roster = await loadRoster(db, courses["111"] as ObjectId);
    expect(roster.map((u) => u.canvasLoginId)).toEqual([
      "Zed9",
      "cross1",
      "mno345",
      "ta001",
    ]);
  });

  it("gives each student their sections in this course only", async () => {
    const section = (id: string, name: string) => ({
      canvasSectionId: id,
      name,
    });
    // cross1 is a student in 111 and an instructor in 222: each enrollment
    // has its own sections. b222 has sections only in 222.
    await launch("cross1", "111", [LEARNER], {}, [section("1", "Lab A")]);
    await launch("cross1", "222", [INSTRUCTOR], {}, [section("2", "Staff")]);
    await launch("b222", "222", [LEARNER], {}, [section("3", "Section 9")]);
    await launch("abc123", "111", [LEARNER], {}, []);

    const roster = await loadRoster(db, courses["111"] as ObjectId);
    expect(
      Object.fromEntries(roster.map((u) => [u.canvasLoginId, u.sections])),
    ).toEqual({
      Zed9: undefined,
      abc123: [],
      cross1: [section("1", "Lab A")],
      mno345: undefined,
    });
    expect(
      (await loadRoster(db, courses["222"] as ObjectId)).map((u) => u.sections),
    ).toEqual([[section("3", "Section 9")]]);
  });

  it("is empty for a course with no linked students", async () => {
    await launch("solo", "333", [LEARNER]);
    expect(await loadRoster(db, courses["333"] as ObjectId)).toEqual([]);
  });

  it("is empty for an unknown course", async () => {
    const unknown = (await db.collection("courses").findOne({}))?._id;
    await db.collection("courses").deleteMany({});
    await db.collection("enrollments").deleteMany({});
    expect(await loadRoster(db, unknown as ObjectId)).toEqual([]);
  });
});

describe("the enrollments query", () => {
  it("uses the courseId index instead of scanning", async () => {
    const plan = JSON.stringify(
      await db
        .collection("enrollments")
        .find({ courseId: courses["111"] })
        .explain("queryPlanner"),
    );
    expect(plan).toContain('"stage":"IXSCAN"');
    expect(plan).toContain('"indexName":"courseId"');
    expect(plan).not.toContain('"stage":"COLLSCAN"');
  });
});

describe("rosterCounts", () => {
  it("counts linked and unlinked students with the roster's rule", async () => {
    const id = courses["111"] as ObjectId;
    expect(await rosterCounts(db, id)).toEqual({ linked: 4, unlinked: 1 });
    expect((await rosterCounts(db, id)).linked).toBe(
      (await loadRoster(db, id)).length,
    );
  });

  it("counts course 222 on its own", async () => {
    expect(await rosterCounts(db, courses["222"] as ObjectId)).toEqual({
      linked: 1,
      unlinked: 0,
    });
  });

  it("is zero for a course with only staff", async () => {
    await launch("prof2", "444", [INSTRUCTOR]);
    expect(await rosterCounts(db, courses["444"] as ObjectId)).toEqual({
      linked: 0,
      unlinked: 0,
    });
  });
});

describe("rosterCsv", () => {
  const student = (
    netid: string,
    profile: Partial<UserDoc>,
    github = { id: 583231, login: "octocat" },
  ) => ({
    canvasLoginId: netid,
    name: null,
    givenName: null,
    familyName: null,
    email: null,
    ...profile,
    github: { ...github, linkedAt: T0 },
  });

  it("writes the spec's header and one row per user", () => {
    expect(
      rosterCsv([
        student("abc123", {
          givenName: "MARY ANN",
          familyName: "o'brien",
          email: "m@example.edu",
        }),
        student("def456", { name: "Smith, John" }, { id: 4242, login: "js" }),
      ]),
    ).toBe(
      "netid,github_id,username,first_name,last_name,email,section\r\n" +
        "abc123,583231,octocat,Mary Ann,O'Brien,m@example.edu,\r\n" +
        "def456,4242,js,John,Smith,,\r\n",
    );
  });

  it("ends each row with the section cell", () => {
    const csv = rosterCsv([
      {
        ...student("abc123", { givenName: "A", familyName: "B" }),
        sections: [
          { canvasSectionId: "1", name: "IT 22:544:650:01" },
          { canvasSectionId: "2", name: "Lab B" },
        ],
      },
      { ...student("def456", {}), sections: [] },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "netid,github_id,username,first_name,last_name,email,section",
      "abc123,583231,octocat,A,B,,section-it-22-544-650-01;section-lab-b",
      "def456,583231,octocat,,,,",
      "",
    ]);
    expect(ROSTER_HEADER.at(-1)).toBe("section");
  });

  it("is header-only for no users", () => {
    expect(rosterCsv([])).toBe(`${ROSTER_HEADER.join(",")}\r\n`);
  });

  it("keeps the order it is given", () => {
    const csv = rosterCsv([student("b", {}), student("a", {})]);
    expect(csv.split("\r\n").map((l) => l.split(",")[0])).toEqual([
      "netid",
      "b",
      "a",
      "",
    ]);
  });
});

describe("exportSection", () => {
  const one = (name: string) => exportSection([{ canvasSectionId: "1", name }]);
  const many = (...names: string[]) =>
    exportSection(
      names.map((name, i) => ({ canvasSectionId: String(i + 1), name })),
    );

  it.each([
    // The spec's examples.
    ["1", "section-1"],
    ["Section 1", "section-1"],
    ["SECTION_02", "section-02"],
    ["Sections 1-2", "sections-1-2"],
    ["IT 22:544:650:01", "section-it-22-544-650-01"],
    ["Lab B (Fri.)", "section-lab-b-fri"],
    ["Sección 2", "section-seccion-2"],
    // More cases.
    ["section", "section"],
    ["SECTIONS", "sections"],
    ["Sectional 3", "section-sectional-3"],
    ["Sec 3", "section-sec-3"],
    ["  --Lab   A--  ", "section-lab-a"],
    ["Ünïcödé Çafé", "section-unicode-cafe"],
    ["ﬁrst²", "section-first2"],
    ["Straße 1", "section-stra-e-1"],
    ["Ελληνικά 5", "section-5"],
    ["=1+2", "section-1-2"],
    ["a,b;c", "section-a-b-c"],
  ])("converts %j to %j", (name, expected) => {
    expect(one(name)).toBe(expected);
  });

  it("is null when no letters or digits are left", () => {
    expect(one("—")).toBeNull();
    expect(one("Ελληνικά")).toBeNull();
  });

  it("is null for no sections or an empty list", () => {
    expect(exportSection(undefined)).toBeNull();
    expect(exportSection([])).toBeNull();
  });

  it("joins several sections with ';' and no space, in the given order", () => {
    expect(many("Lab B", "IT 22:544:650:01")).toBe(
      "section-lab-b;section-it-22-544-650-01",
    );
  });

  it("drops duplicates after conversion, keeping the first, and skips empty ones", () => {
    expect(many("Lab A", "—", "lab-a", "Section Lab A", "Lab B")).toBe(
      "section-lab-a;section-lab-b",
    );
  });

  it("never needs CSV quoting or neutralization", () => {
    for (const name of ["=cmd()", '"q", r', "@x", "-1", "+1", "\tTab"]) {
      expect(one(name)).toMatch(/^sections?(-[a-z0-9]+)*$/);
    }
  });
});

describe("rosterFilename", () => {
  it("names the file after the Canvas course id and the UTC date", () => {
    expect(
      rosterFilename(
        { canvasCourseId: "123456" },
        new Date("2027-01-15T23:30:00-05:00"),
      ),
    ).toBe("octoroster-123456-2027-01-16.csv");
  });

  it("falls back to 'roster' without a Canvas course id", () => {
    expect(
      rosterFilename({ canvasCourseId: null }, new Date("2027-01-15T10:00Z")),
    ).toBe("octoroster-roster-2027-01-15.csv");
  });
});
