import type { CourseDoc } from "../db/courses.js";
import type { UserDoc } from "../db/users.js";
import { html, type SafeHtml } from "../lib/html.js";
import { TOKEN_TTL_MS } from "../lib/token.js";
import { page } from "./layout.js";

export interface LaunchPageData {
  user: UserDoc;
  course: CourseDoc;
  /** Course roles only (not ext_roles). */
  roles: readonly string[];
  /** Signed link token for /github/start (unused once linked). */
  token: string;
}

/** "urn:lti:role:ims/lis/TeachingAssistant" → "TeachingAssistant". */
export function shortRoleNames(roles: readonly string[]): string[] {
  return [...new Set(roles.map((r) => r.split(/[/#:]/).at(-1) ?? r))];
}

const LINK_MINUTES = Math.round(TOKEN_TTL_MS / 60_000);

function displayName(user: UserDoc): string {
  const parts = [user.givenName, user.familyName].filter(Boolean);
  return (
    user.name ?? (parts.length > 0 ? parts.join(" ") : "(name not provided)")
  );
}

export function launchPage({
  user,
  course,
  roles,
  token,
}: LaunchPageData): SafeHtml {
  const github = user.github
    ? html`<dt>GitHub account</dt>
<dd><strong>${user.github.login}</strong></dd>
</dl>
<p>Your GitHub account is linked. It can't be changed here; to change it, contact course staff.</p>`
    : html`<dt>GitHub account</dt>
<dd>Not linked yet</dd>
</dl>
<aside class="notice" aria-label="Before you continue">
<p><strong>Before you continue</strong></p>
<ul>
<li>This button works for ${String(LINK_MINUTES)} minutes. After that, reopen Octoroster from Canvas.</li>
<li>Once linked, your GitHub account can only be changed by course staff. On GitHub, check which account you're signed in as before you authorize. If it's the wrong one, close the GitHub tab, sign in with the right account, and click Proceed to GitHub again.</li>
</ul>
</aside>
<p><a href="/github/start?t=${token}" target="_blank" rel="noopener">Proceed to GitHub</a></p>
<p>GitHub sign-in opens in a new tab. When you're done there, come back to this page.</p>`;

  return page(
    "Your GitHub account",
    html`<h1>Your GitHub account</h1>
<dl>
<dt>Name</dt>
<dd>${displayName(user)}</dd>
<dt>Canvas login</dt>
<dd>${user.canvasLoginId}</dd>
<dt>Course</dt>
<dd>${course.title ?? course.label ?? "(untitled course)"}</dd>
<dt>Role</dt>
<dd>${shortRoleNames(roles).join(", ") || "(none)"}</dd>
${github}`,
  );
}
