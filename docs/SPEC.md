# Spec: Octoroster — V2

Status: V1 approved (2026-12-02), implemented (2026-12-04). V2 (the roster export and Canvas sections, from the delta spec [SPEC-roster-export.md](SPEC-roster-export.md)) approved (2026-12-04), amended (2026-12-05), implemented (2026-12-06).
Background: [DESIGN.md](DESIGN.md). V1 settled the TODOs there; V2 adds the roster export.

## Objective

Octoroster is an LTI 1.1 tool that runs inside Canvas. It records the student's GitHub account next to their Canvas identity, course enrollment and Canvas sections. Course staff download the course's roster from Octoroster as a CSV that [Classroom50](https://github.com/foundation50/classroom50) accepts as-is.

**Users**
- **Instructors** add the tool to their own Canvas course, with no Canvas admin involved.
- **Course staff** (instructors and TAs) download the course roster for Classroom50 from the Octoroster page.
- **Students** (and instructors) open the tool from the course, link their GitHub account once, and see what's recorded.
- **The operator** (the course staff running the deployment) hands out LTI credentials, runs the server, and handles exceptions such as unlocking a link or listing link conflicts by hand.

**User stories**
1. As an instructor, I can install Octoroster in my course with a consumer key, a shared secret and a config URL.
2. As a course member, when I open Octoroster I see my name, the course, my section if Canvas sent it, my role, and my linked GitHub account if I have one.
3. As a course member without a link, I click "Proceed to GitHub", sign in with GitHub in a new tab, and my GitHub account gets recorded.
4. As a course member with a link, I can't change it myself. The page tells me to contact course staff.
5. As a course member, I can't link a GitHub account that someone else already linked. The attempt is refused and recorded for course staff to review.
6. As the operator, I can find which GitHub account belongs to which Canvas user in which course, with which role, by querying MongoDB. I can also list recorded link conflicts for a course.
7. As an instructor or TA, when I open Octoroster in my course I see how many students have linked a GitHub account and how many opened Octoroster without linking, and a "Download roster (CSV)" button.
8. As an instructor or TA, I click the button and get a CSV of the linked students, each with their Canvas section, that Classroom50's "Upload roster" accepts without edits.
9. As a student, I never see the button, and the download refuses me.

## Key decisions

| Topic | Decision |
| --- | --- |
| LTI version | **LTI 1.1** basic launch, verified with OAuth 1.0a HMAC-SHA1. Instructors install it themselves with a consumer key and secret. (LTI 1.3 is out of scope; see Deferred.) |
| Canvas install | We serve an XML config at `/lti/config.xml` for Canvas's "By URL" install. Privacy level is `public`, so names and emails come through. Placement is course navigation, with the link text "GitHub Link", visible to course members only. The config also declares four custom fields: the three required ids (`$Canvas.user.loginId`, `$Canvas.user.id`, `$Canvas.course.id`), so the launch doesn't depend on Canvas adding them by default, and the user's sections in the course (`$Canvas.course.sections`). A course keeps the configuration Canvas read at install time, so an install from before V2 sends no sections until its Custom Fields are updated (the README says how). |
| Credentials | **One shared consumer key/secret** for the whole deployment, set in env. The operator gives it to any instructor who asks. Records are still kept apart per Canvas instance by `tool_consumer_instance_guid`. |
| Shared GitHub accounts | **Not allowed.** A GitHub account (by numeric `id`) can be linked to at most one LMS user per platform, enforced by a unique index. When a different user tries to link an account that's already taken, the link is refused and a **link-conflict record** is stored for instructors to review. The person attempting the link isn't told who owns the account. |
| GitHub | A GitHub **OAuth App** that requests **no scopes**. The authorize URL sends `prompt=select_account`, so GitHub always shows its account picker and students see which account they are about to link. It also uses **PKCE** (`S256`), which GitHub recommends: `/github/start` stores a random verifier with the OAuth state and sends its SHA-256 challenge, and the callback sends the verifier with the code, so a stolen code is useless on its own. We call `GET /user` once and then **throw the access token away**. We store the numeric `id` and the `login` (logins can be renamed; ids can't). |
| Relinking | **Locked once linked.** No code path can replace an existing link. The operator unlocks a link by hand with a `mongosh` command documented in the README. The reason: Classroom50 rosters are updated by hand today, so a silent relink would leave them out of sync. |
| Iframe constraints | Canvas shows the tool in an iframe. GitHub can't be framed, and browsers block third-party cookies. So the launch page **needs no cookies**. "Proceed to GitHub" opens a **new tab** at a URL carrying a **signed token** that identifies the user and the course they launched from. The token is valid for **30 minutes**, long enough for a student who leaves the page open for a while. An expired or invalid token is never a dead end: the student is told to reopen Octoroster from Canvas ("This link has expired. Please reopen Octoroster from your Canvas course to get a new one."), which issues a fresh token. GitHub OAuth `state` is stored server-side. Once the student clicks Proceed, a "Check status" button appears in the iframe; it calls a status endpoint with the same token and updates the page. Above the button, a short **"Before you continue"** note says (a) how long the button works and to reopen Octoroster from Canvas after that, and (b) that a linked account can only be changed by course staff, so students should check which GitHub account they're signed in as before authorizing (if it's the wrong one: close the GitHub tab, sign in with the right account, and click Proceed again). The **Canvas iframe uses no cookies.** The GitHub tab is a top-level page, so `/github/start` sets one short-lived **first-party** cookie there (`octoroster_oauth`: the OAuth state; `HttpOnly`, `SameSite=Lax`, `Path=/github`, 10 minutes, `Secure` on https), and `/github/callback` only accepts a state that matches it. This stops a sign-in started by one person (for example an authorize link sent to someone else) from being completed in another browser and linking that person's GitHub account to the sender. |
| User identity | Users are **keyed by Canvas login id** (at Rutgers, the **NetID**, `custom_canvas_user_login_id`), together with the Canvas instance. The LTI `user_id` and the numeric Canvas user id are **required as well**, and each is unique. A launch missing any of the three is rejected. |
| Multi-tenancy | Records are scoped by `tool_consumer_instance_guid`. Any Canvas instance works; Rutgers is the one we test against. |
| Rendering | Server-rendered HTML through a small auto-escaping `html` tagged-template helper. No client framework. The only browser script is the status check. |
| Look and feel (minor) | Pages should **look as much like the Rutgers Canvas instance (`rutgers.instructure.com`) as is practical**, so the tool feels native inside the Canvas frame. That means Canvas-style typography, spacing, buttons and links, with the Rutgers theme colors as brand colors. One hand-written stylesheet defines the colors and fonts as CSS custom properties (`--brand-primary`, `--link-color`, `--text-color`, `--font-family`, ...). The exact values are copied from the Rutgers Canvas theme during implementation and noted in the stylesheet with where they came from. No CSS framework, and no fonts or stylesheets loaded from third-party CDNs: the font stack names Canvas's font first and falls back to system fonts. |
| Roster export | **Course staff download a CSV for Classroom50** from the launch page (see Roster export). Students only, linked only, one course per file, sorted by NetID. The download is a form `POST` carrying a separate 30-minute **roster token**, never a URL, and staff access is checked against the stored enrollment at download time. |
| Canvas sections | Recorded from `$Canvas.course.sections` at **every launch**, stored on the enrollment as Canvas sent them, shown on the user's page, and exported in a `section` column in a normalized form (`IT 22:544:650:01` → `section-it-22-544-650-01`). A launch without them keeps what was stored. |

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
Dev launch:  npm run dev:launch -- --login <netid> [--name N] [--role R]... [--course C] [--course-title T] [--section ID:NAME]... [--sections-raw V]   # signed launch form for the local server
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
| `TOKEN_SECRET` | 32+ random bytes (base64) for signing link tokens, and roster tokens through a key derived from it |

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
| `GET /lti/config.xml` | Canvas LTI 1.1 XML config (`application/xml`): launch URL from `PUBLIC_BASE_URL`, privacy `public`, custom fields for the required ids and the user's sections, course navigation placement (`visibility=members`) |
| `POST /lti/launch` | Accepts only `application/x-www-form-urlencoded` bodies. Checks the consumer key, OAuth 1.0a signature, timestamp and nonce, in that order (the nonce, the only check that writes, runs last). Upserts user, course and enrollment (with the user's sections when the launch carries them). Renders the launch page with `Cache-Control: no-store` (it contains a link token, and for course staff a roster token). |
| `GET /github/start?t=<token>` | Checks the token; if it is expired or invalid, shows a `401` page saying "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." Refuses an already-linked user (`409`, showing the link and "contact course staff"). Otherwise creates an `oauthStates` doc (state + PKCE verifier), sets the sign-in cookie and redirects (`302`) to GitHub authorize. |
| `GET /github/callback?code&state` | Requires the sign-in cookie to match `state` (else `400`, nothing consumed). `error=access_denied` (cancelled on GitHub) consumes the state and shows a "cancelled" page; any other authorize error consumes it and gives `502` "try again". Otherwise consumes the state (unknown, used or older than 10 minutes → `400`), exchanges the code (with the state's PKCE verifier) and calls `GET /user`; a code GitHub rejects → `400`, other GitHub failures → `502` "try again". It writes the link **only if this user has no link and no other user on the platform owns that GitHub `id`**. If another user owns it, it inserts a `linkConflicts` record and refuses. A user who is already linked keeps their link (`409` with "contact course staff", or `200` if it's the same account). Success shows the linked login and "you can close this tab". The sign-in cookie is cleared. |
| `GET /api/link-status?t=<token>` | Returns `{ linked: boolean, github?: { login } }` (the login only) for the iframe's "Check status" button, never cached. An expired or invalid token, or one for a user that no longer exists, gets `401` with `{ "error": "link-expired" }`, and the button then shows "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." |
| `POST /roster.csv` (form-encoded body `t=<roster token>`) | Checks the roster token. A missing, expired or invalid token (a link token included), or one whose user, course or enrollment no longer exists, gets the `401` page "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." A user who is not course staff gets a `403` page "Only course staff (instructors and TAs) can download the roster." Otherwise returns the CSV (`200`) for **the token's course only** (see Roster export). There's no `GET /roster.csv`: a `GET` gets the app's `404`. |
| `GET /healthz` | `200` `{ "status": "ok" }` when MongoDB answers a ping; otherwise `503` `{ "status": "unavailable" }`, with no error details |

Every HTML page, the roster CSV, and the `/github/start` redirect are sent with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`: pages can contain link and roster tokens, and their URLs can carry tokens, OAuth codes or `state`. Request logs record the method and path only, never the query string or a request body.

## Data Model (MongoDB)

Collection names are camelCase, and every document has `createdAt` and `updatedAt`. In the shapes below, `field?` means the field is always present but may be `null`. `github?` and `sections?` are the exceptions: `github` is **absent** until the user links an account, which keeps the `$exists` check and the partial unique index simple, and `sections` is absent until a launch carries a usable value.

- **`users`**: `{ _id, platformGuid, canvasLoginId, ltiUserId, canvasUserId, name?, givenName?, familyName?, email?, sourcedId?, github?: { id: number, login: string, linkedAt: Date } }`
  - **Key:** unique `(platformGuid, canvasLoginId)`. Launches look users up by this and upsert on it.
  - Also unique: `(platformGuid, ltiUserId)` and `(platformGuid, canvasUserId)`. These catch identity mismatches (see below).
  - unique partial `(platformGuid, github.id)` (no shared GitHub accounts)
  - `canvasLoginId` and `ltiUserId` are strings and `canvasUserId` is a string of digits, stored exactly as Canvas sends them.
- **`courses`**: `{ _id, platformGuid, contextId, canvasCourseId?, title?, label? }`
  - unique `(platformGuid, contextId)`
- **`enrollments`**: `{ _id, userId, courseId, roles: string[], extRoles: string[], sections?: { canvasSectionId: string, name: string }[], lastLaunchAt }`
  - unique `(userId, courseId)`; index `(courseId)`, named `courseId`, for the roster export and counts.
  - `roles` holds the course roles from the LTI `roles` param; `extRoles` holds Canvas's `ext_roles` as sent. They are kept apart because `ext_roles` mixes course roles with institution and system roles (a real instructor launch carried `urn:lti:instrole:ims/lis/Student`), so only `roles` is shown on the launch page or used to tell students from staff. Both are refreshed on every launch.
  - `sections` holds the user's sections in the course, sorted by numeric section id (see Sections below). There is no separate timestamp: `lastLaunchAt` is an upper bound on when `sections` was recorded (equal to it whenever the launch carried the field).
- **`ltiNonces`**: `{ consumerKey, nonce, createdAt }`. Unique `(consumerKey, nonce)`, TTL of 10 minutes.
- **`oauthStates`**: `{ state, codeVerifier, userId, courseId, createdAt }`. Unique `state`, TTL of 10 minutes, single use (deleted on callback). `codeVerifier` is the PKCE secret for that sign-in (see GitHub in the design table); it never leaves the server except in the token exchange and is never logged.
- **`linkConflicts`**: `{ _id, platformGuid, github: { id, login }, attemptedByUserId, attemptedFromCourseId, existingUserId, attemptedAt, reviewedAt?, reviewedBy?, note? }`
  - index `(attemptedFromCourseId, attemptedAt)`; index `(existingUserId)`
  - Append-only. The `reviewed*` fields are reserved for the instructor review UI, which is deferred.
  - An instructor of course C cares about conflicts where `attemptedFromCourseId = C`, or where the existing owner is enrolled in C (a join through `enrollments`). The README documents a `mongosh` query for both.

When `platformGuid` is missing from a launch we fall back to the consumer key.

**Required identity fields:** `custom_canvas_user_login_id`, `user_id` and `custom_canvas_user_id` must all be present and non-empty, or the launch is rejected (`400`, nothing written) with the message "Octoroster could not read your Canvas login. Ask your instructor to check that the tool is installed with privacy level Public." A value counts as missing if it is empty after trimming, repeated, or an unsubstituted Canvas variable (a literal `$Canvas.…`, which Canvas sends when the privacy level withholds the real value). `custom_canvas_user_id` must also be all digits. Values are trimmed but otherwise stored as sent (NetIDs are not lowercased).

**Required course context:** a launch without `context_id` (not opened from a course) is rejected (`400`, nothing written) with the message "Open Octoroster from a Canvas course." A non-numeric `custom_canvas_course_id` is stored as `null`.

**Sections:** Canvas sends `custom_canvas_course_sections` (`$Canvas.course.sections`): a JSON array of `{"id": …, "name": …}` objects, the course sections the launching user is actively enrolled in. `parseLaunch` reads it all or nothing:
- **Valid:** a JSON array of at most 50 objects, each with an `id` that is a non-negative integer (or a string of digits) and a `name` that is a non-empty string after trimming. Ids become digit strings (like `canvasCourseId`), names are trimmed, duplicate ids keep their first name, and the list is sorted by numeric section id. An empty array is valid: Canvas says the user has no active section.
- **Not sent:** the field is missing, empty, or still the literal `$Canvas.course.sections` (an install whose configuration predates V2).
- **Malformed:** anything else (bad JSON, not an array, more than 50 entries, a repeated field, or any entry that doesn't fit). It's logged (`warn` "launch: sections ignored" with `reason: "malformed"`, never the value) and otherwise treated like "not sent".

Neither of the last two fails the launch. Only a valid value replaces the enrollment's `sections`, including with an empty list, so a launch through an install that hasn't been updated never wipes good data. Names are stored as Canvas sent them (only trimmed); only the export changes their form.

**Identity mismatch:** a launch can match an existing user on login id but carry a different `user_id` or `canvasUserId`, or match on `user_id` or `canvasUserId` but carry a different login id (for example after a NetID rename). The unique indexes reject it. The launch fails (`409`, nothing written) with a "contact course staff" message, and the mismatch is logged with the three ids for the operator to resolve by hand. Identities are never merged or re-keyed automatically.

Profile fields (`name`, `givenName`, `familyName`, `email`, `sourcedId`, and the course `title` and `label`) are stored as **`null` when the launch doesn't include them**. A missing profile field is never an error, and the launch page shows a placeholder in its place. A launch updates a profile field (and the course's `canvasCourseId`) **only when it carries a value**: a newer non-null value replaces the stored one, and a later launch without the field (`null`) never erases a last known value. A field is `null` only if no launch has ever supplied it. The `github` field is written only through a conditional update, `{ github: { $exists: false } }`. If the unique `(platformGuid, github.id)` index rejects that update with a duplicate-key error, the attempt counts as a conflict. That covers both the case where the account was already taken and two users racing to link the same account. A user linking a GitHub account that's already linked **to themselves** isn't a conflict; it's handled as "already linked".

## Roster export

Course staff download, from the launch page inside Canvas, a CSV of the course's students and their linked GitHub accounts, which they upload to Classroom50. The behavior below came from the V2 delta spec, [SPEC-roster-export.md](SPEC-roster-export.md), which also keeps the reasoning behind it.

### Classroom50's roster format (what we target)

From the Classroom50 wiki's [Web Teacher Guide](https://github.com/foundation50/classroom50/wiki/Web-Teacher-Guide) ("Uploading a roster file", "Roster CSV fields") and [CLI Teacher Guide](https://github.com/foundation50/classroom50/wiki/CLI-Teacher-Guide) ("Bulk import from a CSV"), read 2026-12-04:

- A header row, then one student per row. Headers are matched by name, in any order and any letter case. Unrecognized columns are ignored.
- Each row needs at least one identity column: `github_id` (the numeric account id; preferred, because it survives username changes), `username`, or `email`. Optional: `first_name`, `last_name` (or a single `name`), `section`, `role`.
- Files should be UTF-8.
- Uploading again is safe: students already in the classroom are left alone. A row identified by account is invited and added to the roster. A row with only an email is invited by email.
- The web upload applies `role` (`student`, `ta`, `hta`, `teacher`). The CLI's `gh teacher roster import` ignores it, resolves students by `username`, and fails a line whose `github_id` names a different account than its `username`.
- A `section` cell is taken whole: `section-01;section-lab-b` becomes one section with that name (seen at V2's Checkpoint V2-C).

### Who can export

- **Course staff:** an enrollment whose course roles (`enrollments.roles`, short names as on the launch page; never `extRoles`) include `Instructor` or `TeachingAssistant`.
- The check runs **at download time against the stored enrollment** for the token's user and course, not against anything in the token or the page. A user whose last launch made them staff stays staff until a later launch says otherwise.

### The roster token

The download is authorized by a **roster token**, separate from the launch page's link token (the one `/github/start` and `/api/link-status` take).

- **Issued only on staff pages:** a launch whose course roles make the user course staff gets a roster token for that user and course. A student's page has none.
- **Same format and lifetime as the link token:** the user id, course id and expiry, signed with HMAC-SHA256, valid for 30 minutes (`TOKEN_TTL_MS`). Reopening Octoroster gives a fresh one.
- **Its own key:** it's signed with a key derived from `TOKEN_SECRET`, `HMAC-SHA256(TOKEN_SECRET, "octoroster roster-token v1")`, so neither kind of token verifies as the other. A link token, including one copied from a "Proceed to GitHub" link, can't download the roster, and a roster token can't start a GitHub sign-in or check link status.
- **Never in a URL:** the page sends it in the body of a form `POST`, so it doesn't show up in the address bar, browser history, the browser's downloads list or a copied link. `/roster.csv` reads it only from a form-encoded body (field `t`); a token in the query string, or in a body of any other type, is ignored.
- **Still a bearer credential:** anyone who gets a staff page's HTML within those 30 minutes can download the roster (see Known limits). It grants nothing on its own: the staff check above still runs on every download.

### Who is in the file

- **Students only:** enrollments in this course whose course roles include `Learner` and none of `Instructor`, `TeachingAssistant` or `ContentDeveloper`. Canvas observers (`Learner/NonCreditLearner`) are not `Learner` and are left out. Staff are set up in Classroom50 separately (`gh teacher staff add`), so the file never grants staff access, and it has no `role` column.
- **Linked only:** students without a `github` link are left out, so an upload never sends email-only invitations. Re-exporting after more students link is safe, because Classroom50 leaves existing students alone.
- **Only students who have opened Octoroster** in this course. LTI 1.1 gives us no full course roster and no drops: a student who dropped the course keeps their enrollment record and stays in the file. The launch page says so (below).

### The file

- Columns, in this order: `netid,github_id,username,first_name,last_name,email,section`.

  | Column | Source | Notes |
  | --- | --- | --- |
  | `netid` | `users.canvasLoginId` | First, for matching rows to Canvas. Classroom50 ignores it. |
  | `github_id` | `users.github.id` | Classroom50's preferred identity. |
  | `username` | `users.github.login` | The login at link time; see Known limits. |
  | `first_name` | `users.givenName`, or split from `users.name` | Title-cased; see Names. |
  | `last_name` | `users.familyName`, or split from `users.name` | Title-cased; see Names. |
  | `email` | `users.email` | Blank if `null`. Classroom50 stores it as the contact email. |
  | `section` | `enrollments.sections` for this course | Each section's export form, in section-id order, joined with `;` (no space). Blank when none is recorded. See Sections in the file. |

- **Names.** These rules shape only the exported cells; the stored `users` fields never change.
  - **Source:** when `givenName` and `familyName` are **both** non-null, each column takes its own field as stored. When **either** is `null`, `users.name` is split and gives both columns. If `users.name` is `null` too, there's nothing to split, so each column takes its own field as stored (a `null` one is blank); when all three are `null`, both columns are blank.
  - **Split of `users.name`:** trim it and collapse runs of whitespace to one space. If it contains a comma, it's read as "Last, First": `last_name` is the text before the first comma, `first_name` the text after it (each trimmed). Otherwise the **last word** is `last_name` and everything before it is `first_name` ("Mary Ann Smith" → "Mary Ann" / "Smith"). A single word goes to `first_name`, and `last_name` is blank. Multi-word family names without a comma split wrongly ("Juan de la Cruz" → "Juan de la" / "Cruz"); that's accepted, because Canvas sends the given and family names separately for almost everyone and the split is only a fallback.
  - **Title case,** applied to `first_name` and `last_name` after the split, word by word. A word is a run of letters between spaces, hyphens or apostrophes (`'` or `’`), so "o'brien" → "O'Brien" and "smith-jones" → "Smith-Jones". A word that is **all lowercase or all uppercase** becomes its first letter uppercased and the rest lowercased ("MARY" → "Mary", "smith" → "Smith"). A **mixed-case** word is left as it is, so names that are already cased deliberately survive ("McDonald", "DeShawn", "MacKenzie"). Particles are not special-cased: "van der berg" → "Van Der Berg". Case mapping is locale-independent (`toUpperCase`/`toLowerCase`), so accented letters work ("ÉLODIE" → "Élodie").
- One row per student, sorted by `netid` (plain code-unit order, so the output is deterministic). The header row is always present, so a course with no linked students gets a header-only file.
- UTF-8 without a byte-order mark, CRLF line endings, RFC 4180 quoting: a field containing a comma, double quote, CR or LF is wrapped in double quotes, with inner quotes doubled.
- **Formula neutralization:** names and emails come from Canvas profiles, so a field that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'`, so a spreadsheet opened on the file never runs it as a formula (OWASP "CSV injection"). NetIDs, GitHub ids, logins and exported sections (which start with `section`) can't start with these characters, so in practice this only touches names and emails.
- Response headers: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="octoroster-<canvasCourseId>-<YYYY-MM-DD>.csv"` (the date in UTC; `octoroster-roster-<YYYY-MM-DD>.csv` when `canvasCourseId` is `null`), `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.

### Sections in the file

The database and the launch page keep each section name as Canvas sent it; only the export changes its form.

- **Export form of a section name:**
  1. Unicode NFKD normalization, then combining marks are removed (so `é` becomes `e`).
  2. Lowercase.
  3. Split on every run of characters other than `a`–`z` and `0`–`9`, and drop empty pieces.
  4. Join the pieces with `-`. Add the prefix `section-` unless the first piece is already `section` or `sections`, so the prefix never repeats.

  | Canvas section name | Exported |
  | --- | --- |
  | `1` | `section-1` |
  | `Section 1` | `section-1` |
  | `SECTION_02` | `section-02` |
  | `Sections 1-2` | `sections-1-2` |
  | `IT 22:544:650:01` | `section-it-22-544-650-01` |
  | `Lab B (Fri.)` | `section-lab-b-fri` |
  | `Sección 2` | `section-seccion-2` |

  A name with no letters or digits left after step 3 is skipped.
- **The cell:** the export form of each section, in section-id order, with duplicates (after conversion) dropped, joined with `;` and no space (`section-01;section-lab-b`). Classroom50 reads such a cell as a single section; staff can edit it before uploading. The cell is blank when no section is recorded, or none has letters or digits.

### Launch page

- **Every user:** the user's details include a "Section" row (or "Sections" when there are several) after "Course", showing the stored names in section-id order joined with `"; "`. The row is left out when no section is recorded (none stored, or an empty list).
- **Course staff only:** a **Course roster** section after the user's own details, below a horizontal rule (`<hr>`) that sets the staff-only part of the page apart from what every user sees:
  - "_N_ students have linked a GitHub account. _M_ students opened Octoroster but haven't linked one." (counts for this course, with the same student rule as the file; singular forms for 1).
  - "Students who haven't opened Octoroster aren't listed. The file includes only students with a linked account."
  - A centered "Download roster (CSV)" button that submits a small form: `<form class="actions" method="post" action="/roster.csv" target="_blank" rel="noopener">` with a hidden `t` input holding the roster token and a `<button type="submit" class="button">`. It opens in a new tab, because downloads from inside the Canvas iframe can be blocked by its sandbox; the browser saves the file and may close the tab. An error page (`401` or `403`) shows in that tab.
  - The roster token stops working after 30 minutes, like the page's link token; reopening Octoroster gives a fresh one.
- Staff who have no GitHub link still see "Proceed to GitHub" for themselves.

### Logging

- `info` "roster: exported" with `userId`, `courseId` and the row count. Never the token, and never names, emails, sections or file contents.
- `info` "roster: refused" with `userId` and `courseId` for a `403`.
- `warn` "launch: sections ignored" with `reason: "malformed"` (see Sections in the Data Model). A missing or unsubstituted field logs nothing, since that's normal for an install that hasn't been updated.

### Known limits

- **Renamed GitHub accounts:** `username` is the login stored at link time. Classroom50's web upload follows `github_id` and asks to confirm a mismatch. The CLI import fails that line. The README recommends the web upload.
- **Drops and never-launched students:** see "Who is in the file".
- **Canvas Test Student:** "Student view" launches as `Learner`, so it's exported if someone links GitHub with it.
- **Sections come only from launches:** a student's `section` is blank until they open Octoroster with a configuration that includes sections, and a change shows up at their next launch. Filling them in otherwise would need the Canvas API.
- **Several sections:** written as one cell, joined with `;`, which Classroom50 reads as a single section.
- **Two names, one export form:** different Canvas names can convert to the same value (`Lab A` and `lab-a`), and then share a section in Classroom50.
- **The roster token is a bearer credential:** for 30 minutes, whoever holds it can download the roster, from any browser. Keeping it out of URLs removes the easy ways to pass it on (copied links, history, the downloads list, a shared screen), and a later launch without a staff role revokes it. Tying it to one browser would need a first-party cookie or a sign-in, which the Canvas iframe can't reliably provide.

## Project Structure

```text
src/
  server.ts            → entry point: load config, connect Mongo, ensure indexes, listen
  app.ts               → buildApp(deps): Fastify instance (no listen), used by tests
  config.ts            → env parsing and validation
  lti/
    oauth1.ts          → signature base string + HMAC-SHA1 verification (pure)
    params.ts          → launch params → validated user/course/enrollment fields, including parseSections() (pure)
    roles.ts           → shortRoleNames(), isCourseStaff(), isStudent() (pure)
    launch.ts          → POST /lti/launch route
    configXml.ts       → GET /lti/config.xml
  github/
    oauth.ts           → authorize URL, code exchange, fetch /user (injectable fetch)
    routes.ts          → /github/start, /github/callback, /api/link-status
  db/
    client.ts          → MongoClient setup, ensureIndexes()
    users.ts, courses.ts, enrollments.ts, nonces.ts, oauthStates.ts, linkConflicts.ts
    launches.ts        → recordLaunch(): user, course and enrollment upserts for one launch (sections only when sent)
    util.ts            → shared index type and duplicate-key helpers
  lib/
    token.ts           → sign/verify short-lived HMAC tokens
    linkToken.ts       → tokenHolder(): the user and course a verified token names; queryParam()
    csv.ts             → RFC 4180 encoder with formula neutralization (pure)
    html.ts            → auto-escaping `html` tagged template, plus css() for the theme stylesheet
  roster/
    names.ts           → exportNames(user) → { first, last }: source selection, split of users.name, title case (pure)
    export.ts          → rosterCsv(), rosterFilename(), exportSection() (pure); loadRoster(), rosterCounts()
    token.ts           → rosterTokenKey(secret), signRosterToken() (pure)
    routes.ts          → POST /roster.csv
  views/
    layout.ts          → page() wrapper (inlines the theme) and sendPage() (no-store, no-referrer)
    launch.ts          → launch page, including the Section row, the staff-only Course roster section and the Check status script
    github.ts          → GitHub-tab result pages (linked, already linked, account in use, cancelled)
    error.ts           → error page
    theme.css          → Rutgers Canvas-matched custom properties + base styles (inlined into each page by the layout, so no static-file route or dependency is needed; `npm run build` copies it into `dist/`)
test/                  → mirrors src/, plus test/helpers (Mongo harness, LTI launch signer, fake GitHub and a GitHub-wired app) and test/fixtures; test/readme.test.ts runs the README's mongosh snippets
scripts/
  dev-launch.ts        → writes a signed, auto-submitting LTI launch form to a temp file and prints its path (localhost only); --section and --sections-raw for sections
  copy-assets.mjs      → copies non-TypeScript runtime files (theme.css) into a build folder after `tsc`
deploy/
  octoroster.service   → systemd unit (option A)
  ecosystem.config.cjs → PM2 app config (option B; .cjs because the package is ESM)
  nginx.conf.example   → reverse proxy to :4000
docs/
  DESIGN.md            → background design (existing)
  SPEC.md              → this file (V2)
  SPEC-roster-export.md → the V2 delta spec (implemented); future changes get their own SPEC-<change>.md
  plan-v1.md, todo-v1.md → V1 implementation plan and task list (complete)
  plan.md, todo.md     → V2 implementation plan and task list (spec-driven workflow)
  (all spec-driven-development docs live in docs/, not the repo root or tasks/)
```

## Code Style

- **2-space indentation everywhere** (TS, JSON, YAML, HTML/XML, CSS, Markdown); never 4 spaces or tabs. `.editorconfig` declares it, and `.prettierrc.json` sets `"tabWidth": 2` explicitly rather than relying on the default.
- Otherwise Prettier defaults (double quotes, trailing commas) and `typescript-eslint` recommended-type-checked.
- `camelCase` for values and functions, `PascalCase` for types, `kebab-case` nowhere in `src/`. Named exports only, no classes unless they hold state. Error subclasses that carry fields (for example `GithubOAuthError` with its `kind` and `status`) are fine.
- Pure logic (signature checks, tokens, param mapping, CSV encoding, names and sections in the export) stays separate from I/O so it can be unit tested. Routes take their dependencies (db, GitHub client, clock) through `buildApp(deps)`; the GitHub client in turn takes an injectable `fetch`.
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
- **Unit, roster export:** `csv.ts` (quoting, CRLF, neutralization, empty and `null` fields, non-ASCII); `roles.ts` (staff, student, observer, mixed roles, full URNs and short names); `names.ts` (source selection, comma/last-word/single-word splits, whitespace, title case for lower, upper and mixed-case words, hyphens, apostrophes, accented letters); `rosterCsv` (including the `section` column), `exportSection` (the examples above, a name already starting with `section`, punctuation runs, leading and trailing separators, accents, non-Latin text, a name with no letters or digits, duplicates after conversion) and `rosterFilename`; the roster token key (link and roster tokens don't verify as each other); `parseSections` (valid, empty, not sent, unsubstituted, malformed shapes, the 50-entry cap, string and number ids, duplicates, sorting).
- **Integration, roster export:** the `/roster.csv` route's `200`/`401`/`403` cases, cross-course isolation, demotion, response headers, an empty course, tokens in the wrong place or of the wrong kind; the launch page for staff and students, with counts, submitting the page's form; index creation on a database that already has V1 indexes; launches that store, replace and keep `sections`, and the Section row; `config.xml` with the sections field.
- **Manual:** install in a Rutgers Canvas sandbox course and link GitHub as a test student and as an instructor, in Chrome and Safari (V1). For V2: upload a generated file to a Classroom50 test classroom, download it as an instructor from inside the Canvas iframe, and, after updating the tool's configuration, see a test student's real section on their page and in the file. Visually compare each page with the surrounding Canvas UI.
- **Also tested:** the launch page's Check status script, run in `node:vm` against a small fake DOM; the built server (`dist/server.js`) as a child process, for startup failures, `/healthz` and graceful shutdown; and the README's `mongosh` snippets, run unchanged against a seeded database (skipped where `mongosh` isn't installed; telemetry off).
- **Coverage:** at least 90% lines on `src/lti/**`, `src/lib/**`, `src/github/**`, `src/roster/**`; at least 80% overall. `vitest.config.ts` enforces these, so `npm run test:coverage` fails below them.
- Write each test before or alongside the code it covers. A failing test is never deleted or skipped without approval.

## Boundaries

- **Always**
  - Check the OAuth signature, timestamp (±5 min) and nonce before reading or writing any data from a launch.
  - Build the signed URL from `PUBLIC_BASE_URL`, never from `Host` or `X-Forwarded-*`.
  - Escape all interpolated HTML (go through `html.ts`, never string concatenation). The one unescaped path is `css()`, for the theme stylesheet inside `<style>`, and it refuses any text containing `<`.
  - Throw away GitHub access tokens right after `GET /user`.
  - Decide roster access from the stored enrollment at request time, and export only the token's course.
  - Carry the roster token only in a form `POST` body, and issue it only on staff pages.
  - Run `npm run typecheck && npm run lint && npm test` before every commit.
  - Update this spec before implementing anything that departs from it.
- **Ask first**
  - Adding or upgrading any runtime dependency, and adding dev dependencies beyond those listed.
  - Changing the data model or indexes, or routes Canvas or GitHub know about (launch URL, callback URL).
  - Any write to GitHub, Classroom50, or Canvas APIs (uploading the roster file is the instructor's step).
  - Committing or pushing.
- **Never**
  - Run deploy commands or connect to the VM. The operator deploys; Claude only supplies files and instructions.
  - Commit secrets or `.env`.
  - Request GitHub OAuth scopes.
  - Add any code path that overwrites or clears an existing `github` link (link locking).
  - Log consumer secrets, OAuth signatures, link or roster tokens, OAuth `state` values or the sign-in cookie, PKCE verifiers, GitHub codes or access tokens, or `MONGODB_URI` (including in config-validation and connection-error messages).
  - Log a roster's contents, names, emails or section names, or a launch's raw sections value.
  - Include unlinked students, staff, or another course's users in an export.
  - Clear stored `sections` because a launch didn't send them.
  - Put a roster token in a URL, accept it from a query string, or accept a link token for the roster (or a roster token anywhere else).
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
14. All automated tests pass and the coverage targets above (including `src/roster/**`) are met. The manual Canvas check in Testing Strategy passes.
15. The README documents install for instructors (including updating an older install's Custom Fields so launches carry sections), operator setup (env, GitHub OAuth App, Nginx, both process-manager options (systemd or PM2), and MongoDB: turning on access control and creating the `octoroster` user), the `mongosh` command for unlocking a user's GitHub link, and the `mongosh` query that lists a course's link conflicts. It also documents the instructor download and Classroom50 upload, the `section` column, and the roster export's known limits.

### V2: roster export and sections

Criteria 16–31 are the delta spec's 1–10, 12 and 15–19, in that order. Its 13 (coverage) and 14 (README) are folded into 14 and 15 above, and its 11 (V1 unchanged) is the list above.

<!-- markdownlint-disable MD029 (numbering continues from V1's 1–15) -->
16. A staff launch (course role `Instructor` or `TeachingAssistant`) shows the Course roster section with correct linked and unlinked student counts and a "Download roster (CSV)" form that posts a roster token to `/roster.csv`. A student launch shows none of it and carries no roster token. No URL on either page contains a roster token.
17. `POST /roster.csv` with a staff user's roster token returns `200` with the headers listed in The file and a CSV whose header is `netid,github_id,username,first_name,last_name,email,section`, holding exactly the course's linked students, sorted by `netid`.
18. The file leaves out unlinked students, staff, observers, and users enrolled only in other courses. A user enrolled in several courses appears only in the files of courses where they're a student.
19. Names: `first_name`/`last_name` come from `givenName`/`familyName` when both are set, and from splitting `users.name` (comma form, last-word form, single word) when either is `null`, and from whichever of `givenName`/`familyName` exists when `users.name` is `null` too. Both are title-cased by the rule above, mixed-case words stay unchanged, and the stored `users` documents are unchanged by an export.
20. CSV encoding: commas, double quotes, CR/LF and non-ASCII text round-trip through a standard CSV parser; `null` profile fields are blank; fields starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`.
21. A student's roster token gets `403` and no CSV. These get `401` with the "This link has expired..." message:
    - a missing, expired, forged or malformed token;
    - a link token instead of a roster token;
    - a roster token sent in the query string instead of the form body;
    - a token for a user, course or enrollment that no longer exists.

    A staff user's token only ever exports the course in that token. A roster token is refused by `/github/start` and `/api/link-status`, and `GET /roster.csv` is a `404`.
22. Demoting a user (a later launch without a staff role) makes their next download `403`, even with a roster token issued while they were staff.
23. A generated file is accepted by Classroom50's web "Upload roster" ("Roster CSV") with every row matched to its GitHub account and nothing blocked (manual check, with a test classroom).
24. In the Rutgers Canvas sandbox, an instructor downloads the file from inside the iframe (manual check). Checked in Chrome only; Safari and a TA account were not checked for V2.
25. Logs from export, refusal and launches contain no token, name, email or section name.
26. `enrollments` has the `courseId` index (and still the unique `(userId, courseId)` one); `ensureIndexes()` stays idempotent on an existing V1 database. Enrollments without `sections` (from V1 or from installs that haven't been updated) still load, display and export.
27. `/lti/config.xml` includes the `canvas_course_sections` custom field set to `$Canvas.course.sections`, and still the three V1 fields.
28. A launch with a valid `custom_canvas_course_sections` stores the user's sections on the enrollment (trimmed, de-duplicated, sorted by numeric id), replacing what was stored, including with an empty list. A launch where it's missing, empty, unsubstituted or malformed succeeds and leaves the stored `sections` unchanged; only the malformed case logs a warning.
29. The launch page shows a "Section" row (or "Sections"), after "Course", with the user's stored section names joined with `"; "`, and no such row when none is recorded. This holds for every role.
30. The `section` column has the export form of the student's section (`1` → `section-1`, `Section 1` → `section-1` and `Sections 1-2` → `sections-1-2` with no repeated prefix, `IT 22:544:650:01` → `section-it-22-544-650-01`, accents removed), several sections' export forms joined with `;` (no space) in section-id order without duplicates, or is blank when the student has no recorded sections. The stored `sections` and the launch page keep the names as Canvas sent them.
31. In the Rutgers Canvas sandbox, after the tool's configuration is updated, a student launch records the student's real section, the page shows it, and the downloaded file's `section` column has it. The file uploads to Classroom50's web "Upload roster" (manual check).
<!-- markdownlint-enable MD029 -->

## Out of Scope (Deferred)

- **V3: direct Classroom50 integration:** Octoroster updates Classroom50 rosters itself, which in turn allows self-service relinking that propagates.
- **Link-conflict review UI** (marking conflicts reviewed, adding notes): its own delta spec, since it's a separate capability with its own data writes. Conflicts are recorded, and review happens through manual DB queries.
- Instructor or admin UI for viewing rosters inside Octoroster (students listed by name, linked or not), or for unlocking links.
- Notifying instructors (email or Canvas) when a conflict happens.
- Refreshing stored GitHub logins after renames (a read of `GET /user/:id`), so `username` stays current for the CLI import.
- Exporting staff with a `role` column.
- Filling in sections of students who haven't launched since the configuration update, through the Canvas API.
- Other export formats (XLSX, a UTF-8 BOM for Excel).
- **V4 or later (low priority): LTI 1.3 / LTI Advantage** (needs a Canvas admin Developer Key, which goes against self-install). It would also allow a complete roster, and detecting drops, through LTI Names and Roles.
- Grade passback, Names & Roles roster sync, and other LMSs (other LTI 1.1 platforms may work but are untested).
- Deployment automation and CI pipelines.
- Dynamic theming: reading the theme of whichever Canvas instance launched the tool (for example through Canvas's brand-config launch variables) instead of hard-coding Rutgers values.
- Automatic handling of NetID renames or other identity changes (re-keying or merging user records). Octoroster rejects the mismatch and the operator fixes it by hand.
- **Future consideration: data retention.** Octoroster keeps all records indefinitely. We know of no FERPA retention requirement, but a later version should look at retention and deletion policy (for example purging at the end of term, or deleting on request) and confirm it with Rutgers.

## Open Questions

None open.

**Resolved (2026-12-01):**
- One shared LTI consumer key/secret.
- Shared GitHub accounts are refused and recorded in `linkConflicts`. Instructors review conflicts in V1 with a `mongosh` query.
- Rutgers Canvas allows privacy level `public` (names and emails). Any profile field that's missing anyway is stored as `null`.
- Data retention: no known requirement. Logged as a future consideration under Out of Scope.

**Resolved for V2 (2026-12-04 and 2026-12-05):** instructors and TAs can export; unlinked students and staff are left out; a `netid` column comes first; names are split from `users.name` when the given or family name is missing, and title-cased; the download is a form `POST` with a separate roster token; Canvas sections are recorded at each launch and exported in a normalized form. The details and reasons are in [SPEC-roster-export.md](SPEC-roster-export.md) § Open Questions.
