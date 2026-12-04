// Pages shown in the GitHub tab (opened from the launch page).
import { html, type SafeHtml } from "../lib/html.js";
import { page } from "./layout.js";

export function linkedPage(githubLogin: string, canvasLogin: string): SafeHtml {
  return page(
    "GitHub account linked",
    html`<h1>GitHub account linked</h1>
<p>Your GitHub account <strong>${githubLogin}</strong> is now linked to your Canvas login <strong>${canvasLogin}</strong>.</p>
<p>You can close this tab and return to Canvas.</p>`,
  );
}

export function alreadyLinkedPage(
  githubLogin: string,
  sameAccount: boolean,
): SafeHtml {
  const body = sameAccount
    ? html`<p>Your Canvas account is already linked to this GitHub account, <strong>${githubLogin}</strong>. Nothing changed.</p>
<p>You can close this tab and return to Canvas.</p>`
    : html`<p>Your Canvas account is already linked to the GitHub account <strong>${githubLogin}</strong>.</p>
<p>A link can't be changed here. To change it, contact course staff.</p>`;
  return page(
    "Already linked",
    html`<h1>Already linked</h1>
${body}`,
  );
}

/**
 * Shown to a user whose GitHub account is already linked to someone else.
 * Never names the other user.
 */
export function accountInUsePage(githubLogin: string): SafeHtml {
  return page(
    "GitHub account already in use",
    html`<h1>GitHub account already in use</h1>
<p>The GitHub account <strong>${githubLogin}</strong> is already linked to another Canvas user, so it can't be linked to yours. Nothing was changed.</p>
<p>This attempt has been recorded for course staff to review. If <strong>${githubLogin}</strong> is your GitHub account, contact course staff. Otherwise, close this tab and link your own account instead.</p>`,
  );
}

export function cancelledPage(): SafeHtml {
  return page(
    "Sign-in cancelled",
    html`<h1>Sign-in cancelled</h1>
<p>GitHub sign-in was cancelled, so nothing was linked.</p>
<p>To try again, close this tab, go back to Octoroster in Canvas and click Proceed to GitHub.</p>`,
  );
}
