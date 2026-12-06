// Runs the README's mongosh snippets, exactly as written, against a seeded
// database. Skipped (visibly) where mongosh isn't installed.
import { execFile, execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Db, ObjectId } from "mongodb";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import { recordLaunch } from "../src/db/launches.js";
import { recordLinkConflict } from "../src/db/linkConflicts.js";
import { linkGithub } from "../src/db/users.js";
import { createTestDb, type TestDb } from "./helpers/db.js";

const run = promisify(execFile);

function hasMongosh(): boolean {
  try {
    execFileSync("mongosh", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** The README's snippets, by the name in their `<!-- mongosh: name -->` marker. */
function readmeSnippets(): Record<string, string> {
  const readme = readFileSync("README.md", "utf8");
  const snippets: Record<string, string> = {};
  for (const m of readme.matchAll(
    /<!-- mongosh: ([\w-]+) -->\n```js\n([\s\S]*?)```/g,
  )) {
    snippets[m[1] ?? ""] = m[2] ?? "";
  }
  return snippets;
}

const snippets = readmeSnippets();

it("the README has the roster, conflicts and unlock snippets", () => {
  expect(Object.keys(snippets).sort()).toEqual([
    "conflicts",
    "roster",
    "unlock",
  ]);
});

describe.skipIf(!hasMongosh())("README mongosh snippets", () => {
  // mongosh gets its own throwaway home, with telemetry off, so the tests
  // neither send usage data nor touch the developer's mongosh settings.
  let home: string;
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "octoroster-mongosh-"));
    mkdirSync(join(home, ".mongodb", "mongosh"), { recursive: true });
    writeFileSync(
      join(home, ".mongodb", "mongosh", "config"),
      JSON.stringify({ enableTelemetry: false }),
    );
  });
  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
  });

  let testDb: TestDb;
  let db: Db;
  let ids: Record<string, ObjectId>;
  let launches: number;

  async function mongosh(code: string): Promise<string> {
    const { stdout } = await run(
      "mongosh",
      [
        "--quiet",
        "--norc",
        `${inject("mongoUri")}${db.databaseName}`,
        "--eval",
        code,
      ],
      {
        env: { ...process.env, HOME: home, DO_NOT_TRACK: "1" },
        timeout: 30_000,
      },
    );
    return stdout;
  }

  /** Records a launch; returns the user's id. */
  async function launch(netid: string, canvasCourseId: string, role: string) {
    const { user, course } = await recordLaunch(
      db,
      {
        user: {
          platformGuid: "guid-1",
          canvasLoginId: netid,
          ltiUserId: `lti-${netid}`,
          canvasUserId: String(1000 + ++launches),
          name: `Name ${netid}`,
          givenName: null,
          familyName: null,
          email: null,
          sourcedId: null,
        },
        course: {
          platformGuid: "guid-1",
          contextId: `ctx-${canvasCourseId}`,
          canvasCourseId,
          title: `Course ${canvasCourseId}`,
          label: null,
        },
        roles: [role],
        extRoles: [],
        sections: { status: "not-sent" },
      },
      new Date("2027-01-10T00:00:00Z"),
    );
    ids[netid] = user._id;
    ids[canvasCourseId] = course._id;
    return user._id;
  }

  // Course 123456 (the README's example): abc123 linked as octocat; def456
  // and the TA unlinked. Course 777777: jkl012 linked; xyz999 unlinked.
  // Conflicts: def456 (from 123456) and xyz999 (from 777777) tried octocat,
  // which abc123 owns; xyz999 also tried jkl012's account.
  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
    ids = {};
    launches = 0;
    await launch("abc123", "123456", "Learner");
    await launch("def456", "123456", "Learner");
    await launch("ta001", "123456", "TeachingAssistant");
    await launch("jkl012", "777777", "Learner");
    await launch("xyz999", "777777", "Learner");
    const octocat = { id: 583231, login: "octocat" };
    const jklGithub = { id: 4242, login: "jkl-gh" };
    await linkGithub(
      db,
      ids.abc123 as ObjectId,
      octocat,
      new Date("2027-01-11T00:00:00Z"),
    );
    await linkGithub(
      db,
      ids.jkl012 as ObjectId,
      jklGithub,
      new Date("2027-01-11T00:00:00Z"),
    );
    const conflict = (
      by: string,
      from: string,
      owner: string,
      github: typeof octocat,
      day: number,
    ) =>
      recordLinkConflict(
        db,
        {
          platformGuid: "guid-1",
          github,
          attemptedByUserId: ids[by] as ObjectId,
          attemptedFromCourseId: ids[from] as ObjectId,
          existingUserId: ids[owner] as ObjectId,
        },
        new Date(`2027-01-${String(day)}T00:00:00Z`),
      );
    await conflict("xyz999", "777777", "abc123", octocat, 13);
    await conflict("def456", "123456", "abc123", octocat, 12);
    await conflict("xyz999", "777777", "jkl012", jklGithub, 14);
  });

  afterEach(async () => {
    await testDb.cleanup();
  });

  it("roster: lists the course's users, roles and links, sorted by NetID", async () => {
    const out = await mongosh(snippets.roster ?? "");
    const netids = [...out.matchAll(/netid: '(\w+)'/g)].map((m) => m[1]);
    expect(netids).toEqual(["abc123", "def456", "ta001"]);
    expect(out).toMatch(/netid: 'abc123'[\s\S]*login: 'octocat'/);
    expect(out.match(/github: null/g)).toHaveLength(2);
    expect(out).toContain("TeachingAssistant");
  });

  it("roster: says so for a course that never launched", async () => {
    const out = await mongosh(
      (snippets.roster ?? "").replace('"123456"', '"999"'),
    );
    expect(out.trim()).toBe(
      "No course with Canvas id 999 has launched Octoroster.",
    );
  });

  it("conflicts: attempts from the course and on its members' accounts, oldest first", async () => {
    const out = await mongosh(snippets.conflicts ?? "");
    const rows = [
      ...out.matchAll(
        /attemptedBy: '(\w+)'[\s\S]*?owner: '(\w+)'[\s\S]*?fromCourse: '(\d+)'/g,
      ),
    ].map((m) => `${m[1] ?? ""}→${m[2] ?? ""} from ${m[3] ?? ""}`);
    expect(rows).toEqual([
      "def456→abc123 from 123456",
      "xyz999→abc123 from 777777",
    ]);
    expect(out).not.toContain("jkl012");
  });

  it("unlock: removes the link and leaves the conflict records alone", async () => {
    const out = await mongosh(snippets.unlock ?? "");
    expect(out.trim()).toBe("Unlocked abc123 (was GitHub octocat, id 583231).");
    const user = await db.collection("users").findOne({ _id: ids.abc123 });
    expect(user?.github).toBeUndefined();
    expect(
      await db
        .collection("users")
        .countDocuments({ github: { $exists: true } }),
    ).toBe(1);
    expect(await db.collection("linkConflicts").countDocuments()).toBe(3);

    expect((await mongosh(snippets.unlock ?? "")).trim()).toBe(
      "abc123 has no GitHub link. Nothing changed.",
    );
  });

  it("unlock: changes nothing for an unknown NetID", async () => {
    const out = await mongosh(
      (snippets.unlock ?? "").replace('"abc123"', '"nobody"'),
    );
    expect(out.trim()).toBe(
      "Expected one user with NetID nobody, found 0. Nothing changed.",
    );
    expect(
      await db
        .collection("users")
        .countDocuments({ github: { $exists: true } }),
    ).toBe(2);
  });
});
