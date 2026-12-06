import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { html } from "../../src/lib/html.js";
import { errorPage } from "../../src/views/error.js";
import {
  accountInUsePage,
  alreadyLinkedPage,
  cancelledPage,
  linkedPage,
} from "../../src/views/github.js";
import { launchPage } from "../../src/views/launch.js";
import { THEME_CSS, page } from "../../src/views/layout.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const THEME_FILE = join("src", "views", "theme.css");
const themeSource = readFileSync(THEME_FILE, "utf8");

const user = {
  _id: null as never,
  platformGuid: "guid-1",
  canvasLoginId: "ts123",
  ltiUserId: "lti-ts123",
  canvasUserId: "1",
  name: "Test Student",
  givenName: null,
  familyName: null,
  email: null,
  sourcedId: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const course = {
  _id: null as never,
  platformGuid: "guid-1",
  contextId: "ctx-1",
  canvasCourseId: null,
  title: "Intro",
  label: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const github = { id: 1, login: "octocat", linkedAt: NOW };
const roster = { counts: { linked: 2, unlinked: 1 }, token: "r" };

const PAGES: [string, () => { toString(): string }][] = [
  [
    "launch (unlinked)",
    () => launchPage({ user, course, roles: [], token: "t" }),
  ],
  [
    "launch (linked)",
    () =>
      launchPage({ user: { ...user, github }, course, roles: [], token: "t" }),
  ],
  [
    "launch (with sections)",
    () =>
      launchPage({
        user,
        course,
        roles: [],
        sections: [
          { canvasSectionId: "1", name: "Section 01" },
          { canvasSectionId: "2", name: "Lab B" },
        ],
        token: "t",
      }),
  ],
  [
    "launch (staff)",
    () =>
      launchPage({ user, course, roles: ["Instructor"], token: "t", roster }),
  ],
  ["error", () => errorPage("Link expired", "Some message.")],
  ["linked", () => linkedPage("octocat", "ts123")],
  ["already linked (same)", () => alreadyLinkedPage("octocat", true)],
  ["already linked (other)", () => alreadyLinkedPage("octocat", false)],
  ["account in use", () => accountInUsePage("octocat")],
  ["cancelled", () => cancelledPage()],
];

/** All files under src, as paths relative to the repo root. */
function sourceFiles(dir = "src"): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [relative(".", path)];
  });
}

describe("the theme", () => {
  it("is the stylesheet in src/views/theme.css", () => {
    expect(THEME_CSS).toBe(themeSource);
  });

  it.each(PAGES)("is inlined into the %s page", (_name, render) => {
    const html = String(render());
    expect(html).toContain(`<style>${themeSource}</style>`);
    expect(html.match(/<style>/g)).toHaveLength(1);
    // Nothing is loaded from elsewhere.
    expect(html).not.toMatch(/<link\b|@import|url\(/i);
  });

  it("loads no fonts or stylesheets from anywhere", () => {
    expect(themeSource).not.toMatch(/@import|@font-face|url\(/i);
  });

  it("uses only custom properties it defines", () => {
    const defined = new Set(
      [...themeSource.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]),
    );
    const used = [...themeSource.matchAll(/var\((--[\w-]+)\)/g)].map(
      (m) => m[1],
    );
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) expect(defined, name).toContain(name);
  });

  it("defines the spec's core properties", () => {
    for (const name of [
      "--brand-primary",
      "--link-color",
      "--text-color",
      "--font-family",
    ]) {
      expect(themeSource).toMatch(new RegExp(`^\\s*${name}\\s*:`, "m"));
    }
  });

  it("defines colors and fonts only inside :root", () => {
    const rest = themeSource
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/:root\s*\{[^}]*\}/, "");
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(rest).not.toMatch(/font-family\s*:(?!\s*var\()/);
  });

  it("annotates every color with its source", () => {
    const lines = themeSource.split("\n");
    lines.forEach((line, i) => {
      if (!/^\s*--[\w-]+\s*:\s*#/.test(line)) return;
      // A note on the same line, or a comment ending on the line before.
      const noted =
        line.includes("/*") || (lines[i - 1] ?? "").trimEnd().endsWith("*/");
      expect(noted, line).toBe(true);
    });
  });
});

describe("no colors or fonts outside theme.css", () => {
  const files = sourceFiles().filter((f) => f !== THEME_FILE);

  it("finds the source files", () => {
    expect(files).toContain(join("src", "views", "layout.ts"));
  });

  it.each(files)("%s has no hex colors, color functions or fonts", (file) => {
    const text = readFileSync(file, "utf8");
    // "&#39;" (an HTML entity) is not a color.
    expect(text).not.toMatch(/(?<![&\w])#[0-9a-f]{3,8}\b/i);
    expect(text).not.toMatch(/\b(?:rgba?|hsla?)\(/i);
    expect(text).not.toMatch(/font-family/i);
  });
});

describe("the launch page's buttons", () => {
  it("sit in centered .actions paragraphs and forms", () => {
    const html = String(
      launchPage({ user, course, roles: ["Instructor"], token: "t", roster }),
    );
    expect(html).toMatch(/<p class="actions"><a id="proceed"/);
    expect(html).toMatch(
      /<p class="actions"><button type="button" id="check-status"/,
    );
    expect(html).toMatch(/<form class="actions" method="post"/);
    // A form has no margin of its own; this gives it a paragraph's.
    expect(themeSource).toMatch(
      /\.actions \{\s*margin: 1em 0;\s*text-align: center;\s*\}/,
    );
  });
});

describe("the launch page's Course roster section", () => {
  const section = (linked: number, unlinked: number) =>
    String(
      launchPage({
        user,
        course,
        roles: ["Instructor"],
        token: "t",
        roster: { counts: { linked, unlinked }, token: "r" },
      }),
    );

  it.each([
    [
      0,
      0,
      "0 students have linked a GitHub account. 0 students opened Octoroster but haven't linked one.",
    ],
    [
      1,
      1,
      "1 student has linked a GitHub account. 1 student opened Octoroster but hasn't linked one.",
    ],
    [
      2,
      3,
      "2 students have linked a GitHub account. 3 students opened Octoroster but haven't linked one.",
    ],
  ])("counts %i linked and %i unlinked students", (linked, unlinked, text) => {
    expect(section(linked, unlinked)).toContain(`<p>${text}</p>`);
  });

  it("escapes the roster token", () => {
    const html = String(
      launchPage({
        user,
        course,
        roles: ["Instructor"],
        token: "t",
        roster: { counts: { linked: 0, unlinked: 0 }, token: '"><x>' },
      }),
    );
    expect(html).toContain('value="&quot;&gt;&lt;x&gt;"');
    expect(html).not.toContain('"><x>');
  });

  it("is left out without roster data", () => {
    const html = String(launchPage({ user, course, roles: [], token: "t" }));
    expect(html).not.toContain("Course roster");
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/<hr\b/);
  });
});

describe("the rule above staff-only sections", () => {
  it("is a flat line in the theme's rule color", () => {
    expect(themeSource).toMatch(
      /\nhr \{\s*margin: 1\.5rem 0;\s*border: 0;\s*border-top: 1px solid var\(--rule-color\);\s*\}/,
    );
  });
});

describe("page()", () => {
  it("escapes the title", () => {
    expect(String(page("<x>", html``))).toContain(
      "<title>&lt;x&gt; · Octoroster</title>",
    );
  });
});
