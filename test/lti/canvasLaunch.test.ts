// A sanitized real Canvas launch (test/fixtures/canvas-launch-instructor.json)
// checked against the parser and the full launch route.
import { readFileSync } from "node:fs";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { parseLaunch } from "../../src/lti/params.js";
import { testConfig } from "../helpers/config.js";
import { createTestDb, type TestDb } from "../helpers/db.js";
import { formBody, signLaunch } from "../helpers/lti.js";

const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/canvas-launch-instructor.json", import.meta.url),
    "utf8",
  ),
) as { params: Record<string, string> };
const params = fixture.params;

/** The ext_roles Canvas sent for an instructor: course, institution and system roles. */
const EXT_ROLES = [
  "urn:lti:instrole:ims/lis/Instructor",
  "urn:lti:instrole:ims/lis/Student",
  "urn:lti:role:ims/lis/Instructor",
  "urn:lti:role:ims/lis/Learner/NonCreditLearner",
  "urn:lti:role:ims/lis/Mentor",
  "urn:lti:sysrole:ims/lis/User",
];

describe("real Canvas launch (sanitized)", () => {
  it("has no oauth_* signing parameters except oauth_callback", () => {
    expect(Object.keys(params).filter((k) => k.startsWith("oauth_"))).toEqual([
      "oauth_callback",
    ]);
  });

  it("parses into the expected user, course and roles", () => {
    const parsed = parseLaunch(params);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.launch.user).toEqual({
      platformGuid: params.tool_consumer_instance_guid,
      canvasLoginId: "ti123",
      ltiUserId: params.user_id,
      canvasUserId: "20002",
      name: "Test Instructor",
      givenName: "Test",
      familyName: "Instructor",
      email: "ti123@example.edu",
      sourcedId: "ti123",
    });
    expect(parsed.launch.course).toEqual({
      platformGuid: params.tool_consumer_instance_guid,
      contextId: params.context_id,
      canvasCourseId: "10001",
      title: "Test Course (General)",
      label: "TEST:101",
    });
    expect(parsed.launch.roles).toEqual(["Instructor"]);
    expect(parsed.launch.extRoles).toEqual(EXT_ROLES);
  });

  describe("through POST /lti/launch", () => {
    let testDb: TestDb;
    let db: Db;

    beforeAll(async () => {
      testDb = await createTestDb();
      db = testDb.db;
    });

    afterAll(async () => {
      await testDb.cleanup();
    });

    it("is accepted, recorded and rendered", async () => {
      const config = testConfig();
      const app = buildApp({ db, config, logger: false });
      const res = await app.inject({
        method: "POST",
        url: "/lti/launch",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: formBody(signLaunch(params)),
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain("Test Instructor");
      expect(res.body).toContain("ti123");
      expect(res.body).toContain("Test Course (General)");
      expect(res.body).toContain("Proceed to GitHub");
      // Only the course role, not the institution or system roles.
      expect(res.body).toContain("<dt>Role</dt>\n<dd>Instructor</dd>");

      const user = await db.collection("users").findOne({});
      expect(user).toMatchObject({
        canvasLoginId: "ti123",
        canvasUserId: "20002",
        ltiUserId: params.user_id,
        platformGuid: params.tool_consumer_instance_guid,
      });
      expect(await db.collection("courses").countDocuments()).toBe(1);
      expect(await db.collection("enrollments").findOne({})).toMatchObject({
        roles: ["Instructor"],
        extRoles: EXT_ROLES,
      });
      await app.close();
    });
  });
});
