import type { LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkGithub } from "../../src/db/users.js";
import { TOKEN_TTL_MS } from "../../src/lib/token.js";
import { LINK_EXPIRED } from "../../src/views/launch.js";
import { MESSAGES } from "../../src/roster/routes.js";
import { signRosterToken } from "../../src/roster/token.js";
import { testConfig } from "../helpers/config.js";
import {
  githubTestApp,
  type GithubTestApp,
  type LaunchedUserOptions,
} from "../helpers/githubApp.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const config = testConfig();
const HEADER = "netid,github_id,username,first_name,last_name,email,section";
const INSTRUCTOR = "Instructor";
const TA = "urn:lti:role:ims/lis/TeachingAssistant";
const FORM = "application/x-www-form-urlencoded";

let t: GithubTestApp;
let githubIds: number;

beforeEach(async () => {
  t = await githubTestApp(config, NOW);
  githubIds = 1000;
});

afterEach(async () => {
  await t.cleanup();
});

/** Submits the launch page's download form (the token in a form body). */
function download(token?: string): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: "POST",
    url: "/roster.csv",
    headers: { "content-type": FORM },
    payload:
      token === undefined ? "" : new URLSearchParams({ t: token }).toString(),
  });
}

/** Launches a student (with a profile) and links a GitHub account. */
async function linkedStudent(netid: string, options: LaunchedUserOptions = {}) {
  const launched = await t.launchedUser(netid, {
    profile: {
      givenName: `given ${netid}`,
      familyName: `FAMILY`,
      email: `${netid}@example.edu`,
    },
    ...options,
  });
  githubIds += 1;
  await linkGithub(
    t.db,
    launched.user._id,
    { id: githubIds, login: `gh-${netid}` },
    NOW,
  );
  return launched;
}

/** Everything the export must never change. */
async function snapshot() {
  return {
    users: await t.db.collection("users").find().sort({ _id: 1 }).toArray(),
    linkConflicts: await t.db
      .collection("linkConflicts")
      .find()
      .sort({ _id: 1 })
      .toArray(),
  };
}

/** A 401 "link expired" page, with no sign of `token` in the logs. */
function expectExpired(res: LightMyRequestResponse, token?: string) {
  expect(res.statusCode).toBe(401);
  expect(res.headers["content-type"]).toMatch(/^text\/html/);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.body).toContain(LINK_EXPIRED);
  expect(res.body).not.toContain(HEADER);
  if (token) expect(t.logLines.join("\n")).not.toContain(token);
  expect(
    t.logLines.some((line) => line.includes('"msg":"roster: link expired"')),
  ).toBe(true);
}

describe("POST /roster.csv for course staff", () => {
  it("sends the course's linked students as a CSV download", async () => {
    await linkedStudent("mno345");
    await linkedStudent("abc123");
    await t.launchedUser("def456"); // unlinked
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });

    const res = await download(rosterToken);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="octoroster-7890-2027-01-15.csv"',
    );
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(res.body).toBe(
      `${HEADER}\r\n` +
        "abc123,1002,gh-abc123,Given Abc123,Family,abc123@example.edu,\r\n" +
        "mno345,1001,gh-mno345,Given Mno345,Family,mno345@example.edu,\r\n",
    );
  });

  it("exports each student's sections in this course, in their export form", async () => {
    await linkedStudent("abc123", {
      sections: [
        { canvasSectionId: "3001", name: "IT 22:544:650:01" },
        { canvasSectionId: "3002", name: "Section 1" },
      ],
    });
    await linkedStudent("mno345", {
      sections: [{ canvasSectionId: "3003", name: "Lab B (Fri.)" }],
    });
    await linkedStudent("pqr678"); // no sections recorded
    // abc123 is also a student elsewhere, in another section.
    await t.launchedUser("abc123", {
      contextId: "ctx-B",
      sections: [{ canvasSectionId: "4001", name: "Other Course 9" }],
    });
    const before = await t.db
      .collection("enrollments")
      .find()
      .sort({ _id: 1 })
      .toArray();
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
      sections: [{ canvasSectionId: "3001", name: "IT 22:544:650:01" }],
    });

    const res = await download(rosterToken);
    expect(res.statusCode).toBe(200);
    expect(res.body.split("\r\n")).toEqual([
      HEADER,
      "abc123,1001,gh-abc123,Given Abc123,Family,abc123@example.edu,section-it-22-544-650-01;section-1",
      "mno345,1002,gh-mno345,Given Mno345,Family,mno345@example.edu,section-lab-b-fri",
      "pqr678,1003,gh-pqr678,Given Pqr678,Family,pqr678@example.edu,",
      "",
    ]);
    // The stored names are left as Canvas sent them.
    const after = await t.db
      .collection("enrollments")
      .find({ _id: { $in: before.map((e) => e._id) } })
      .sort({ _id: 1 })
      .toArray();
    expect(after.map((e) => e.sections as unknown)).toEqual(
      before.map((e) => e.sections as unknown),
    );
  });

  it("works for a TA too", async () => {
    await linkedStudent("abc123");
    const { rosterToken } = await t.launchedUser("ta001", { roles: [TA] });
    const res = await download(rosterToken);
    expect(res.statusCode).toBe(200);
    expect(res.body.split("\r\n")[1]).toMatch(/^abc123,/);
  });

  it("sends a header-only file for a course with no linked students", async () => {
    await t.launchedUser("def456");
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const res = await download(rosterToken);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(`${HEADER}\r\n`);
  });

  it("exports only the course in the token", async () => {
    await linkedStudent("a1", { contextId: "ctx-A" });
    await linkedStudent("b1", { contextId: "ctx-B" });
    // prof1 teaches both courses; each token exports its own course.
    const inA = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
      contextId: "ctx-A",
    });
    const inB = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
      contextId: "ctx-B",
    });
    expect((await download(inA.rosterToken)).body).toMatch(
      /\r\na1,[^\r]*\r\n$/,
    );
    expect((await download(inB.rosterToken)).body).toMatch(
      /\r\nb1,[^\r]*\r\n$/,
    );
  });

  it("logs the export without the token or any student details", async () => {
    await linkedStudent("abc123");
    const { user, course, rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    expect((await download(rosterToken)).statusCode).toBe(200);

    const exported = t.logLines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.msg === "roster: exported");
    expect(exported).toMatchObject({
      level: 30,
      userId: user._id.toHexString(),
      courseId: course._id.toHexString(),
      rows: 1,
    });
    const logs = t.logLines.join("\n");
    expect(logs).not.toContain(rosterToken);
    for (const secret of ["abc123", "gh-abc123", "example.edu", "Given"]) {
      expect(logs).not.toContain(secret);
    }
  });
});

describe("POST /roster.csv refusals", () => {
  it("refuses a student (403) and logs it", async () => {
    await linkedStudent("abc123");
    const { user, course, rosterToken } = await linkedStudent("def456");
    const res = await download(rosterToken);
    expect(res.statusCode).toBe(403);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.body).toContain(MESSAGES.staffOnly);
    expect(res.body).not.toContain("abc123");

    const refused = t.logLines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.msg === "roster: refused");
    expect(refused).toMatchObject({
      level: 30,
      userId: user._id.toHexString(),
      courseId: course._id.toHexString(),
    });
    expect(t.logLines.join("\n")).not.toContain(rosterToken);
  });

  it("refuses staff whose latest launch dropped the staff role", async () => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    expect((await download(rosterToken)).statusCode).toBe(200);
    await t.launchedUser("prof1", { roles: ["Learner"] });
    expect((await download(rosterToken)).statusCode).toBe(403);
  });

  it.each<[string, (token: string) => string | undefined]>([
    ["a missing token", () => undefined],
    ["an empty token", () => ""],
    ["a malformed token", () => "not-a-token"],
    ["a tampered token", (token) => `${token.slice(0, -2)}xx`],
  ])("treats %s as expired (401)", async (_name, tokenFor) => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const sent = tokenFor(rosterToken);
    expectExpired(await download(sent), sent);
  });

  it("treats the page's link token as expired (401)", async () => {
    const { token } = await t.launchedUser("prof1", { roles: [INSTRUCTOR] });
    expectExpired(await download(token), token);
  });

  it("treats a token older than 30 minutes as expired (401)", async () => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
      signedAt: new Date(NOW.getTime() - TOKEN_TTL_MS - 1000),
    });
    expectExpired(await download(rosterToken), rosterToken);
  });

  it("treats a token signed with another secret as expired (401)", async () => {
    const { user, course } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const forged = signRosterToken(
      Buffer.alloc(32, 99),
      { userId: user._id.toHexString(), courseId: course._id.toHexString() },
      { now: () => NOW.getTime() },
    );
    expectExpired(await download(forged), forged);
  });

  it.each([
    ["users", "user"],
    ["courses", "course"],
    ["enrollments", "enrollment"],
  ])(
    "treats a token whose %s record is gone as expired (401)",
    async (collection) => {
      const { rosterToken } = await t.launchedUser("prof1", {
        roles: [INSTRUCTOR],
      });
      await t.db.collection(collection).deleteMany({});
      expectExpired(await download(rosterToken), rosterToken);
    },
  );

  it("treats a token for a course the user isn't enrolled in as expired (401)", async () => {
    const { user } = await t.launchedUser("prof1", { roles: [INSTRUCTOR] });
    const other = await t.launchedUser("abc123", { contextId: "ctx-other" });
    const crossed = signRosterToken(
      config.tokenSecret,
      {
        userId: user._id.toHexString(),
        courseId: other.course._id.toHexString(),
      },
      { now: () => NOW.getTime() },
    );
    expectExpired(await download(crossed), crossed);
  });
});

describe("POST /roster.csv takes the token only from a form body", () => {
  it("ignores a roster token in the query string (401)", async () => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const res = await t.app.inject({
      method: "POST",
      url: `/roster.csv?t=${encodeURIComponent(rosterToken)}`,
      headers: { "content-type": FORM },
      payload: "",
    });
    expectExpired(res, rosterToken);
  });

  it.each([
    [
      "JSON",
      "application/json",
      (token: string) => JSON.stringify({ t: token }),
    ],
    ["plain text", "text/plain", (token: string) => `t=${token}`],
  ])("ignores a %s body (401)", async (_name, contentType, body) => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const res = await t.app.inject({
      method: "POST",
      url: "/roster.csv",
      headers: { "content-type": contentType },
      payload: body(rosterToken),
    });
    expectExpired(res, rosterToken);
  });

  it("treats a request with no body as expired (401)", async () => {
    expectExpired(await t.app.inject({ method: "POST", url: "/roster.csv" }));
  });

  it("treats a repeated t as expired (401)", async () => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const res = await t.app.inject({
      method: "POST",
      url: "/roster.csv",
      headers: { "content-type": FORM },
      payload: new URLSearchParams([
        ["t", rosterToken],
        ["t", rosterToken],
      ]).toString(),
    });
    expectExpired(res, rosterToken);
  });

  it("has no GET /roster.csv (404), even with a roster token", async () => {
    await linkedStudent("abc123");
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    const res = await t.app.inject({
      method: "GET",
      url: `/roster.csv?t=${encodeURIComponent(rosterToken)}`,
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("abc123");
    expect(t.logLines.join("\n")).not.toContain(rosterToken);
  });
});

describe("roster tokens and link tokens don't stand in for each other", () => {
  it("refuses a roster token at /github/start and /api/link-status", async () => {
    const { rosterToken } = await t.launchedUser("prof1", {
      roles: [INSTRUCTOR],
    });
    expect((await t.start(rosterToken)).statusCode).toBe(401);
    const status = await t.app.inject({
      method: "GET",
      url: `/api/link-status?t=${encodeURIComponent(rosterToken)}`,
    });
    expect(status.statusCode).toBe(401);
    expect(t.logLines.join("\n")).not.toContain(rosterToken);
  });
});

describe("POST /roster.csv writes nothing", () => {
  it("leaves users and linkConflicts unchanged after exports and refusals", async () => {
    await linkedStudent("abc123");
    const student = await linkedStudent("def456");
    const prof = await t.launchedUser("prof1", { roles: [INSTRUCTOR] });
    await t.db.collection("linkConflicts").insertOne({ marker: 1 });
    const before = await snapshot();

    expect((await download(prof.rosterToken)).statusCode).toBe(200);
    expect((await download(student.rosterToken)).statusCode).toBe(403);
    expect((await download("bogus")).statusCode).toBe(401);

    expect(await snapshot()).toEqual(before);
  });
});
