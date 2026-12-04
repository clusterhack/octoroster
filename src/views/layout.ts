import type { FastifyReply } from "fastify";
import { html, type SafeHtml } from "../lib/html.js";

// Minimal placeholder styling; the Rutgers Canvas theme replaces it in
// Task 16. Written as an html`` literal so the CSS is trusted as-is.
const STYLE = html`
  body { font-family: system-ui, sans-serif; line-height: 1.5; margin: 0; padding: 1rem; }
  main { max-width: 40rem; }
  dt { font-weight: bold; }
  dd { margin: 0 0 0.5rem 0; }
  .notice { border-left: 4px solid #b58900; background: #fdf6e3; padding: 0.5rem 1rem; margin: 1rem 0; }
  .notice p { margin: 0; }
  .notice ul { margin: 0.25rem 0 0 0; padding-left: 1.25rem; }
`;

/** A complete HTML document around `body`. */
export function page(title: string, body: SafeHtml): SafeHtml {
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Octoroster</title>
<style>${STYLE}</style>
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
