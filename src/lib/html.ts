// Auto-escaping HTML templates.
//
//   html`<p>Hello, ${name}</p>`
//
// Every interpolated value is escaped unless it is itself the result of an
// `html` template. There is deliberately no way to mark an arbitrary string
// as safe: trusted fragments are tracked in a module-private WeakSet, so a
// look-alike object cannot bypass escaping. The one exception is css(), for
// the contents of a <style> element, and it refuses any text with a "<".

export interface SafeHtml {
  toString(): string;
}

export type HtmlValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | SafeHtml
  | readonly HtmlValue[];

const trusted = new WeakSet<object>();

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

function renderValue(value: HtmlValue): string {
  if (value === null || value === undefined || value === false) {
    return "";
  }
  if (Array.isArray(value)) {
    return (value as readonly HtmlValue[]).map(renderValue).join("");
  }
  if (typeof value === "object" && trusted.has(value)) {
    return value.toString();
  }
  return escape(String(value));
}

export function html(
  strings: TemplateStringsArray,
  ...values: HtmlValue[]
): SafeHtml {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += renderValue(value) + (strings[i + 1] ?? "");
  });
  const fragment: SafeHtml = Object.freeze({ toString: () => out });
  trusted.add(fragment);
  return fragment;
}

/**
 * A stylesheet for a <style> element. Escaping would break CSS (quoted
 * font names), so the text goes in as-is, and is refused if it contains
 * "<": without one it can't close the element or open another.
 */
export function css(text: string): SafeHtml {
  if (text.includes("<")) {
    throw new Error('css: stylesheet text must not contain "<"');
  }
  const fragment: SafeHtml = Object.freeze({ toString: () => text });
  trusted.add(fragment);
  return fragment;
}
