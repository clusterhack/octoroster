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
  it("sit in centered .actions paragraphs", () => {
    const html = String(launchPage({ user, course, roles: [], token: "t" }));
    expect(html).toMatch(/<p class="actions"><a id="proceed"/);
    expect(html).toMatch(
      /<p class="actions"><button type="button" id="check-status"/,
    );
    expect(themeSource).toMatch(/\.actions \{\s*text-align: center;\s*\}/);
  });
});

describe("page()", () => {
  it("escapes the title", () => {
    expect(String(page("<x>", html``))).toContain(
      "<title>&lt;x&gt; · Octoroster</title>",
    );
  });
});
