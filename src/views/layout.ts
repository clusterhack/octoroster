import type { FastifyReply } from "fastify";
import { readFileSync } from "node:fs";
import { css, html, type SafeHtml } from "../lib/html.js";

/**
 * The Rutgers Canvas theme (see theme.css), read once at startup. The build
 * copies theme.css next to the compiled layout (scripts/copy-assets.mjs).
 */
export const THEME_CSS = readFileSync(
  new URL("theme.css", import.meta.url),
  "utf8",
);
const THEME = css(THEME_CSS);

/** A complete HTML document around `body`. */
export function page(title: string, body: SafeHtml): SafeHtml {
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Octoroster</title>
<style>${THEME}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

/**
 * Sends an HTML page. Pages can contain link tokens, and their URLs can
 * carry tokens or OAuth codes, so nothing is cached and no Referer is sent
 * to other sites.
 */
export function sendPage(
  reply: FastifyReply,
  status: number,
  body: SafeHtml,
): FastifyReply {
  return reply
    .code(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("cache-control", "no-store")
    .header("referrer-policy", "no-referrer")
    .send(String(body));
}
