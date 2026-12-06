import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertLocalBaseUrl,
  devLaunchParams,
  launchFormHtml,
  parseDevLaunchArgs,
  signedDevLaunch,
} from "../../scripts/dev-launch.js";
import { buildApp } from "../../src/app.js";
import { parseLaunch } from "../../src/lti/params.js";
import { testConfig } from "../helpers/config.js";
import { createTestDb, type TestDb } from "../helpers/db.js";

const localConfig = testConfig({
  NODE_ENV: "development",
  PUBLIC_BASE_URL: "http://localhost:4000",
});

/** Reads the hidden inputs back out of the generated form. */
function formFields(page: string): [string, string][] {
  const unescape = (s: string) =>
    s
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&amp;", "&");
  return [
    ...page.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g),
  ].map((m) => [unescape(m[1] ?? ""), unescape(m[2] ?? "")]);
}

describe("parseDevLaunchArgs", () => {
  it("reads login, roles and course", () => {
    expect(
      parseDevLaunchArgs([
        "--login",
        "alice",
        "--role",
        "Instructor",
        "--role",
        "TeachingAssistant",
        "--course",
        "cs101",
        "--course-title",
        "Intro",
        "--name",
        "Alice Liddell",
      ]),
    ).toEqual({
      login: "alice",
      roles: ["Instructor", "TeachingAssistant"],
      course: "cs101",
      courseTitle: "Intro",
      name: "Alice Liddell",
    });
  });

  it("defaults to a Learner in the dev course", () => {
    expect(parseDevLaunchArgs(["--login", "bob"])).toEqual({
      login: "bob",
      roles: ["Learner"],
      course: "dev-course",
    });
  });

  it("turns --section values into Canvas's sections JSON", () => {
    const options = parseDevLaunchArgs([
      "--login",
      "alice",
      "--section",
      "2001:IT 22:544:650:01",
      "--section",
      "2002:Lab B",
    ]);
    expect(options.sections).toBeDefined();
    expect(JSON.parse(options.sections ?? "")).toEqual([
      { id: 2001, name: "IT 22:544:650:01" },
      { id: 2002, name: "Lab B" },
    ]);
  });

  it("passes --sections-raw through verbatim", () => {
    expect(
      parseDevLaunchArgs(["--login", "a", "--sections-raw", "{oops"]).sections,
    ).toBe("{oops");
    expect(
      parseDevLaunchArgs(["--login", "a", "--sections-raw", "[]"]).sections,
    ).toBe("[]");
  });

  it.each(["Lab B", "x1:Lab B", ":Lab B", "2001:", "2001: "])(
    "rejects --section %j",
    (spec) => {
      expect(() =>
        parseDevLaunchArgs(["--login", "a", "--section", spec]),
      ).toThrow(/--section must be/);
    },
  );

  it("refuses --section together with --sections-raw", () => {
    expect(() =>
      parseDevLaunchArgs([
        "--login",
        "a",
        "--section",
        "1:A",
        "--sections-raw",
        "[]",
      ]),
    ).toThrow(/can't be combined/);
  });

  it("requires --login and rejects unknown options", () => {
    expect(() => parseDevLaunchArgs([])).toThrow(/--login/);
    expect(() => parseDevLaunchArgs(["--login", "a", "--bogus"])).toThrow();
  });
});

describe("devLaunchParams", () => {
  it("builds a complete Canvas launch for the login", () => {
    const parsed = parseLaunch(
      devLaunchParams({ login: "alice", roles: ["Learner"], course: "c1" }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.launch.user.canvasLoginId).toBe("alice");
    expect(parsed.launch.user.email).toBe("alice@example.edu");
    expect(parsed.launch.course.contextId).toBe("c1");
    expect(parsed.launch.roles).toEqual(["Learner"]);
  });

  it("sends the sections field only when sections are given", () => {
    const base = { login: "alice", roles: ["Learner"], course: "c1" };
    expect(devLaunchParams(base)).not.toHaveProperty(
      "custom_canvas_course_sections",
    );
    const params = devLaunchParams({
      ...base,
      sections: '[{"id":2001,"name":"Section 01"}]',
    });
    expect(params.custom_canvas_course_sections).toBe(
      '[{"id":2001,"name":"Section 01"}]',
    );
    const parsed = parseLaunch(params);
    expect(parsed.ok && parsed.launch.sections).toEqual({
      status: "sent",
      sections: [{ canvasSectionId: "2001", name: "Section 01" }],
    });
  });

  it("gives a login the same ids every time, and other logins other ids", () => {
    const ids = (login: string) => {
      const p = devLaunchParams({ login, roles: ["Learner"], course: "c" });
      return [p.user_id, p.custom_canvas_user_id];
    };
    expect(ids("alice")).toEqual(ids("alice"));
    expect(ids("alice")[0]).not.toEqual(ids("bob")[0]);
    expect(ids("alice")[1]).not.toEqual(ids("bob")[1]);
    expect(ids("alice")[1]).toMatch(/^\d+$/);
  });
});

describe("assertLocalBaseUrl", () => {
  it.each([
    "http://localhost:4000",
    "http://127.0.0.1:4000",
    "http://[::1]:4000",
  ])("accepts %s", (url) => {
    expect(() => assertLocalBaseUrl(url)).not.toThrow();
  });

  it.each([
    "https://octoroster.example.edu",
    "http://localhost.example.com",
    "http://10.0.0.5:4000",
  ])("refuses %s", (url) => {
    expect(() => assertLocalBaseUrl(url)).toThrow(/localhost/);
  });
});

describe("launchFormHtml", () => {
  it("auto-submits a POST form with every parameter, escaped", () => {
    const page = launchFormHtml("http://localhost:4000/lti/launch", {
      a: `O'Brien & "Co" <b>`,
      roles: ["Learner", "Instructor"],
    });
    expect(page).toContain(
      '<form method="post" action="http://localhost:4000/lti/launch"',
    );
    expect(page).toContain("document.forms[0].submit()");
    expect(page).not.toContain("<b>");
    expect(formFields(page)).toEqual([
      ["a", `O'Brien & "Co" <b>`],
      ["roles", "Learner"],
      ["roles", "Instructor"],
    ]);
  });
});

describe("signed dev launch, end to end", () => {
  let testDb: TestDb;
  let db: Db;

  beforeAll(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterAll(async () => {
    await testDb.cleanup();
  });

  it("launches into the app with a 200 page, one user per login", async () => {
    const app = buildApp({ db, config: localConfig, logger: false });
    const launchAs = async (login: string) => {
      const { action, page } = signedDevLaunch(localConfig, {
        login,
        roles: ["Learner"],
        course: "dev-course",
        name: `O'Brien & "${login}"`,
      });
      expect(action).toBe("http://localhost:4000/lti/launch");
      return app.inject({
        method: "POST",
        url: "/lti/launch",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams(formFields(page)).toString(),
      });
    };

    const first = await launchAs("alice");
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain("O&#39;Brien &amp; &quot;alice&quot;");
    expect((await launchAs("alice")).statusCode).toBe(200);
    expect((await launchAs("bob")).statusCode).toBe(200);
    expect(await db.collection("users").countDocuments()).toBe(2);
    await app.close();
  });
});
