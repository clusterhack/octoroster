import { describe, expect, it } from "vitest";
import { css, html, type HtmlValue } from "../../src/lib/html.js";

const render = (fragment: { toString(): string }) => String(fragment);

describe("html", () => {
  it("leaves literal template text untouched", () => {
    expect(render(html`<p class="x">Hi & bye</p>`)).toBe(
      '<p class="x">Hi & bye</p>',
    );
  });

  it("escapes & < > \" ' in interpolated strings", () => {
    expect(render(html`<p>${`& < > " '`}</p>`)).toBe(
      "<p>&amp; &lt; &gt; &quot; &#39;</p>",
    );
  });

  it("neutralizes script and attribute injection", () => {
    const name = `"><script>alert(1)</script>`;
    expect(render(html`<input value="${name}">`)).toBe(
      '<input value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">',
    );
  });

  it("does not double-escape nested html fragments", () => {
    const inner = html`<b>${"a&b"}</b>`;
    expect(render(html`<p>${inner}</p>`)).toBe("<p><b>a&amp;b</b></p>");
  });

  it("joins arrays of fragments and escapes arrays of strings", () => {
    const items = ["<1>", "<2>"].map((s) => html`<li>${s}</li>`);
    expect(render(html`<ul>${items}</ul>`)).toBe(
      "<ul><li>&lt;1&gt;</li><li>&lt;2&gt;</li></ul>",
    );
    expect(render(html`${["<a>", ["<b>"]]}`)).toBe("&lt;a&gt;&lt;b&gt;");
  });

  it("renders numbers and bigints", () => {
    expect(render(html`${42} ${10n}`)).toBe("42 10");
  });

  it("renders null, undefined and false as nothing", () => {
    const show = false;
    expect(render(html`[${null}${undefined}${show && html`<b>x</b>`}]`)).toBe(
      "[]",
    );
    expect(render(html`[${true}]`)).toBe("[true]");
  });

  it("has no escape hatch: look-alike objects are escaped", () => {
    const fake = {
      html: "<script>",
      toString: () => "<script>",
    } as unknown as HtmlValue;
    expect(render(html`${fake}`)).toBe("&lt;script&gt;");
  });

  it("produces a value whose toString is the rendered markup", () => {
    const page = html`<p>${"<x>"}</p>`;
    expect(`${String(page)}`).toBe("<p>&lt;x&gt;</p>");
    expect(page.toString()).toBe("<p>&lt;x&gt;</p>");
  });
});

describe("css", () => {
  it("passes a stylesheet through unescaped, for a <style> element", () => {
    const sheet = 'a > b { font-family: "Lato", sans-serif; }';
    expect(render(html`<style>${css(sheet)}</style>`)).toBe(
      `<style>${sheet}</style>`,
    );
  });

  it.each(["</style><script>alert(1)</script>", "a { content: '<' }", "<!--"])(
    "refuses text containing '<': %s",
    (text) => {
      expect(() => css(text)).toThrow(/</);
    },
  );
});
