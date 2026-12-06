import type { CourseDoc } from "../db/courses.js";
import type { UserDoc } from "../db/users.js";
import { html, type SafeHtml } from "../lib/html.js";
import { TOKEN_TTL_MS } from "../lib/token.js";
import type { CourseSection } from "../lti/params.js";
import { shortRoleNames } from "../lti/roles.js";
import type { RosterCounts } from "../roster/export.js";
import { page } from "./layout.js";

export interface LaunchPageData {
  user: UserDoc;
  course: CourseDoc;
  /** Course roles only (not ext_roles). */
  roles: readonly string[];
  /** The user's stored sections in this course, if any are recorded. */
  sections?: readonly CourseSection[];
  /** Signed link token for /github/start (unused once linked). */
  token: string;
  /** Course staff only: the student counts and a roster token. */
  roster?: { counts: RosterCounts; token: string };
}

const LINK_MINUTES = Math.round(TOKEN_TTL_MS / 60_000);

/** Shown for an expired or invalid link token, here and at /github/start. */
export const LINK_EXPIRED =
  "This link has expired. Please reopen Octoroster from your Canvas course to get a new one.";

/**
 * The page's only script: after Proceed is clicked, shows "Check status",
 * which asks /api/link-status and updates the page. It writes text only
 * through textContent. Its strings are fixed; the token and the expired
 * message come from the button's data attributes, which html`` escapes.
 * (Written as an html`` literal with no interpolation, so it is trusted
 * as-is; it must not use backticks, "${" or backslashes.)
 */
export const LINK_STATUS_SCRIPT = html`<script>
(function () {
  var button = document.getElementById("check-status");
  var proceed = document.getElementById("proceed");
  var status = document.getElementById("link-status");
  var login = document.getElementById("github-login");
  var steps = document.getElementById("link-steps");
  if (!button || !proceed || !status || !login || !steps) return;

  function reveal() {
    button.hidden = false;
  }
  proceed.addEventListener("click", reveal);
  proceed.addEventListener("auxclick", reveal);

  function done(message) {
    status.textContent = message;
    steps.hidden = true;
    button.hidden = true;
  }
  function retry(message) {
    status.textContent = message;
    button.disabled = false;
  }

  button.addEventListener("click", function () {
    button.disabled = true;
    status.textContent = "Checking…";
    fetch("/api/link-status?t=" + encodeURIComponent(button.dataset.token), {
      cache: "no-store",
      credentials: "omit",
    })
      .then(function (res) {
        if (res.status === 401) return { expired: true };
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (body) {
        if (body.expired) {
          done(button.dataset.expired);
        } else if (body.linked) {
          login.textContent = body.github.login;
          done("Your GitHub account is linked. It can't be changed here; to change it, contact course staff.");
        } else {
          retry("Not linked yet. Finish signing in on the GitHub tab, then check again.");
        }
      })
      .catch(function () {
        retry("Couldn't check right now. Please try again in a moment.");
      });
  });
})();
</script>`;

function displayName(user: UserDoc): string {
  const parts = [user.givenName, user.familyName].filter(Boolean);
  return (
    user.name ?? (parts.length > 0 ? parts.join(" ") : "(name not provided)")
  );
}

/**
 * The user's sections as Canvas sent them, in section-id order; nothing
 * when none is recorded. (The CSV uses a different form: exportSection.)
 */
function sectionRow(sections: readonly CourseSection[] | undefined) {
  if (sections === undefined || sections.length === 0) return null;
  const label = sections.length === 1 ? "Section" : "Sections";
  return html`<dt>${label}</dt>
<dd>${sections.map((s) => s.name).join("; ")}</dd>
`;
}

/** The counts, with singular forms for one student. */
function countsText({ linked, unlinked }: RosterCounts): SafeHtml {
  const linkedText =
    linked === 1
      ? html`1 student has linked a GitHub account.`
      : html`${linked} students have linked a GitHub account.`;
  const unlinkedText =
    unlinked === 1
      ? html`1 student opened Octoroster but hasn't linked one.`
      : html`${unlinked} students opened Octoroster but haven't linked one.`;
  return html`${linkedText} ${unlinkedText}`;
}

/**
 * Course staff's download. A form, not a link, so the roster token travels
 * in the POST body and never appears in a URL (address bar, history, the
 * downloads list or a copied link).
 */
function rosterSection({
  counts,
  token,
}: NonNullable<LaunchPageData["roster"]>): SafeHtml {
  return html`<section aria-labelledby="course-roster">
<h2 id="course-roster">Course roster</h2>
<p>${countsText(counts)}</p>
<p>Students who haven't opened Octoroster aren't listed. The file includes only students with a linked account.</p>
<form class="actions" method="post" action="/roster.csv" target="_blank" rel="noopener">
<input type="hidden" name="t" value="${token}">
<button type="submit" class="button">Download roster (CSV)</button>
</form>
</section>`;
}

export function launchPage({
  user,
  course,
  roles,
  sections,
  token,
  roster,
}: LaunchPageData): SafeHtml {
  const github = user.github
    ? html`<dt>GitHub account</dt>
<dd><strong>${user.github.login}</strong></dd>
</dl>
<p>Your GitHub account is linked. It can't be changed here; to change it, contact course staff.</p>`
    : html`<dt>GitHub account</dt>
<dd id="github-login">Not linked yet</dd>
</dl>
<div id="link-steps">
<aside class="info-box" aria-label="Before you continue">
<p><strong>Before you continue</strong></p>
<ul>
<li>This button works for ${String(LINK_MINUTES)} minutes. After that, you have to reopen this page from Canvas for a fresh link.</li>
<li>Once linked, your GitHub account can only be changed by course staff. On GitHub, check which account you're signed in as before you authorize. If it's the wrong one, close the GitHub tab, sign in with the right account, and click Proceed to GitHub again.</li>
</ul>
</aside>
<p class="actions"><a id="proceed" class="button button-primary" href="/github/start?t=${token}" target="_blank" rel="noopener">Proceed to GitHub</a></p>
<p>GitHub sign-in opens in a new tab. When you're done there, come back to this page and click Check status.</p>
</div>
<p class="actions"><button type="button" id="check-status" hidden data-token="${token}" data-expired="${LINK_EXPIRED}">Check status</button></p>
<p id="link-status" role="status" aria-live="polite"></p>
${LINK_STATUS_SCRIPT}`;

  // What only course staff see goes below one rule, apart from the
  // sections every user sees.
  const staffSections = roster ? [rosterSection(roster)] : [];
  const staffOnly =
    staffSections.length > 0 ? html`\n<hr>\n${staffSections}` : null;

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
${sectionRow(sections)}<dt>Role</dt>
<dd>${shortRoleNames(roles).join(", ") || "(none)"}</dd>
${github}${staffOnly}`,
  );
}
