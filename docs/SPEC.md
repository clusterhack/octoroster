# Spec: Octoroster — V1

Status: approved (2026-12-02); implemented (2026-12-04)
Background: [DESIGN.md](DESIGN.md). This spec settles the TODOs there for V1.

## Objective

Octoroster is an LTI 1.1 tool that runs inside Canvas. It records the student's GitHub account next to their Canvas identity and course enrollment. Course rosters for [Classroom50](https://github.com/foundation50/classroom50) can later be built from these records. V2 exports them as CSV; for now an operator pulls them from the database.

**Users**
- **Instructors** add the tool to their own Canvas course, with no Canvas admin involved.
- **Students** (and instructors) open the tool from the course, link their GitHub account once, and see what's recorded.
- **The operator** (the course staff running the deployment) hands out LTI credentials, runs the server, and handles exceptions such as unlocking a link by hand.

**User stories**
1. As an instructor, I can install Octoroster in my course with a consumer key, a shared secret and a config URL.
2. As a course member, when I open Octoroster I see my name, the course, my role, and my linked GitHub account if I have one.
3. As a course member without a link, I click "Proceed to GitHub", sign in with GitHub in a new tab, and my GitHub account gets recorded.
4. As a course member with a link, I can't change it myself. The page tells me to contact course staff.
5. As a course member, I can't link a GitHub account that someone else already linked. The attempt is refused and recorded for course staff to review.
6. As the operator, I can find which GitHub account belongs to which Canvas user in which course, with which role, by querying MongoDB. I can also list recorded link conflicts for a course.

## Key decisions

| Topic | Decision |
| --- | --- |
| LTI version | **LTI 1.1** basic launch, verified with OAuth 1.0a HMAC-SHA1. Instructors install it themselves with a consumer key and secret. (LTI 1.3 is out of scope for V1; see Deferred.) |
| Canvas install | We serve an XML config at `/lti/config.xml` for Canvas's "By URL" install. Privacy level is `public`, so names and emails come through. Placement is course navigation, with the link text "GitHub Link", visible to course members only. The config also declares the three required ids as custom fields (`$Canvas.user.loginId`, `$Canvas.user.id`, `$Canvas.course.id`), so the launch doesn't depend on Canvas adding them by default. |
| Credentials | **One shared consumer key/secret** for the whole deployment, set in env. The operator gives it to any instructor who asks. Records are still kept apart per Canvas instance by `tool_consumer_instance_guid`. |
| Shared GitHub accounts | **Not allowed.** A GitHub account (by numeric `id`) can be linked to at most one LMS user per platform, enforced by a unique index. When a different user tries to link an account that's already taken, the link is refused and a **link-conflict record** is stored for instructors to review. The person attempting the link isn't told who owns the account. |
| GitHub | A GitHub **OAuth App** that requests **no scopes**. The authorize URL sends `prompt=select_account`, so GitHub always shows its account picker and students see which account they are about to link. It also uses **PKCE** (`S256`), which GitHub recommends: `/github/start` stores a random verifier with the OAuth state and sends its SHA-256 challenge, and the callback sends the verifier with the code, so a stolen code is useless on its own. We call `GET /user` once and then **throw the access token away**. We store the numeric `id` and the `login` (logins can be renamed; ids can't). |
| Relinking | **Locked once linked.** No V1 code path can replace an existing link. The operator unlocks a link by hand with a `mongosh` command documented in the README. The reason: Classroom50 rosters are updated by hand today, so a silent relink would leave them out of sync. |
| Iframe constraints | Canvas shows the tool in an iframe. GitHub can't be framed, and browsers block third-party cookies. So the launch page **needs no cookies**. "Proceed to GitHub" opens a **new tab** at a URL carrying a **signed token** that identifies the user and the course they launched from. The token is valid for **30 minutes**, long enough for a student who leaves the page open for a while. An expired or invalid token is never a dead end: the student is told to reopen Octoroster from Canvas ("This link has expired. Please reopen Octoroster from your Canvas course to get a new one."), which issues a fresh token. GitHub OAuth `state` is stored server-side. Once the student clicks Proceed, a "Check status" button appears in the iframe; it calls a status endpoint with the same token and updates the page. Above the button, a short **"Before you continue"** note says (a) how long the button works and to reopen Octoroster from Canvas after that, and (b) that a linked account can only be changed by course staff, so students should check which GitHub account they're signed in as before authorizing (if it's the wrong one: close the GitHub tab, sign in with the right account, and click Proceed again). The **Canvas iframe uses no cookies.** The GitHub tab is a top-level page, so `/github/start` sets one short-lived **first-party** cookie there (`octoroster_oauth`: the OAuth state; `HttpOnly`, `SameSite=Lax`, `Path=/github`, 10 minutes, `Secure` on https), and `/github/callback` only accepts a state that matches it. This stops a sign-in started by one person (for example an authorize link sent to someone else) from being completed in another browser and linking that person's GitHub account to the sender. |
| User identity | Users are **keyed by Canvas login id** (at Rutgers, the **NetID**, `custom_canvas_user_login_id`), together with the Canvas instance. The LTI `user_id` and the numeric Canvas user id are **required as well**, and each is unique. A launch missing any of the three is rejected. |
| Multi-tenancy | Records are scoped by `tool_consumer_instance_guid`. Any Canvas instance works; Rutgers is the one we test against. |
| Rendering | Server-rendered HTML through a small auto-escaping `html` tagged-template helper. No client framework. The only browser script is the status check. |
| Look and feel (minor) | Pages should **look as much like the Rutgers Canvas instance (`rutgers.instructure.com`) as is practical**, so the tool feels native inside the Canvas frame. That means Canvas-style typography, spacing, buttons and links, with the Rutgers theme colors as brand colors. One hand-written stylesheet defines the colors and fonts as CSS custom properties (`--brand-primary`, `--link-color`, `--text-color`, `--font-family`, ...). The exact values are copied from the Rutgers Canvas theme during implementation and noted in the stylesheet with where they came from. No CSS framework, and no fonts or stylesheets loaded from third-party CDNs: the font stack names Canvas's font first and falls back to system fonts. |
| Roster export | **Deferred to V2.** |

## Tech Stack

- **Runtime:** Node.js **26 LTS**, pinned through `.nvmrc` (`26`) and `engines` (`>=26`).
  - **Production:** an Ubuntu 22.04 LTS VM. Node is installed globally from the NodeSource apt repo (`/usr/bin/node`). The server runs under **one of two supported process managers**, chosen by the operator:
    - **systemd** using `deploy/octoroster.service`, or
    - **PM2** (installed globally on the VM) using `deploy/ecosystem.config.cjs`. PM2 handles boot persistence itself through `pm2 startup systemd` and `pm2 save`.
    - PM2 is **not** a project dependency, and dev machines don't have it. Nothing in `package.json`, the code or the tests may need it. The server behaves the same under either manager: it logs to stdout/stderr, reads env through `--env-file`, and shuts down gracefully on `SIGINT`/`SIGTERM`.
  - The operator (the user) deploys. Claude writes the deployment files and instructions but never deploys.
  - **Service account:** a dedicated, unprivileged local account on the VM, **`octoroster`**, runs the server under either process manager and owns all app files. Its primary group is also **`octoroster`**, with **GID = UID** (an operator-chosen `<id>`). It has no login shell. The group is created first so the GID is guaranteed; `groupadd` fails loudly if the GID is taken, where `useradd --user-group` would silently pick another:
    ```sh
    sudo groupadd --gid <id> octoroster
    sudo useradd --uid <id> --gid octoroster --create-home --home-dir /home/octoroster --shell /usr/sbin/nologin octoroster
    id octoroster   # uid=<id>(octoroster) gid=<id>(octoroster) groups=<id>(octoroster)
    ```
  - **App location:** `/home/octoroster/octoroster`, a `git clone` of the repo (`origin`: `github.com/clusterhack/octoroster`). If the repo is private, the `octoroster` account uses a read-only deploy key. Deploying means running `git pull && npm ci && npm run build` as `octoroster` (`sudo -u octoroster ...`), then restarting through the chosen process manager.
  - **Paths that follow from this:** `.env` at `/home/octoroster/octoroster/.env` (gitignored, so `git pull` never touches it); PM2 state in `/home/octoroster/.pm2`.
  - **Development and testing:** Manjaro, with Node installed per user through nvm (`nvm use` reads `.nvmrc`). Nothing may depend on an nvm path; scripts call `node` and `npm` from `PATH`.
- **Language:** TypeScript (`strict: true`), ESM output.
- **Package manager:** npm, with `package-lock.json` committed.
- **Runtime dependencies (the whole list; anything else is ask-first):**
  - `fastify`: HTTP server with typed routes and JSON-schema validation
  - `@fastify/formbody`: parses `application/x-www-form-urlencoded` LTI POSTs
  - `mongodb`: official driver; no ODM
- **Built in, no dependency:** OAuth 1.0a signature checking (`node:crypto`), GitHub OAuth (global `fetch`), signed tokens (HMAC-SHA256), env loading (`node --env-file`).
- **Dev dependencies:** `typescript`, `tsx` (dev runner), `vitest` + `@vitest/coverage-v8` (needed by `test:coverage`), `mongodb-memory-server` (DB tests), `eslint` + `typescript-eslint`, `prettier`, `markdownlint-cli2` (Markdown lint, part of `npm run lint`), `@types/node`.
- **npm install scripts:** npm 11 blocks dependency install scripts unless they're approved. Each decision is recorded in `package.json` `allowScripts`. `esbuild` (pulled in by `tsx` and `vitest`) is denied: it works through its platform optional dependency. `mongodb-memory-server` is denied, so `npm ci` (including on the VM) never downloads a MongoDB binary; tests download the pinned binary on first use and cache it in `~/.cache/mongodb-binaries`. A new entry there needs the same approval as adding a dependency.
- **Formatting scope:** Prettier formats code and JSON. Markdown is left to markdownlint (`.markdownlint.yaml`; `npm run lint:md`), and hand-maintained editor and tool config (`.markdownlint.yaml`, `.vscode/`) is excluded through `.prettierignore`. `embeddedLanguageFormatting` is `off`: otherwise Prettier reformats the markup inside `html` tagged templates, which changes the rendered output.
- **Database:** MongoDB **8.x** (dev and production machines run different 8.x minor versions). The code may only use features available in **8.0**. Connection and credentials come only from `MONGODB_URI` (see Database access).

## Commands

```text
Install:     npm ci
Dev server:  npm run dev          # tsx watch --env-file=.env src/server.ts
Dev launch:  npm run dev:launch -- --login <netid> [--name N] [--role R]... [--course C] [--course-title T]   # signed launch form for the local server
Build:       npm run build        # tsc -p tsconfig.build.json → dist/, then scripts/copy-assets.mjs copies theme.css
Start:       npm start            # node --env-file=.env dist/server.js  (listens on 127.0.0.1:4000 only; Nginx proxies to it)
Test:        npm test             # vitest run
Test watch:  npm run test:watch   # vitest
Coverage:    npm run test:coverage  # vitest run --coverage
Typecheck:   npm run typecheck    # tsc --noEmit
Lint:        npm run lint         # eslint . && prettier --check . && markdownlint (lint:md)
Format:      npm run format       # prettier --write .
```

**Configuration (env, checked at startup; the process exits with a clear error if anything is missing or malformed):**

| Var | Purpose |
| --- | --- |
| `PORT` | Defaults to `4000` |
| `PUBLIC_BASE_URL` | `https://octoroster.do.clusterhack.net`. Used to rebuild the signed launch URL and the GitHub callback URL. |
| `MONGODB_URI` | Mongo connection string, including the database name and credentials. **Secret** (contains the password). |
| `LTI_CONSUMER_KEY` / `LTI_SHARED_SECRET` | The single shared LTI 1.1 credential pair |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | OAuth App credentials |
| `TOKEN_SECRET` | 32+ random bytes (base64) for signing link tokens |

`.env.example` lists every var with placeholders. `.env` is gitignored.

### Database access

| Environment | MongoDB | Credentials (`MONGODB_URI`) |
| --- | --- | --- |
| **Production** | `mongodb-org` apt package on the **same VM** (service `mongod`, config `/etc/mongod.conf`), listening on `127.0.0.1` only, with **access control turned on** (`security.authorization: enabled`) | A dedicated `octoroster` user with only **`readWrite` on the `octoroster` database** (no admin or cluster roles; `readWrite` is enough to create the indexes at startup). Password login (SCRAM-SHA-256), password URL-encoded: `mongodb://octoroster:<password>@127.0.0.1:27017/octoroster?authSource=octoroster`. TLS isn't needed because the connection never leaves the VM. |
| **Development** | Local MongoDB 8 | Whatever it accepts, usually `mongodb://127.0.0.1:27017/octoroster_dev` with no login. |
| **Tests** | `mongodb-memory-server` | None (the in-memory server runs without access control). |

- The production `.env` lives only on the VM at `/home/octoroster/octoroster/.env`, owned by `octoroster:octoroster` with permissions `600`.
- The app never handles MongoDB admin credentials. The operator creates users by hand with `mongosh`, following the README.
- If MongoDB rejects the credentials at startup, the process exits with a clear "MongoDB authentication failed" message that doesn't contain the URI.

## Routes

| Method & path | Purpose |
| --- | --- |
| `GET /lti/config.xml` | Canvas LTI 1.1 XML config (`application/xml`): launch URL from `PUBLIC_BASE_URL`, privacy `public`, custom fields for the required ids, course navigation placement (`visibility=members`) |
| `POST /lti/launch` | Accepts only `application/x-www-form-urlencoded` bodies. Checks the consumer key, OAuth 1.0a signature, timestamp and nonce, in that order (the nonce, the only check that writes, runs last). Upserts user, course and enrollment. Renders the launch page with `Cache-Control: no-store` (it contains a link token). |
| `GET /github/start?t=<token>` | Checks the token; if it is expired or invalid, shows a `401` page saying "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." Refuses an already-linked user (`409`, showing the link and "contact course staff"). Otherwise creates an `oauthStates` doc (state + PKCE verifier), sets the sign-in cookie and redirects (`302`) to GitHub authorize. |
| `GET /github/callback?code&state` | Requires the sign-in cookie to match `state` (else `400`, nothing consumed). `error=access_denied` (cancelled on GitHub) consumes the state and shows a "cancelled" page; any other authorize error consumes it and gives `502` "try again". Otherwise consumes the state (unknown, used or older than 10 minutes → `400`), exchanges the code (with the state's PKCE verifier) and calls `GET /user`; a code GitHub rejects → `400`, other GitHub failures → `502` "try again". It writes the link **only if this user has no link and no other user on the platform owns that GitHub `id`**. If another user owns it, it inserts a `linkConflicts` record and refuses. A user who is already linked keeps their link (`409` with "contact course staff", or `200` if it's the same account). Success shows the linked login and "you can close this tab". The sign-in cookie is cleared. |
| `GET /api/link-status?t=<token>` | Returns `{ linked: boolean, github?: { login } }` (the login only) for the iframe's "Check status" button, never cached. An expired or invalid token, or one for a user that no longer exists, gets `401` with `{ "error": "link-expired" }`, and the button then shows "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." |
| `GET /healthz` | `200` `{ "status": "ok" }` when MongoDB answers a ping; otherwise `503` `{ "status": "unavailable" }`, with no error details |

Every HTML page, and the `/github/start` redirect, is sent with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`: pages can contain link tokens, and their URLs can carry tokens, OAuth codes or `state`. Request logs record the path only, never the query string.

## Data Model (MongoDB)

Collection names are camelCase, and every document has `createdAt` and `updatedAt`. In the shapes below, `field?` means the field is always present but may be `null`. `github?` is the exception: it's **absent** until the user links an account, which keeps the `$exists` check and the partial unique index simple.

- **`users`**: `{ _id, platformGuid, canvasLoginId, ltiUserId, canvasUserId, name?, givenName?, familyName?, email?, sourcedId?, github?: { id: number, login: string, linkedAt: Date } }`
  - **Key:** unique `(platformGuid, canvasLoginId)`. Launches look users up by this and upsert on it.
  - Also unique: `(platformGuid, ltiUserId)` and `(platformGuid, canvasUserId)`. These catch identity mismatches (see below).
  - unique partial `(platformGuid, github.id)` (no shared GitHub accounts)
  - `canvasLoginId` and `ltiUserId` are strings and `canvasUserId` is a string of digits, stored exactly as Canvas sends them.
- **`courses`**: `{ _id, platformGuid, contextId, canvasCourseId?, title?, label? }`
  - unique `(platformGuid, contextId)`
- **`enrollments`**: `{ _id, userId, courseId, roles: string[], extRoles: string[], lastLaunchAt }`
  - unique `(userId, courseId)`. `roles` holds the course roles from the LTI `roles` param; `extRoles` holds Canvas's `ext_roles` as sent. They are kept apart because `ext_roles` mixes course roles with institution and system roles (a real instructor launch carried `urn:lti:instrole:ims/lis/Student`), so only `roles` is shown on the launch page or used to tell students from staff. Both are refreshed on every launch.
- **`ltiNonces`**: `{ consumerKey, nonce, createdAt }`. Unique `(consumerKey, nonce)`, TTL of 10 minutes.
- **`oauthStates`**: `{ state, codeVerifier, userId, courseId, createdAt }`. Unique `state`, TTL of 10 minutes, single use (deleted on callback). `codeVerifier` is the PKCE secret for that sign-in (see GitHub in the design table); it never leaves the server except in the token exchange and is never logged.
- **`linkConflicts`**: `{ _id, platformGuid, github: { id, login }, attemptedByUserId, attemptedFromCourseId, existingUserId, attemptedAt, reviewedAt?, reviewedBy?, note? }`
  - index `(attemptedFromCourseId, attemptedAt)`; index `(existingUserId)`
  - Append-only in V1. The `reviewed*` fields are reserved for the instructor review UI, which is deferred.
  - An instructor of course C cares about conflicts where `attemptedFromCourseId = C`, or where the existing owner is enrolled in C (a join through `enrollments`). The README documents a `mongosh` query for both.

When `platformGuid` is missing from a launch we fall back to the consumer key.

**Required identity fields:** `custom_canvas_user_login_id`, `user_id` and `custom_canvas_user_id` must all be present and non-empty, or the launch is rejected (`400`, nothing written) with the message "Octoroster could not read your Canvas login. Ask your instructor to check that the tool is installed with privacy level Public." A value counts as missing if it is empty after trimming, repeated, or an unsubstituted Canvas variable (a literal `$Canvas.…`, which Canvas sends when the privacy level withholds the real value). `custom_canvas_user_id` must also be all digits. Values are trimmed but otherwise stored as sent (NetIDs are not lowercased).

**Required course context:** a launch without `context_id` (not opened from a course) is rejected (`400`, nothing written) with the message "Open Octoroster from a Canvas course." A non-numeric `custom_canvas_course_id` is stored as `null`.

**Identity mismatch:** a launch can match an existing user on login id but carry a different `user_id` or `canvasUserId`, or match on `user_id` or `canvasUserId` but carry a different login id (for example after a NetID rename). The unique indexes reject it. The launch fails (`409`, nothing written) with a "contact course staff" message, and the mismatch is logged with the three ids for the operator to resolve by hand. Identities are never merged or re-keyed automatically.

Profile fields (`name`, `givenName`, `familyName`, `email`, `sourcedId`, and the course `title` and `label`) are stored as **`null` when the launch doesn't include them**. A missing profile field is never an error, and the launch page shows a placeholder in its place. A launch updates a profile field (and the course's `canvasCourseId`) **only when it carries a value**: a newer non-null value replaces the stored one, and a later launch without the field (`null`) never erases a last known value. A field is `null` only if no launch has ever supplied it. The `github` field is written only through a conditional update, `{ github: { $exists: false } }`. If the unique `(platformGuid, github.id)` index rejects that update with a duplicate-key error, the attempt counts as a conflict. That covers both the case where the account was already taken and two users racing to link the same account. A user linking a GitHub account that's already linked **to themselves** isn't a conflict; it's handled as "already linked".

## Project Structure

```text
src/
  server.ts            → entry point: load config, connect Mongo, ensure indexes, listen
  app.ts               → buildApp(deps): Fastify instance (no listen), used by tests
  config.ts            → env parsing and validation
  lti/
    oauth1.ts          → signature base string + HMAC-SHA1 verification (pure)
    params.ts          → launch params → validated user/course/enrollment fields (pure)
    launch.ts          → POST /lti/launch route
    configXml.ts       → GET /lti/config.xml
  github/
    oauth.ts           → authorize URL, code exchange, fetch /user (injectable fetch)
    routes.ts          → /github/start, /github/callback, /api/link-status
  db/
    client.ts          → MongoClient setup, ensureIndexes()
    users.ts, courses.ts, enrollments.ts, nonces.ts, oauthStates.ts, linkConflicts.ts
    launches.ts        → recordLaunch(): user, course and enrollment upserts for one launch
    util.ts            → shared index type and duplicate-key helpers
  lib/
    token.ts           → sign/verify short-lived HMAC tokens
    html.ts            → auto-escaping `html` tagged template, plus css() for the theme stylesheet
  views/
    layout.ts          → page() wrapper (inlines the theme) and sendPage() (no-store, no-referrer)
    launch.ts          → launch page, including the Check status script
    github.ts          → GitHub-tab result pages (linked, already linked, account in use, cancelled)
    error.ts           → error page
    theme.css          → Rutgers Canvas-matched custom properties + base styles (inlined into each page by the layout, so no static-file route or dependency is needed; `npm run build` copies it into `dist/`)
test/                  → mirrors src/, plus test/helpers (Mongo harness, LTI launch signer, fake GitHub and a GitHub-wired app) and test/fixtures; test/readme.test.ts runs the README's mongosh snippets
scripts/
  dev-launch.ts        → writes a signed, auto-submitting LTI launch form to a temp file and prints its path (localhost only)
  copy-assets.mjs      → copies non-TypeScript runtime files (theme.css) into a build folder after `tsc`
deploy/
  octoroster.service   → systemd unit (option A)
  ecosystem.config.cjs → PM2 app config (option B; .cjs because the package is ESM)
  nginx.conf.example   → reverse proxy to :4000
docs/
  DESIGN.md            → background design (existing)
  SPEC.md              → this file
  SPEC-<change>.md     → future delta specs
  plan.md, todo.md     → implementation plan and task list (spec-driven workflow)
  (all spec-driven-development docs live in docs/, not the repo root or tasks/)
```

## Code Style

- **2-space indentation everywhere** (TS, JSON, YAML, HTML/XML, CSS, Markdown); never 4 spaces or tabs. `.editorconfig` declares it, and `.prettierrc.json` sets `"tabWidth": 2` explicitly rather than relying on the default.
- Otherwise Prettier defaults (double quotes, trailing commas) and `typescript-eslint` recommended-type-checked.
- `camelCase` for values and functions, `PascalCase` for types, `kebab-case` nowhere in `src/`. Named exports only, no classes unless they hold state. Error subclasses that carry fields (for example `GithubOAuthError` with its `kind` and `status`) are fine.
- Pure logic (signature checks, tokens, param mapping) stays separate from I/O so it can be unit tested. Routes take their dependencies (db, GitHub client, clock) through `buildApp(deps)`; the GitHub client in turn takes an injectable `fetch`.
- Errors that reach the user render a plain error page with no stack trace. Details are logged with Fastify's logger (pino); secrets, tokens and signatures are never logged.

An illustrative example of the style (the real `src/lti/oauth1.ts` differs in detail, for example it also rejects signature methods other than HMAC-SHA1):

```ts
// src/lti/oauth1.ts (illustrative)
import { createHmac, timingSafeEqual } from "node:crypto";

export interface VerifyInput {
  method: "POST";
  url: string; // rebuilt from PUBLIC_BASE_URL, never from request headers
  params: Record<string, string>;
  consumerSecret: string;
}

export function verifySignature({ method, url, params, consumerSecret }: VerifyInput): boolean {
  const { oauth_signature: given, ...rest } = params;
  if (!given) return false;
  const expected = createHmac("sha1", `${rfc3986(consumerSecret)}&`)
    .update(baseString(method, url, rest))
    .digest();
  const actual = Buffer.from(given, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
```

## Testing Strategy

- **Framework:** Vitest. Tests live in `test/` and mirror `src/` (`test/lti/oauth1.test.ts`).
- **Unit (pure):** OAuth 1.0a base string and signature (checked against published OAuth 1.0a/LTI test vectors plus our own signed fixtures), token sign/verify/expiry, LTI param → record mapping (including rejecting launches without the required ids, and `null` for missing profile fields), HTML escaping, config validation.
- **Integration:** `buildApp()` with `app.inject()`, against `mongodb-memory-server`, with GitHub `fetch` stubbed. This covers the full launch → start → callback → status flow, nonce replay, an expired timestamp, a bad signature, an already-linked refusal, two concurrent callbacks for the same user (only one wins), a second user claiming an already-linked GitHub account (refused, with one conflict recorded), and two users racing to link the same GitHub account (one link, one conflict), a launch missing a required id (400), and an identity mismatch (409, nothing written).
- **Manual (before calling V1 done):** install in a Rutgers Canvas sandbox course and link GitHub as a test student and as an instructor, in Chrome and Safari. Visually compare each page with the surrounding Canvas UI.
- **Also tested:** the launch page's Check status script, run in `node:vm` against a small fake DOM; the built server (`dist/server.js`) as a child process, for startup failures, `/healthz` and graceful shutdown; and the README's `mongosh` snippets, run unchanged against a seeded database (skipped where `mongosh` isn't installed; telemetry off).
- **Coverage:** at least 90% lines on `src/lti/**`, `src/lib/**`, `src/github/**`; at least 80% overall. `vitest.config.ts` enforces these, so `npm run test:coverage` fails below them.
- Write each test before or alongside the code it covers. A failing test is never deleted or skipped without approval.

## Boundaries

- **Always**
  - Check the OAuth signature, timestamp (±5 min) and nonce before reading or writing any data from a launch.
  - Build the signed URL from `PUBLIC_BASE_URL`, never from `Host` or `X-Forwarded-*`.
  - Escape all interpolated HTML (go through `html.ts`, never string concatenation). The one unescaped path is `css()`, for the theme stylesheet inside `<style>`, and it refuses any text containing `<`.
  - Throw away GitHub access tokens right after `GET /user`.
  - Run `npm run typecheck && npm run lint && npm test` before every commit.
  - Update this spec before implementing anything that departs from it.
- **Ask first**
  - Adding or upgrading any runtime dependency, and adding dev dependencies beyond those listed.
  - Changing the data model or indexes, or routes Canvas or GitHub know about (launch URL, callback URL).
  - Any write to GitHub, Classroom50, or Canvas APIs.
  - Committing or pushing.
- **Never**
  - Run deploy commands or connect to the VM. The operator deploys; Claude only supplies files and instructions.
  - Commit secrets or `.env`.
  - Request GitHub OAuth scopes.
  - Add any code path that overwrites or clears an existing `github` link (V1 locking).
  - Log consumer secrets, OAuth signatures, link tokens, OAuth `state` values or the sign-in cookie, PKCE verifiers, GitHub codes or access tokens, or `MONGODB_URI` (including in config-validation and connection-error messages).
  - Disable signature checking, including in dev. Tests use properly signed fixtures.
  - Show the attempting user who owns a conflicting GitHub account, or delete `linkConflicts` records.

## Success Criteria

1. `GET /lti/config.xml` returns valid XML that Canvas accepts with "By URL" install, and the tool appears in course navigation.
2. A correctly signed launch returns `200` and shows the user's name, course title, role(s), and either their GitHub login or a "Proceed to GitHub" button.
3. A launch with a bad signature, an unknown consumer key, a timestamp more than 5 min off, or a reused nonce returns `401` and writes nothing.
4. After the first valid launch, exactly one `users` (keyed by Canvas login id), one `courses` and one `enrollments` doc exist for that user and course. Repeat launches update them (roles, profile fields, `lastLaunchAt`) and never duplicate.
5. A launch missing the Canvas login id, LTI `user_id` or Canvas user id returns `400` and writes nothing. A launch whose ids clash with an existing user's (same login id with a different `user_id` or Canvas id, or the reverse) returns `409`, writes nothing, and leaves a log entry.
6. "Proceed to GitHub" opens a new tab. Completing GitHub sign-in stores `github.id`, `github.login` and `linkedAt` on the user, and the tab shows a success message.
7. In the iframe, "Check status" shows the linked login without a relaunch.
8. A user who already has a link sees it on launch with no "Proceed" button. Hitting `/github/start` or completing a callback for that user leaves the stored link unchanged and shows a "contact course staff" message.
9. Link tokens older than 30 minutes and reused or unknown OAuth `state` values are rejected. An expired or invalid link token, at `/github/start` or through "Check status", tells the student "This link has expired. Please reopen Octoroster from your Canvas course to get a new one."
10. When user B completes GitHub sign-in with an account already linked to user A on the same platform, B stays unlinked and A's link is unchanged. Exactly one `linkConflicts` record is created with B, A, the GitHub id and login, B's course, and a timestamp. B sees a message saying the account is already in use and the attempt has been recorded for course staff, without A's identity.
11. No third-party cookies are needed anywhere in the launch → link → status flow: the Canvas iframe uses none, and the GitHub tab uses only its own first-party sign-in cookie (it works in Safari with third-party cookies blocked). A GitHub callback without the matching cookie is refused and links nothing.
12. The server starts on port 4000 behind the Nginx config in `deploy/`, under **either** systemd **or** PM2, and survives a VM reboot under either. `GET /healthz` returns `200`, and a `SIGTERM` stops it cleanly (in-flight requests finish, Mongo connection closes). Startup fails fast when env vars are missing or invalid, or when MongoDB rejects the credentials, and the error output never contains `MONGODB_URI` or the password.
13. Every page uses the shared theme. In the Rutgers Canvas sandbox, colors, typography and buttons look like the surrounding Canvas UI, with no clashing styles (checked by eye during the manual test, so this one is subjective).
14. All automated tests pass and the coverage targets above are met. The manual Canvas check in Testing Strategy passes.
15. The README documents install for instructors, operator setup (env, GitHub OAuth App, Nginx, both process-manager options (systemd or PM2), and MongoDB: turning on access control and creating the `octoroster` user), the `mongosh` command for unlocking a user's GitHub link, and the `mongosh` query that lists a course's link conflicts.

## Out of Scope (Deferred)

- **V2: roster CSV export** for instructors, in Classroom50's expected format (its own delta spec).
- **V3: direct Classroom50 integration:** Octoroster updates Classroom50 rosters itself, which in turn allows self-service relinking that propagates.
- Instructor or admin UI for viewing rosters, **reviewing link conflicts** (marking them reviewed, adding notes), or unlocking links. V1 records conflicts, and review happens through manual DB queries. The review UI is a natural fit for V2, next to the roster export.
- Notifying instructors (email or Canvas) when a conflict happens.
- **V4 or later (low priority): LTI 1.3 / LTI Advantage** (needs a Canvas admin Developer Key, which goes against self-install).
- Grade passback, Names & Roles roster sync, and other LMSs (other LTI 1.1 platforms may work but are untested).
- Deployment automation and CI pipelines.
- Dynamic theming: reading the theme of whichever Canvas instance launched the tool (for example through Canvas's brand-config launch variables) instead of hard-coding Rutgers values.
- Automatic handling of NetID renames or other identity changes (re-keying or merging user records). V1 rejects the mismatch and the operator fixes it by hand.
- **Future consideration: data retention.** V1 keeps all records indefinitely. We know of no FERPA retention requirement, but a later version should look at retention and deletion policy (for example purging at the end of term, or deleting on request) and confirm it with Rutgers.

## Open Questions

None open.

**Resolved (2026-12-01):**
- One shared LTI consumer key/secret.
- Shared GitHub accounts are refused and recorded in `linkConflicts`. Instructors review conflicts in V1 with a `mongosh` query.
- Rutgers Canvas allows privacy level `public` (names and emails). Any profile field that's missing anyway is stored as `null`.
- Data retention: no known requirement. Logged as a future consideration under Out of Scope.
