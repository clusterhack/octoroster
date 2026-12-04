import { html, type SafeHtml } from "../lib/html.js";
import { page } from "./layout.js";

/** A page explaining why a request could not be completed. */
export function errorPage(title: string, message: string): SafeHtml {
  return page(
    title,
    html`<h1>${title}</h1>
<div class="error-box"><p>${message}</p></div>`,
  );
}
