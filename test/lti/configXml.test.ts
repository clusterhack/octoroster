import type { Db } from "mongodb";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { buildConfigXml } from "../../src/lti/configXml.js";
import { testConfig } from "../helpers/config.js";

const config = testConfig();

/**
 * Minimal XML well-formedness check: one XML declaration, properly nested
 * and closed elements, quoted attributes, and no raw `<` or bare `&` in
 * text. (The output is also validated with xmllint during development.)
 */
function assertWellFormed(xml: string): void {
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
  const body = xml.slice(xml.indexOf("?>") + 2);
  const stack: string[] = [];
  const TAG =
    /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*"[^"<]*")*)\s*(\/?)>/y;
  let i = 0;
  let roots = 0;
  while (i < body.length) {
    if (body[i] === "<") {
      TAG.lastIndex = i;
      const m = TAG.exec(body);
      expect(
        m,
        `malformed tag at ${String(i)}: ${body.slice(i, i + 40)}`,
      ).not.toBeNull();
      if (!m) return;
      const [whole, closing, name, , selfClosing] = m;
      if (closing) {
        expect(stack.pop()).toBe(name);
      } else if (!selfClosing) {
        if (stack.length === 0) roots++;
        stack.push(name ?? "");
      }
      i += whole.length;
    } else {
      const next = body.indexOf("<", i);
      const text = body.slice(i, next === -1 ? undefined : next);
      expect(text).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/);
      if (stack.length === 0) expect(text.trim()).toBe("");
      i = next === -1 ? body.length : next;
    }
  }
  expect(stack).toEqual([]);
  expect(roots).toBe(1);
}

/** Text of `<lticm:property name="…">` elements, in document order. */
function properties(xml: string): Record<string, string> {
  return Object.fromEntries(
    [...xml.matchAll(/<lticm:property name="([^"]+)">([^<]*)</g)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
}

describe("buildConfigXml", () => {
  const xml = buildConfigXml("https://octoroster.example.edu");

  it("is well-formed XML", () => {
    assertWellFormed(xml);
  });

  it("has the launch URL, public privacy and course navigation", () => {
    expect(xml).toContain(
      "<blti:launch_url>https://octoroster.example.edu/lti/launch</blti:launch_url>",
    );
    expect(xml).toContain(
      '<blti:extensions platform="canvas.instructure.com">',
    );
    expect(xml).toContain("<blti:title>Octoroster</blti:title>");
    expect(properties(xml).privacy_level).toBe("public");
    const nav =
      /<lticm:options name="course_navigation">([\s\S]*?)<\/lticm:options>/.exec(
        xml,
      );
    expect(nav).not.toBeNull();
    expect(properties(nav?.[1] ?? "")).toMatchObject({
      url: "https://octoroster.example.edu/lti/launch",
      text: "GitHub Link",
      visibility: "members",
      enabled: "true",
    });
  });

  it("asks Canvas for the ids a launch requires, then the user's sections", () => {
    const custom = /<blti:custom>([\s\S]*?)<\/blti:custom>/.exec(xml);
    const fields = properties(custom?.[1] ?? "");
    expect(fields).toEqual({
      canvas_user_login_id: "$Canvas.user.loginId",
      canvas_user_id: "$Canvas.user.id",
      canvas_course_id: "$Canvas.course.id",
      canvas_course_sections: "$Canvas.course.sections",
    });
    expect(Object.keys(fields).at(-1)).toBe("canvas_course_sections");
  });

  it("matches the snapshot", () => {
    expect(xml).toMatchSnapshot();
  });

  it("escapes interpolated values", () => {
    const odd = buildConfigXml(`https://a.example/x?a=1&b=<"'>`);
    assertWellFormed(odd);
    expect(odd).toContain(
      "<blti:launch_url>https://a.example/x?a=1&amp;b=&lt;&quot;&#39;&gt;/lti/launch</blti:launch_url>",
    );
    expect(odd).not.toContain("&b=");
  });
});

describe("GET /lti/config.xml", () => {
  it("serves the config for PUBLIC_BASE_URL as application/xml", async () => {
    // The route never touches the database.
    const app = buildApp({ db: {} as Db, config, logger: false });
    const res = await app.inject({ method: "GET", url: "/lti/config.xml" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/xml; charset=utf-8");
    expect(res.body).toBe(buildConfigXml(config.publicBaseUrl));
    await app.close();
  });
});
