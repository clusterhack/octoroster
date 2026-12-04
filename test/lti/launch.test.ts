import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { verifyToken } from "../../src/lib/token.js";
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
    expect(text).toContain("reopen Octoroster from Canvas");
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
