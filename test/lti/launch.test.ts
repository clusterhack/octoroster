import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { linkGithub, type UserDoc } from "../../src/db/users.js";
import { verifyToken } from "../../src/lib/token.js";
import { rosterTokenKey } from "../../src/roster/token.js";
import { TEST_SHARED_SECRET, testConfig } from "../helpers/config.js";
import { createTestDb, type TestDb } from "../helpers/db.js";
import {
  canvasLaunchParams,
  formBody,
  signLaunch,
  type FormParams,
} from "../helpers/lti.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const config = testConfig();

let testDb: TestDb;
let db: Db;
let app: FastifyInstance;
let logLines: string[];

beforeEach(async () => {
  testDb = await createTestDb();
  db = testDb.db;
  logLines = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
      done();
    },
  });
  app = buildApp({ db, config, logger: { stream }, now: () => NOW });
});

afterEach(async () => {
  await app.close();
  await testDb.cleanup();
});

function post(params: FormParams, headers: Record<string, string> = {}) {
  return app.inject({
    method: "POST",
    url: "/lti/launch",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    payload: formBody(params),
  });
}

const signed = (overrides: FormParams = {}, nowMs = NOW.getTime()) =>
  signLaunch(canvasLaunchParams(overrides), { nowMs });

const counts = async () => ({
  users: await db.collection("users").countDocuments(),
  courses: await db.collection("courses").countDocuments(),
  enrollments: await db.collection("enrollments").countDocuments(),
});

const NO_RECORDS = { users: 0, courses: 0, enrollments: 0 };

describe("valid launch", () => {
  it("records the launch and renders the launch page", async () => {
    const res = await post(signed());
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/html; charset=utf-8/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(await counts()).toEqual({ users: 1, courses: 1, enrollments: 1 });

    const page = res.body;
    expect(page).toContain("Test Student");
    expect(page).toContain("ts123");
    expect(page).toContain("Intro to Computing");
    expect(page).toContain("Learner");
    expect(page).toContain("Proceed to GitHub");
  });

  it("links to /github/start in a new tab with a valid token", async () => {
    const res = await post(signed());
    const match =
      /<a [^>]*href="\/github\/start\?t=([A-Za-z0-9_.-]+)"[^>]*>/.exec(
        res.body,
      );
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain('target="_blank"');
    expect(match?.[0]).toContain('rel="noopener"');

    const payload = verifyToken(config.tokenSecret, match?.[1] ?? "", {
      now: () => NOW.getTime(),
    });
    const user = await db.collection("users").findOne({});
    const course = await db.collection("courses").findOne({});
    expect(payload).toEqual({
      userId: user?._id.toHexString(),
      courseId: course?._id.toHexString(),
    });
  });

  it("warns about link expiry and account choice above the button", async () => {
    const page = (await post(signed())).body;
    const notice = page.indexOf("Before you continue");
    const button = page.indexOf("/github/start?t=");
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(button);
    const text = page.slice(notice, button);
    expect(text).toContain("30 minutes");
    expect(text).toContain("reopen this page from Canvas for a fresh link");
    expect(text).toContain("only be changed by course staff");
    expect(text).toContain("close the GitHub tab");
  });

  it("shows the course roles by short name, without ext_roles", async () => {
    const res = await post(
      signed({
        roles:
          "urn:lti:role:ims/lis/Instructor,urn:lti:role:ims/lis/TeachingAssistant",
        ext_roles:
          "urn:lti:instrole:ims/lis/Student,urn:lti:sysrole:ims/lis/User",
      }),
    );
    // The whole Role entry: nothing from ext_roles is appended.
    expect(res.body).toContain(
      "<dt>Role</dt>\n<dd>Instructor, TeachingAssistant</dd>",
    );
  });

  it("shows placeholders for a missing name and course title", async () => {
    const params = canvasLaunchParams();
    delete params.lis_person_name_full;
    delete params.lis_person_name_given;
    delete params.lis_person_name_family;
    delete params.context_title;
    delete params.context_label;
    const res = await post(signLaunch(params, { nowMs: NOW.getTime() }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("(name not provided)");
    expect(res.body).toContain("(untitled course)");
  });

  it("shows an existing GitHub link instead of the Proceed link", async () => {
    await post(signed());
    await db
      .collection("users")
      .updateOne(
        {},
        { $set: { github: { id: 1, login: "octocat", linkedAt: NOW } } },
      );
    const res = await post(signed());
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("octocat");
    expect(res.body).not.toContain("Proceed to GitHub");
    expect(res.body).not.toContain("/github/start");
    expect(res.body).not.toContain("Before you continue");
    expect(res.body).toContain("contact course staff");
  });

  it("verifies against PUBLIC_BASE_URL, ignoring Host and X-Forwarded-*", async () => {
    const res = await post(signed(), {
      host: "evil.example.com",
      "x-forwarded-host": "evil.example.com",
      "x-forwarded-proto": "http",
    });
    expect(res.statusCode).toBe(200);
  });

  it("includes the request's query string in the verified URL", async () => {
    const params = signLaunch(canvasLaunchParams(), {
      nowMs: NOW.getTime(),
      url: `${config.publicBaseUrl}/lti/launch?from=canvas`,
    });
    const res = await app.inject({
      method: "POST",
      url: "/lti/launch?from=canvas",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: formBody(params),
    });
    expect(res.statusCode).toBe(200);
  });

  it("escapes user- and course-supplied values", async () => {
    const res = await post(
      signed({
        lis_person_name_full: "<script>alert('name')</script>",
        context_title: '"><img src=x onerror=alert(1)>',
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("<script>alert");
    expect(res.body).not.toContain("<img src=x");
    expect(res.body).toContain(
      "&lt;script&gt;alert(&#39;name&#39;)&lt;/script&gt;",
    );
    expect(res.body).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("sections", () => {
  const SECTIONS =
    '[{"id": 2002, "name": "Lab Zeta"}, {"id": 2001, "name": "Section Omega"}]';
  const storedSections = async () =>
    (await db.collection("enrollments").findOne({}))?.sections as unknown;
  const entries = () =>
    logLines.map((l) => JSON.parse(l) as Record<string, unknown>);
  const ignored = () =>
    entries().filter((e) => e.msg === "launch: sections ignored");

  it("stores the launch's sections on the enrollment, sorted by id", async () => {
    const res = await post(signed({ custom_canvas_course_sections: SECTIONS }));
    expect(res.statusCode).toBe(200);
    expect(await storedSections()).toEqual([
      { canvasSectionId: "2001", name: "Section Omega" },
      { canvasSectionId: "2002", name: "Lab Zeta" },
    ]);
    expect(ignored()).toEqual([]);
  });

  it("keeps them, silently, when a later launch doesn't send the field", async () => {
    await post(signed({ custom_canvas_course_sections: SECTIONS }));
    for (const value of [undefined, "", "$Canvas.course.sections"]) {
      const params = signed(
        value === undefined ? {} : { custom_canvas_course_sections: value },
      );
      expect((await post(params)).statusCode).toBe(200);
    }
    expect(await storedSections()).toHaveLength(2);
    expect(ignored()).toEqual([]);
  });

  it("keeps them when a later launch's value is malformed, and logs only that", async () => {
    await post(signed({ custom_canvas_course_sections: SECTIONS }));
    const res = await post(
      signed({
        custom_canvas_course_sections:
          '[{"id": 2003, "name": "Section Kappa"}, {"id": "x"}]',
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("Your GitHub account");
    expect(await storedSections()).toHaveLength(2);

    const warnings = ignored();
    expect(warnings).toHaveLength(1);
    const { level, msg, reason, reqId, time, pid, hostname, ...rest } =
      warnings[0] ?? {};
    expect({ level, msg, reason }).toEqual({
      level: 40,
      msg: "launch: sections ignored",
      reason: "malformed",
    });
    expect([reqId, time, pid, hostname].every((v) => v !== undefined)).toBe(
      true,
    );
    expect(rest).toEqual({});
    const text = logLines.join("\n");
    for (const name of ["Section Kappa", "Section Omega", "Lab Zeta"]) {
      expect(text).not.toContain(name);
    }
  });

  it("stores an empty list, replacing earlier sections", async () => {
    await post(signed({ custom_canvas_course_sections: SECTIONS }));
    await post(signed({ custom_canvas_course_sections: "[]" }));
    expect(await storedSections()).toEqual([]);
  });

  const COURSE_ROW = "<dt>Course</dt>\n<dd>Intro to Computing</dd>\n";

  it("shows the user's sections as Canvas sent them, after Course", async () => {
    const res = await post(signed({ custom_canvas_course_sections: SECTIONS }));
    expect(res.body).toContain(
      `${COURSE_ROW}<dt>Sections</dt>\n<dd>Section Omega; Lab Zeta</dd>\n<dt>Role</dt>`,
    );
    expect(res.body).not.toContain("section-");
  });

  it("says Section for one section", async () => {
    const res = await post(
      signed({
        custom_canvas_course_sections:
          '[{"id": 7, "name": "IT 22:544:650:01"}]',
      }),
    );
    expect(res.body).toContain(
      `${COURSE_ROW}<dt>Section</dt>\n<dd>IT 22:544:650:01</dd>\n<dt>Role</dt>`,
    );
  });

  it.each([
    ["no field was ever sent", []],
    ["the latest list is empty", [SECTIONS, "[]"]],
  ])("shows no section row when %s", async (_label, values) => {
    let res = await post(signed());
    for (const value of values) {
      res = await post(signed({ custom_canvas_course_sections: value }));
    }
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(`${COURSE_ROW}<dt>Role</dt>`);
    expect(res.body).not.toMatch(/<dt>Sections?<\/dt>/);
  });

  it("shows the stored sections on a later launch that doesn't send them", async () => {
    await post(signed({ custom_canvas_course_sections: SECTIONS }));
    const res = await post(signed());
    expect(res.body).toContain("<dd>Section Omega; Lab Zeta</dd>");
  });

  it("shows sections to staff too", async () => {
    const res = await post(
      signed({
        roles: "Instructor",
        custom_canvas_course_sections: '[{"id": 7, "name": "Section 01"}]',
      }),
    );
    expect(res.body).toContain("<dt>Section</dt>\n<dd>Section 01</dd>");
  });

  it("escapes section names", async () => {
    const res = await post(
      signed({
        custom_canvas_course_sections: JSON.stringify([
          { id: 7, name: `<b>O'Neil & "Co"</b>` },
        ]),
      }),
    );
    expect(res.body).toContain(
      "<dd>&lt;b&gt;O&#39;Neil &amp; &quot;Co&quot;&lt;/b&gt;</dd>",
    );
    expect(res.body).not.toContain("<b>O");
  });

  it("leaves a launch without the field with no sections stored", async () => {
    expect((await post(signed())).statusCode).toBe(200);
    expect(await db.collection("enrollments").findOne({})).not.toHaveProperty(
      "sections",
    );
  });
});

describe("Course roster section", () => {
  const INSTRUCTOR = "urn:lti:role:ims/lis/Instructor";
  const TA = "urn:lti:role:ims/lis/TeachingAssistant";
  const ROSTER_INPUT =
    /<input type="hidden" name="t" value="([A-Za-z0-9_.-]+)">/;

  /** Launches `login` into ctx-1 (or `overrides.context_id`) with `roles`. */
  async function launchAs(
    login: string,
    canvasUserId: string,
    roles: string,
    overrides: FormParams = {},
  ) {
    const res = await post(
      signed({
        user_id: `lti-${login}`,
        custom_canvas_user_id: canvasUserId,
        custom_canvas_user_login_id: login,
        lis_person_name_full: `Name ${login}`,
        lis_person_name_given: "Given",
        lis_person_name_family: login,
        lis_person_contact_email_primary: `${login}@example.edu`,
        roles,
        ...overrides,
      }),
    );
    expect(res.statusCode, res.body).toBe(200);
    return res;
  }

  async function linkStudent(login: string, githubId: number) {
    const user = await db
      .collection<UserDoc>("users")
      .findOne({ canvasLoginId: login });
    if (!user) throw new Error(`no user ${login}`);
    await linkGithub(db, user._id, { id: githubId, login: `gh-${login}` }, NOW);
  }

  /** Two linked students and one unlinked one in ctx-1. */
  async function seedCourse() {
    await launchAs("s1", "9001", "Learner", {
      custom_canvas_course_sections:
        '[{"id": 3002, "name": "Lab B"}, {"id": 3001, "name": "IT 22:544:650:01"}]',
    });
    await launchAs("s2", "9002", "Learner");
    await launchAs("s3", "9003", "Learner");
    await linkStudent("s1", 501);
    await linkStudent("s2", 502);
  }

  it("shows the counts, the note and the download form to an instructor", async () => {
    await seedCourse();
    const page = (await launchAs("prof1", "8001", INSTRUCTOR)).body;

    expect(page).toContain('<h2 id="course-roster">Course roster</h2>');
    expect(page).toContain(
      "2 students have linked a GitHub account. 1 student opened Octoroster but hasn't linked one.",
    );
    expect(page).toContain(
      "Students who haven't opened Octoroster aren't listed. The file includes only students with a linked account.",
    );
    expect(page).toMatch(
      /<form class="actions" method="post" action="\/roster\.csv" target="_blank" rel="noopener">\n<input type="hidden" name="t" value="[^"]+">\n<button type="submit" class="button">Download roster \(CSV\)<\/button>\n<\/form>/,
    );
    // The section comes after the user's own details, below one rule
    // that sets the staff-only part of the page apart.
    expect(page).toContain('\n<hr>\n<section aria-labelledby="course-roster">');
    expect(page.match(/<hr\b/g)).toHaveLength(1);
    expect(page.indexOf("<hr>")).toBeGreaterThan(
      page.indexOf("<dt>GitHub account</dt>"),
    );
  });

  it("uses singular forms for one student, and counts only this course's students", async () => {
    await launchAs("s1", "9001", "Learner");
    await linkStudent("s1", 501);
    // Not students of ctx-1: staff, an observer, and another course's student.
    await launchAs("ta1", "8002", TA);
    await launchAs(
      "obs1",
      "9100",
      "urn:lti:role:ims/lis/Learner/NonCreditLearner",
    );
    await launchAs("x1", "9200", "Learner", { context_id: "ctx-2" });
    const page = (await launchAs("prof1", "8001", INSTRUCTOR)).body;
    expect(page).toContain(
      "1 student has linked a GitHub account. 0 students opened Octoroster but haven't linked one.",
    );
  });

  it("carries a roster token, distinct from the link token, in the form only", async () => {
    await seedCourse();
    const page = (await launchAs("prof1", "8001", INSTRUCTOR)).body;
    const rosterToken = ROSTER_INPUT.exec(page)?.[1] ?? "";
    const linkToken = /\/github\/start\?t=([A-Za-z0-9_.-]+)"/.exec(page)?.[1];

    const user = await db
      .collection("users")
      .findOne({ canvasLoginId: "prof1" });
    const course = await db
      .collection("courses")
      .findOne({ contextId: "ctx-1" });
    expect(
      verifyToken(rosterTokenKey(config.tokenSecret), rosterToken, {
        now: () => NOW.getTime(),
      }),
    ).toEqual({
      userId: user?._id.toHexString(),
      courseId: course?._id.toHexString(),
    });
    expect(linkToken).toBeDefined();
    expect(rosterToken).not.toBe(linkToken);
    // Only in the hidden input: never in an href, src or action URL.
    expect(page.split(rosterToken)).toHaveLength(2);
    expect(page).not.toMatch(/roster\.csv\?/);
  });

  it("downloads the roster when the page's form is submitted", async () => {
    await seedCourse();
    const page = (await launchAs("prof1", "8001", INSTRUCTOR)).body;
    const rosterToken = ROSTER_INPUT.exec(page)?.[1] ?? "";
    const res = await app.inject({
      method: "POST",
      url: "/roster.csv",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ t: rosterToken }).toString(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.body.split("\r\n")).toEqual([
      "netid,github_id,username,first_name,last_name,email,section",
      "s1,501,gh-s1,Given,S1,s1@example.edu,section-it-22-544-650-01;section-lab-b",
      "s2,502,gh-s2,Given,S2,s2@example.edu,",
      "",
    ]);
  });

  it("shows the section to a TA", async () => {
    await seedCourse();
    const page = (await launchAs("ta1", "8002", TA)).body;
    expect(page).toContain("Course roster");
    expect(page).toMatch(ROSTER_INPUT);
  });

  it("keeps Proceed to GitHub for staff who haven't linked", async () => {
    const page = (await launchAs("prof1", "8001", INSTRUCTOR)).body;
    expect(page).toContain("Course roster");
    expect(page).toContain("Proceed to GitHub");
    expect(page).toContain("/github/start?t=");
  });

  it.each([
    ["a student", "Learner"],
    ["an observer", "urn:lti:role:ims/lis/Learner/NonCreditLearner"],
    ["a content developer", "urn:lti:role:ims/lis/ContentDeveloper"],
  ])("shows nothing of it to %s", async (_name, roles) => {
    await seedCourse();
    const page = (await launchAs("u1", "7001", roles)).body;
    expect(page).not.toContain("Course roster");
    expect(page).not.toContain("roster.csv");
    expect(page).not.toMatch(/name="t"/);
    expect(page).not.toContain("<form");
    expect(page).not.toMatch(/<hr\b/);
  });

  it("doesn't change a student's page", async () => {
    await seedCourse();
    const page = (await launchAs("s1", "9001", "Learner")).body;
    expect(page).toContain("<dt>GitHub account</dt>");
    expect(page).not.toContain("<h2");
  });
});

describe("rejected launches (401, nothing written)", () => {
  const cases: [string, () => FormParams][] = [
    ["a tampered parameter", () => ({ ...signed(), roles: "Instructor" })],
    [
      "the wrong secret",
      () =>
        signLaunch(canvasLaunchParams(), {
          nowMs: NOW.getTime(),
          secret: "not-the-secret",
        }),
    ],
    [
      "an unknown consumer key",
      () =>
        signLaunch(canvasLaunchParams(), {
          nowMs: NOW.getTime(),
          consumerKey: "someone-else",
        }),
    ],
    [
      "a URL signed for another host",
      () =>
        signLaunch(canvasLaunchParams(), {
          nowMs: NOW.getTime(),
          url: "https://evil.example.com/lti/launch",
        }),
    ],
    ["a timestamp 301 s old", () => signed({}, NOW.getTime() - 301_000)],
    ["a timestamp 301 s ahead", () => signed({}, NOW.getTime() + 301_000)],
    // These two are correctly signed, so they reach the later checks.
    [
      "a non-numeric timestamp",
      // Within the window if parsed loosely (Number() accepts it); only a
      // digits-only check rejects it.
      () =>
        signLaunch(canvasLaunchParams(), {
          timestamp: `${NOW.getTime() / 1000}.0`,
        }),
    ],
    [
      "no nonce",
      () =>
        signLaunch(canvasLaunchParams(), {
          nowMs: NOW.getTime(),
          nonce: null,
        }),
    ],
    ["no parameters at all", () => ({})],
  ];

  it.each(cases)("rejects %s", async (_label, make) => {
    const res = await post(make());
    expect(res.statusCode).toBe(401);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.body).toContain("could not be verified");
    expect(await counts()).toEqual(NO_RECORDS);
  });

  it("accepts timestamps up to 300 s off", async () => {
    expect((await post(signed({}, NOW.getTime() - 300_000))).statusCode).toBe(
      200,
    );
    expect((await post(signed({}, NOW.getTime() + 300_000))).statusCode).toBe(
      200,
    );
  });

  it("rejects a replayed launch", async () => {
    const params = signed();
    expect((await post(params)).statusCode).toBe(200);
    const before = await db.collection("users").findOne({});
    const replay = await post(params);
    expect(replay.statusCode).toBe(401);
    expect(await counts()).toEqual({ users: 1, courses: 1, enrollments: 1 });
    expect(await db.collection("users").findOne({})).toEqual(before);
  });

  it("rejects a body that is not form-encoded", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/lti/launch",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(signed()),
    });
    expect(res.statusCode).toBe(401);
    expect(await counts()).toEqual(NO_RECORDS);
  });

  it("does not record the nonce of a launch with a bad signature", async () => {
    await post({ ...signed(), roles: "Instructor" });
    expect(await db.collection("ltiNonces").countDocuments()).toBe(0);
  });

  it("logs the reason without secrets", async () => {
    const params: FormParams = { ...signed(), roles: "Instructor" };
    await post(params);
    const text = logLines.join("\n");
    expect(text).toContain("bad-signature");
    expect(text).not.toContain(TEST_SHARED_SECRET);
    expect(text).not.toContain(params.oauth_signature as string);
  });
});

describe("incomplete launches (400, nothing written)", () => {
  it("rejects a launch without the Canvas login id", async () => {
    const params = canvasLaunchParams();
    delete params.custom_canvas_user_login_id;
    const res = await post(signLaunch(params, { nowMs: NOW.getTime() }));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain(
      "Octoroster could not read your Canvas login. Ask your instructor to check that the tool is installed with privacy level Public.",
    );
    expect(await counts()).toEqual(NO_RECORDS);
  });

  it("rejects a launch with an unsubstituted Canvas user id", async () => {
    const res = await post(
      signed({ custom_canvas_user_id: "$Canvas.user.id" }),
    );
    expect(res.statusCode).toBe(400);
    expect(await counts()).toEqual(NO_RECORDS);
  });

  it("rejects a launch from outside a course", async () => {
    const params = canvasLaunchParams();
    delete params.context_id;
    const res = await post(signLaunch(params, { nowMs: NOW.getTime() }));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("Open Octoroster from a Canvas course.");
    expect(await counts()).toEqual(NO_RECORDS);
  });
});

describe("identity mismatch (409)", () => {
  it("refuses, writes nothing, and logs the three ids", async () => {
    expect((await post(signed())).statusCode).toBe(200);
    const params = signed({ user_id: "lti-user-OTHER", context_id: "ctx-NEW" });
    const res = await post(params);

    expect(res.statusCode).toBe(409);
    expect(res.body).toContain("contact course staff");
    expect(await counts()).toEqual({ users: 1, courses: 1, enrollments: 1 });

    const entry = logLines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((e) => e.msg === "launch: identity mismatch");
    expect(entry).toMatchObject({
      canvasLoginId: "ts123",
      ltiUserId: "lti-user-OTHER",
      canvasUserId: "123456",
      platformGuid: "guid-1:canvas-lms",
    });
    const text = logLines.join("\n");
    expect(text).not.toContain(TEST_SHARED_SECRET);
    expect(text).not.toContain(params.oauth_signature as string);
  });
});
