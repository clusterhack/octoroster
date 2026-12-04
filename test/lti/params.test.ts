import { describe, expect, it } from "vitest";
import type { OAuthParams } from "../../src/lti/oauth1.js";
import { parseLaunch } from "../../src/lti/params.js";

function canvasLaunch(): Record<string, string | string[]> {
  return {
    oauth_consumer_key: "octoroster-key",
    lti_message_type: "basic-lti-launch-request",
    lti_version: "LTI-1p0",
    tool_consumer_instance_guid: "abcdef0123456789:canvas-lms",
    user_id: "535fa085f22b4655f48cd5a36a9215f64c062838",
    custom_canvas_user_id: "123456",
    custom_canvas_user_login_id: "ts123",
    lis_person_name_full: "Test Student",
    lis_person_name_given: "Test",
    lis_person_name_family: "Student",
    lis_person_contact_email_primary: "test.student@example.edu",
    lis_person_sourcedid: "SIS-0001",
    context_id: "4dde05e8ca1973bcca9bffc13e1548820eee93a3",
    custom_canvas_course_id: "7890",
    context_title: "Intro to Computing",
    context_label: "CS 101",
    roles: "Learner",
    ext_roles: "urn:lti:instrole:ims/lis/Student,urn:lti:role:ims/lis/Learner",
  };
}

function parseOk(params: OAuthParams) {
  const result = parseLaunch(params);
  if (!result.ok) throw new Error(`expected ok, got ${result.kind}`);
  return result.launch;
}

describe("parseLaunch: complete launch", () => {
  it("maps every field to the spec's names", () => {
    expect(parseOk(canvasLaunch())).toEqual({
      user: {
        platformGuid: "abcdef0123456789:canvas-lms",
        canvasLoginId: "ts123",
        ltiUserId: "535fa085f22b4655f48cd5a36a9215f64c062838",
        canvasUserId: "123456",
        name: "Test Student",
        givenName: "Test",
        familyName: "Student",
        email: "test.student@example.edu",
        sourcedId: "SIS-0001",
      },
      course: {
        platformGuid: "abcdef0123456789:canvas-lms",
        contextId: "4dde05e8ca1973bcca9bffc13e1548820eee93a3",
        canvasCourseId: "7890",
        title: "Intro to Computing",
        label: "CS 101",
      },
      roles: ["Learner"],
      extRoles: [
        "urn:lti:instrole:ims/lis/Student",
        "urn:lti:role:ims/lis/Learner",
      ],
    });
  });

  it("trims values but keeps their case", () => {
    const launch = parseOk({
      ...canvasLaunch(),
      custom_canvas_user_login_id: "  TS123\n",
      lis_person_name_full: " Test  Student ",
    });
    expect(launch.user.canvasLoginId).toBe("TS123");
    expect(launch.user.name).toBe("Test  Student");
  });
});

describe("parseLaunch: platform", () => {
  it("falls back to the consumer key without tool_consumer_instance_guid", () => {
    const params = canvasLaunch();
    delete params.tool_consumer_instance_guid;
    const launch = parseOk(params);
    expect(launch.user.platformGuid).toBe("octoroster-key");
    expect(launch.course.platformGuid).toBe("octoroster-key");
  });

  it("falls back to the consumer key when the guid is blank", () => {
    const launch = parseOk({
      ...canvasLaunch(),
      tool_consumer_instance_guid: "  ",
    });
    expect(launch.user.platformGuid).toBe("octoroster-key");
  });
});

describe("parseLaunch: optional fields", () => {
  it("stores missing or empty profile and course fields as null", () => {
    const params = canvasLaunch();
    for (const name of [
      "lis_person_name_full",
      "lis_person_name_given",
      "lis_person_contact_email_primary",
      "lis_person_sourcedid",
      "context_title",
      "custom_canvas_course_id",
    ]) {
      delete params[name];
    }
    params.lis_person_name_family = "";
    params.context_label = "   ";
    const launch = parseOk(params);
    expect(launch.user).toMatchObject({
      name: null,
      givenName: null,
      familyName: null,
      email: null,
      sourcedId: null,
    });
    expect(launch.course).toMatchObject({
      canvasCourseId: null,
      title: null,
      label: null,
    });
  });

  it("treats a repeated optional field as absent", () => {
    const launch = parseOk({
      ...canvasLaunch(),
      lis_person_name_full: ["A", "B"],
    });
    expect(launch.user.name).toBeNull();
  });

  it("treats an unsubstituted or non-numeric Canvas course id as null", () => {
    expect(
      parseOk({
        ...canvasLaunch(),
        custom_canvas_course_id: "$Canvas.course.id",
      }).course.canvasCourseId,
    ).toBeNull();
    expect(
      parseOk({ ...canvasLaunch(), custom_canvas_course_id: "78x" }).course
        .canvasCourseId,
    ).toBeNull();
  });
});

describe("parseLaunch: roles", () => {
  it("keeps course roles and ext_roles apart, each split, trimmed and deduplicated", () => {
    const launch = parseOk({
      ...canvasLaunch(),
      roles: "Instructor, urn:lti:role:ims/lis/TeachingAssistant,,Instructor",
      ext_roles:
        "urn:lti:instrole:ims/lis/Student , urn:lti:sysrole:ims/lis/User,urn:lti:instrole:ims/lis/Student",
    });
    expect(launch.roles).toEqual([
      "Instructor",
      "urn:lti:role:ims/lis/TeachingAssistant",
    ]);
    // Institution and system roles never leak into the course roles.
    expect(launch.extRoles).toEqual([
      "urn:lti:instrole:ims/lis/Student",
      "urn:lti:sysrole:ims/lis/User",
    ]);
  });

  it("gives empty lists when no roles are sent", () => {
    const params = canvasLaunch();
    delete params.roles;
    delete params.ext_roles;
    const launch = parseOk(params);
    expect(launch.roles).toEqual([]);
    expect(launch.extRoles).toEqual([]);
  });
});

describe("parseLaunch: required identity", () => {
  const IDENTITY = [
    "custom_canvas_user_login_id",
    "user_id",
    "custom_canvas_user_id",
  ] as const;

  it.each(IDENTITY)("rejects a launch without %s", (name) => {
    const params = canvasLaunch();
    delete params[name];
    expect(parseLaunch(params)).toEqual({
      ok: false,
      kind: "missing-identity",
      missing: [name],
    });
  });

  it("lists every missing identity field at once", () => {
    const params = canvasLaunch();
    params.user_id = "   ";
    params.custom_canvas_user_id = "";
    delete params.custom_canvas_user_login_id;
    expect(parseLaunch(params)).toEqual({
      ok: false,
      kind: "missing-identity",
      missing: [...IDENTITY],
    });
  });

  it.each([
    ["custom_canvas_user_login_id", "$Canvas.user.loginId"],
    ["custom_canvas_user_id", "$Canvas.user.id"],
    ["custom_canvas_user_id", "12a"],
    ["user_id", ["u1", "u2"]],
  ] as const)("treats %s=%j as missing", (name, value) => {
    const params: Record<string, string | string[]> = canvasLaunch();
    params[name] = typeof value === "string" ? value : [...value];
    expect(parseLaunch(params)).toEqual({
      ok: false,
      kind: "missing-identity",
      missing: [name],
    });
  });
});

describe("parseLaunch: required context", () => {
  it("rejects a launch without context_id", () => {
    const params = canvasLaunch();
    delete params.context_id;
    expect(parseLaunch(params)).toEqual({
      ok: false,
      kind: "missing-context",
    });
  });

  it("reports missing identity before missing context", () => {
    const params = canvasLaunch();
    delete params.context_id;
    delete params.user_id;
    expect(parseLaunch(params)).toMatchObject({ kind: "missing-identity" });
  });
});
