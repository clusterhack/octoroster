# Octoroster V1 — Task List

Plan: [plan-v1.md](plan-v1.md) · Spec: [SPEC.md](SPEC.md)

Every task also has to meet the standing bar: `npm run typecheck && npm run lint && npm test` pass, 2-space indentation, no secrets in code or logs, and the spec's Boundaries respected. "SC n" refers to spec success criterion n.

---

## Phase 1: Foundation

### Task 1: Project scaffold

**Description:** Set up the npm/TypeScript project with exactly the dependencies the spec lists, plus the lint, format and test tooling and every npm script from the spec's Commands section.

**Acceptance criteria:**
- [x] `package.json` has the spec's runtime dependencies (`fastify`, `@fastify/formbody`, `mongodb`) and dev dependencies, the scripts `dev`, `build`, `start`, `test`, `test:watch`, `test:coverage`, `typecheck`, `lint` and `format`, `"type": "module"`, and `engines.node` `>=26`. `.nvmrc` contains `26`.
- [x] `tsconfig.json` is `strict`, targets ESM, and covers `src/`, `test/` and `scripts/`. `tsconfig.build.json` emits only `src/` to `dist/`. `.prettierrc.json` sets `"tabWidth": 2`. `eslint.config.js` uses `typescript-eslint` recommended-type-checked.
- [x] `.env.example` lists every env var from the spec with placeholders.

**Verification:**
- [x] `npm ci && npm run typecheck && npm run lint && npm test` succeeds (Vitest is allowed to pass with no tests).

**Done (2026-12-02).** Notes: `mongodb-memory-server` is installed in Task 3 instead (its install script downloads MongoDB, which belongs with the Task 3 binary decision). Added `@vitest/coverage-v8` (needed by `test:coverage`) and `.prettierignore` (Markdown and hand-maintained config). `esbuild` install script denied in `allowScripts`. `npm run build` fails until `src/` exists (Task 3).

**Dependencies:** None
**Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json`, `.prettierrc.json`, `eslint.config.js`, `vitest.config.ts`, `.nvmrc`, `.env.example` (all config; no `src/` yet)
**Scope:** S (many files, but each is a small config file)

### Task 2: Config loading and validation

**Description:** `src/config.ts` parses and validates `process.env` into a typed, frozen `Config`. Invalid input produces one error that names every missing or malformed variable.

**Acceptance criteria:**
- [x] Valid env produces a `Config` with `PORT` defaulting to 4000, `PUBLIC_BASE_URL` normalized with no trailing slash and required to be `https:` unless `NODE_ENV=development`, and `TOKEN_SECRET` decoded to at least 32 bytes.
- [x] Missing or malformed vars throw an error listing every problem (not only the first). Secret values never appear in the message. A test checks that a malformed `MONGODB_URI` containing a password produces an error that mentions the variable name but not the URI or password.

**Verification:**
- [x] `npx vitest run test/config.test.ts`

**Done (2026-12-02).** 31 tests, 100% coverage of `src/config.ts`. Beyond the criteria: `NODE_ENV` is limited to `production`/`development`/`test` (default `production`); `PUBLIC_BASE_URL` must be a bare origin (no path, query or fragment); the `CHANGE_ME` placeholder from `.env.example` is rejected; `MONGODB_URI` must use `mongodb://` or `mongodb+srv://` and name a database. No error message echoes any supplied value.

**Dependencies:** Task 1
**Files:** `src/config.ts`, `test/config.test.ts`
**Scope:** S

### Task 3: Mongo client, app/server skeleton, `/healthz`, test harness

**Description:** Set up a Mongo connection with `ensureIndexes()` (empty for now, filled in by later tasks), `buildApp(deps)` returning a Fastify instance, `server.ts` (load config, connect, ensure indexes, listen), and `GET /healthz`. Add the test helper that gives each test file a fresh database on `mongodb-memory-server`. Configure the logger so request URLs are logged **without query strings**.

**Acceptance criteria:**
- [x] `/healthz` returns 200 when `db.command({ ping: 1 })` succeeds and 503 when it doesn't.
- [x] A connection or authentication failure at startup exits non-zero with a message ("MongoDB authentication failed" or "MongoDB unreachable") that contains neither the URI nor the password. The driver's error is reduced to its code and name before logging.
- [x] Logged request URLs leave out the query string (a test asserts that `?t=secret` doesn't appear in captured log output).
- [x] `test/helpers/db.ts` starts in-memory Mongo, runs `ensureIndexes()`, and tears down cleanly. The MongoDB binary is pinned to the latest 8.0.x patch and the Ubuntu 22.04 build (`MONGOMS_VERSION`, `MONGOMS_DISTRO=ubuntu-22.04`) and runs on Manjaro, or a fallback from the plan's Risks is chosen and documented.

**Verification:**
- [x] `npx vitest run test/app.test.ts`
- [x] Manual: `npm run build && npm start` with a local Mongo; `curl localhost:4000/healthz` → 200

**Done (2026-12-02).** The Ubuntu 22.04 build of MongoDB 8.0.38 (`distmod: ubuntu2204`) runs on Manjaro, so no fallback was needed. One in-memory server per test run (`test/globalSetup.ts`), with a random database per test file (`test/helpers/db.ts`). Fastify logged full URLs in two places, its default request serializer and its default 404 handler ("Route GET:<url> not found"); both are replaced, and mutation-checked. The server listens on `127.0.0.1` only. The manual check ran the built `dist/server.js` against a temporary `mongod` (8.0.38) and got `/healthz` → 200, with no query string in the log. Extra test files: `test/db/client.test.ts` and `test/server.test.ts` (the latter spawns the real server to check startup failures and `/healthz`). Known gap: Fastify's "reply already sent" warnings include the raw URL; these only fire on a programming error (a handler sending twice).

**Dependencies:** Task 2
**Files:** `src/db/client.ts`, `src/app.ts`, `src/server.ts`, `test/helpers/db.ts`, `test/app.test.ts` (+ `vitest.config.ts` env; `npm install -D mongodb-memory-server`, plus an `allowScripts` decision for its postinstall)
**Scope:** M

### Task 4: `html` tagged template and signed tokens

**Description:** `lib/html.ts` provides an auto-escaping `html` tagged template (with nested `html` fragments marked safe, so they aren't escaped twice). `lib/token.ts` provides `sign(payload, ttl)` and `verify(token)` using HMAC-SHA256 with a timestamp, for `{ userId, courseId }`.

**Acceptance criteria:**
- [x] Interpolated strings have `& < > " '` escaped. Arrays of fragments join correctly. Only a value produced by `html` itself (no raw-string escape hatch) skips escaping.
- [x] Tokens are URL-safe. `verify` rejects a tampered payload, a tampered signature, a different secret, and a token past its TTL (30 min since 2026-12-03, originally 10; injectable clock). Signatures are compared in constant time.

**Verification:**
- [x] `npx vitest run test/lib`

**Done (2026-12-02).** 29 tests (10 html, 19 token). `html` tracks trusted fragments in a module-private `WeakSet` (no escape hatch, look-alikes are escaped); `null`/`undefined`/`false` render as nothing. Tokens are `base64url(JSON).base64url(HMAC-SHA256)`; `verifyToken` returns `null` on any failure, rejects tokens over 1 KB, and compares the **encoded** signature against its canonical form in constant time, because base64url decoding ignores the last character's padding bits (otherwise one token would have several valid spellings; test-first). Also set Prettier `embeddedLanguageFormatting: off`, because Prettier was reformatting markup inside `html` templates and changing their output.

**Dependencies:** Task 1
**Files:** `src/lib/html.ts`, `src/lib/token.ts`, `test/lib/html.test.ts`, `test/lib/token.test.ts`
**Scope:** S

### Task 5: OAuth 1.0a signature verification

**Description:** `lti/oauth1.ts` builds the OAuth 1.0a signature base string (RFC 5849: RFC 3986 encoding, sorted parameters including repeated keys, normalized URL) and checks an HMAC-SHA1 signature in constant time. This is the highest-risk pure module, so it comes early.

**Acceptance criteria:**
- [x] The base string and signature match published OAuth 1.0a test vectors (RFC 5849 §3.4.1 example) and at least one LTI 1.1 launch fixture signed by an independent implementation (a small, documented Python `oauthlib` script, or vectors copied from it into the fixture).
- [x] Rejects: a missing `oauth_signature`, a wrong secret, a changed parameter, a changed URL, and a non-HMAC-SHA1 `oauth_signature_method`. Accepts parameters with unicode, spaces, `+`, `~` and `*`.

**Verification:**
- [x] `npx vitest run test/lti/oauth1.test.ts`

**Done (2026-12-02).** 28 tests. Published vectors: the RFC 5849 §3.4.1.1 base string and the OAuth Core 1.0 Appendix A.5 signature (`tR3+Ty81lMeYAr/Fid0kMTYa/WM=`), both confirmed with oauthlib first. Five oauthlib-signed launches (`test/fixtures/oauth1-vectors.json`, generated by `oauth1-vectors.py`, which documents how to regenerate it in a throwaway venv; excluded from Prettier): a Canvas launch, unicode and reserved characters, repeated keys, query + `:443` + mixed-case host, and a non-default port. Mutation-checked: dropping `!'()*` escaping, sorting by name only, or leaving the query in the base URI each fail tests. Mutation testing also showed oauthlib's `Client.sign()` silently collapses repeated body keys, so the generator calls oauthlib's signature functions directly and asserts no parameter is lost (the other four signatures were identical either way). `verifySignature` requires exactly one `oauth_signature` and `HMAC-SHA1`, and compares the canonical base64 text in constant time.

**Dependencies:** Task 1
**Files:** `src/lti/oauth1.ts`, `test/lti/oauth1.test.ts`, `test/fixtures/oauth1-vectors.json`
**Scope:** S

### Checkpoint 1: Foundation
- [x] `npm run typecheck && npm run lint && npm test` pass (100 tests, after Task 5)
- [x] `npm run build && npm start` → `/healthz` 200 against a local Mongo (verified in Task 3: built `dist/server.js` with `--env-file` against a temporary `mongod` 8.0.38; Tasks 4–5 don't touch startup)
- [x] Human review before Phase 2 (approved 2026-12-02)

---

## Phase 2: LTI launch slice

### Task 6: Launch param mapping

**Description:** `lti/params.ts` turns a verified launch's form fields into `{ user, course, enrollment }` fields, or a typed `MissingIdentity` error. It's pure and does no I/O.

**Acceptance criteria:**
- [x] `custom_canvas_user_login_id`, `user_id` and `custom_canvas_user_id` are required and non-empty after trimming. Any missing one gives `MissingIdentity` listing which ones (SC 5, first half).
- [x] Profile fields (`lis_person_name_full/given/family`, `lis_person_contact_email_primary`, `lis_person_sourcedid`, `context_title`, `context_label`) map to the spec's field names, with `null` when absent or empty. `platformGuid` = `tool_consumer_instance_guid` or the consumer key. `roles` = split and deduplicated `roles` plus `ext_roles`. `context_id` is required.

**Verification:**
- [x] `npx vitest run test/lti/params.test.ts`

**Done (2026-12-02).** 19 tests. `parseLaunch(params)` returns `{ ok: true, launch: { user, course, roles } }` or `{ ok: false, kind: "missing-identity", missing }` / `{ ok: false, kind: "missing-context" }` (identity is checked first). A value counts as absent if it is empty after trimming, repeated, or a literal `$Canvas.…` placeholder; Canvas user and course ids must be all digits. Spec updated with these rules and the `missing-context` 400 message.

**Dependencies:** Task 1
**Files:** `src/lti/params.ts`, `test/lti/params.test.ts`
**Scope:** S

### Task 7: Persistence for users, courses, enrollments and nonces

**Description:** DB modules and their indexes. Users are upserted by `(platformGuid, canvasLoginId)`. Duplicate-key errors on `ltiUserId` or `canvasUserId`, and an existing user whose stored ids differ, turn into a typed `IdentityMismatch`. Nonces are recorded with `insertOne`, and a duplicate means a replay.

**Acceptance criteria:**
- [x] `ensureIndexes()` creates every index the spec lists for `users`, `courses`, `enrollments` and `ltiNonces` (TTL 10 min). A test lists the indexes and checks their keys and options.
- [x] Upserting the same launch twice leaves exactly one user, course and enrollment, with updated `roles`, profile fields, `lastLaunchAt` and `updatedAt` (SC 4). A later non-null profile value replaces an earlier `null`.
- [x] Each id clash (same NetID with a different `user_id`, same NetID with a different Canvas id, same `user_id` with a different NetID) gives `IdentityMismatch` and writes nothing. `recordNonce` returns `false` on a replay.

**Verification:**
- [x] `npx vitest run test/db`

**Done (2026-12-02).** 17 new tests (21 in `test/db`). Each data module declares its indexes; `client.ts` registers them. Optional fields (user profile, course `canvasCourseId`/`title`/`label`) keep their last known value: `util.ts` `splitNullable()` puts non-null values in `$set` and nulls in `$setOnInsert` (per user review). Users are upserted with one atomic `findOneAndUpdate` filtered on the platform plus **all three ids**, so any clash with a different user is rejected by a unique index and becomes `IdentityMismatchError` (naming the clashing id) with nothing written. `recordLaunch()` (new `src/db/launches.ts`) writes user → course → enrollment, so a mismatch stops before the course or enrollment is written. Mutation testing showed an app-level retry for concurrent first launches never ran: since 4.2 the MongoDB server itself retries a duplicate-key upsert whose filter is an equality match on the index's fields, which holds for all three upserts. The retry was removed; the concurrency tests (8 parallel launches, 8 parallel identical nonces) stay as guards and passed 5/5 runs. Extra files: `src/db/util.ts` (duplicate-key helpers) and `src/db/launches.ts`.

**Dependencies:** Tasks 3, 6
**Files:** `src/db/users.ts`, `src/db/courses.ts`, `src/db/enrollments.ts`, `src/db/nonces.ts`, `test/db/launch-persistence.test.ts` (+ index registration in `src/db/client.ts`)
**Scope:** M

### Task 8: `POST /lti/launch` route and pages

**Description:** Wire the launch together: parse the form body, look up the consumer key, check the signature (URL from `PUBLIC_BASE_URL`), timestamp (±5 min) and nonce, map params, upsert, and render. Also add a shared page layout (a minimal unstyled `<style>` placeholder until Task 16) plus the launch and error views. The launch page shows the user, course, roles, and either the linked GitHub login or a "Proceed to GitHub" `<a target="_blank">` to `/github/start?t=<token>`.

**Acceptance criteria:**
- [x] A valid signed launch gives 200, the page shows name (or placeholder), course title, roles and the Proceed link with a valid token, and the records are written (SC 2, 4).
- [x] Bad signature, unknown key, stale or future timestamp, or replayed nonce gives 401 and **no writes**, which the test checks by counting documents (SC 3). A missing id gives 400 with the spec's message (SC 5). An identity mismatch gives 409, a "contact course staff" page, and a log entry with the three ids but no secrets (SC 5).
- [x] Every user- or course-supplied value is escaped (a test injects `<script>` into the name and title).

**Verification:**
- [x] `npx vitest run test/lti/launch.test.ts`

**Done (2026-12-03).** 26 launch tests (163 total). `buildApp` now takes `config` and an injectable `now`, and registers `@fastify/formbody`. The verified URL is `PUBLIC_BASE_URL` + the request-line path and query; a test sends forged `Host`/`X-Forwarded-*` headers. Checks run key → signature → timestamp (digits only, ±300 s) → nonce, so a forged launch never writes a nonce. Every 401 shows one generic page; the log records the reason (bad signatures add the base URL and parameter *names*). The test signer can produce a correctly signed launch with a malformed timestamp or no nonce, so those checks are reached rather than failing at the signature. Mutation-checked: URL from `Host`, nonce before signature, loose timestamp parsing. Extra file: `test/helpers/config.ts` (a valid test `Config`). Role names are shortened on the page (`urn:…/TeachingAssistant` → `TeachingAssistant`). Per user review: link-token TTL raised to 30 min, and a "Before you continue" note above the button covers the link lifetime (minutes computed from `TOKEN_TTL_MS`) and checking the GitHub account before authorizing.

**Dependencies:** Tasks 4, 5, 7
**Files:** `src/lti/launch.ts`, `src/views/layout.ts`, `src/views/launch.ts`, `src/views/error.ts`, `test/lti/launch.test.ts` (+ `test/helpers/lti.ts`: test-side launch signer)
**Scope:** M

### Task 9: Local dev launch script

**Description:** `scripts/dev-launch.ts` uses the `.env` credentials to write a signed, auto-submitting HTML launch form to a temporary file and print its path. Options set the NetID, name, role and course, so the UI can be clicked through locally without Canvas.

**Acceptance criteria:**
- [x] `npm run dev:launch -- --login alice --role Learner` produces a form that launches into `npm run dev` with a 200 page.
- [x] Reuses the test-side signer (one signing implementation for tests and the script). Refuses to run unless `PUBLIC_BASE_URL` points at localhost.

**Verification:**
- [x] Manual: open the generated file in a browser and check that the launch page renders. Repeating with a different `--login` creates a second user.

**Done (2026-12-03).** User confirmed the browser check in Chrome; the dev database then held `alice` and `bob` with 2 enrollments. (On this Manjaro machine the MongoDB service is `mongodb`, from `mongodb-bin`, not `mongod`.) Options: `--login` (required), `--name`, `--role` (repeatable), `--course`, `--course-title`. The LTI `user_id` and Canvas user id are derived from the login (and the Canvas course id from the course), so relaunching as the same login reuses the user instead of tripping the identity-mismatch 409. Config comes from `loadConfig()` (same validation as the server), then a non-local `PUBLIC_BASE_URL` is refused. The form goes to a `mkdtemp` directory, mode 0600; it must be opened within 5 minutes and works once. 13 tests (177 total), including a round trip through the app. Also checked end to end with the real CLI and server (in-memory MongoDB, throwaway env file): 200 for each form, 401 when a form is reused, `alice` twice + `bob` gave 2 users, and a remote URL or missing `--login` exits 1. Extra file: `test/scripts/dev-launch.test.ts`.

**Dependencies:** Task 8
**Files:** `scripts/dev-launch.ts`, `package.json` (script), `test/helpers/lti.ts` (shared signer, moved if needed)
**Scope:** S

### Task 10: `GET /lti/config.xml`

**Description:** Serve the Canvas LTI 1.1 XML config: title, description, launch URL from `PUBLIC_BASE_URL`, `privacy_level=public`, and course navigation placement.

**Acceptance criteria:**
- [x] Returns `application/xml` that parses as XML and contains the launch URL, `public` privacy and a `course_navigation` extension (SC 1, automated part).
- [x] The output is snapshot-tested, and every interpolated value is XML-escaped.

**Verification:**
- [x] `npx vitest run test/lti/configXml.test.ts`

**Done (2026-12-03).** 6 tests (183 total). Title "Octoroster"; course navigation text "GitHub Link" (per user review) and `visibility=members`, and the config declares `custom_canvas_user_login_id`, `custom_canvas_user_id` and `custom_canvas_course_id` through `$Canvas.*` variables (Canvas normally sends them at privacy `public` anyway; `params.ts` treats an unsubstituted `$Canvas…` as missing). No XML parser dependency: the test has a small well-formedness checker, mutation-checked (unclosed element, raw `&`, mismatched close tag), and the output was validated once with `xmllint`. Escaping reuses the `html` template (XML 1.0 needs the same five escapes). The XML is built once at startup. Canvas acceptance of the install is the manual half of SC 1, at Checkpoint 2 or deployment.

**Dependencies:** Task 3
**Files:** `src/lti/configXml.ts`, `test/lti/configXml.test.ts`
**Scope:** XS

### Task 11: Deployment artifacts and instructor install README

**Description:** Two interchangeable ways to run the server on the VM, plus Nginx. The operator picks one.
- **(A) systemd:** `deploy/octoroster.service` runs `/usr/bin/node --env-file=.env dist/server.js` with `User=octoroster`, `Group=octoroster` and `WorkingDirectory=/home/octoroster/octoroster`, and restarts on failure. It uses NodeSource's global Node, so there's no nvm in the service environment.
- **(B) PM2:** `deploy/ecosystem.config.cjs` defines one app in fork mode, 1 instance: `script: "dist/server.js"`, `node_args: "--env-file=.env"`, `cwd: "/home/octoroster/octoroster"`, autorestart on, a `kill_timeout` long enough for graceful shutdown, and no `watch`. It runs as the `octoroster` account (`sudo -u octoroster pm2 start deploy/ecosystem.config.cjs`). Boot persistence comes from `sudo pm2 startup systemd -u octoroster --hp /home/octoroster` and `sudo -u octoroster pm2 save`. PM2 isn't added to `package.json`.
- The server shuts down gracefully on `SIGINT`/`SIGTERM` (`app.close()`, then the Mongo client closes), so both managers stop it cleanly.

Also: an example Nginx site (TLS termination, proxy to `127.0.0.1:4000`, **no** header rewriting that would affect signatures), and README sections for operator setup and instructor install (config URL, shared key and secret, "By URL").

**Acceptance criteria:**
- [x] `deploy/octoroster.service`, `deploy/ecosystem.config.cjs` and `deploy/nginx.conf.example` exist, with comments for every value the operator has to edit. The README says to use **one** of systemd or PM2, never both.
- [x] `SIGTERM` makes the process exit 0 after closing Fastify and Mongo (integration test that spawns `dist/server.js` against in-memory Mongo).
- [x] The README covers dev setup (`nvm install && nvm use`, `npm ci`); **VM account setup** (the `groupadd --gid <id>` + `useradd --uid <id> --gid octoroster ...` commands from the spec, with the `id octoroster` check, plus an optional read-only GitHub deploy key for `octoroster` if the repo is private); first deploy (`sudo -u octoroster git clone ... /home/octoroster/octoroster`, `npm ci && npm run build`); later deploys (`git pull && npm ci && npm run build` as `octoroster`, then restart); `.env` setup (`chown octoroster:octoroster`, `chmod 600`), enabling the service, the Nginx site, and step-by-step Canvas install for instructors (part of SC 15).
- [x] The README has a **MongoDB setup** section for `mongodb-org` on Ubuntu 22.04, with copy-pasteable `mongosh` and shell steps in this order:
  1. While access control is still off, create an **admin user** (`userAdminAnyDatabase` + `readWriteAnyDatabase` on `admin`) so you aren't locked out.
  2. Create the **`octoroster` user** in the `octoroster` database with only `readWrite` there, and a generated password (for example `openssl rand -base64 32`), noting that it must be URL-encoded in `MONGODB_URI`.
  3. **Turn on access control:** set `security.authorization: enabled` in `/etc/mongod.conf` and confirm `net.bindIp: 127.0.0.1`, then `sudo systemctl restart mongod`.
  4. **Verify:** an unauthenticated `mongosh` can't list databases. `mongosh "<MONGODB_URI>"` can read and write `octoroster` but gets *unauthorized* on another database. Start the app and check `/healthz`.

**Verification:**
- [x] `systemd-analyze verify deploy/octoroster.service` (where available) and `nginx -t` with the example in a scratch config (where available); otherwise a careful review.
- [x] `node -e "console.log(require('./deploy/ecosystem.config.cjs'))"` loads it and shows the expected fields. PM2 itself isn't on the dev machines, so the user runs it on the VM at Checkpoint 2.
- [x] Human review of the README.

**Done (2026-12-03).** README reviewed by the user (with minor phrasing edits).
- **Shutdown:** `src/server.ts` handles `SIGTERM` and `SIGINT`: Fastify closes (in-flight requests finish), then the Mongo client, and the process exits by itself. A repeated signal is ignored; a 10 s safety timer (`SHUTDOWN_TIMEOUT_MS`) exits 1 if shutdown hangs, and the stop timeouts are 15 s (`TimeoutStopSec`, PM2 `kill_timeout`). Two tests build `dist/` into `node_modules/.cache/octoroster-test-dist` (the developer's `dist/` is untouched) and send each signal: exit 0, log order "shutting down" → "HTTP server closed" → "MongoDB connection closed". Mutation-checked: never closing Mongo (hangs, then exit 1) and exiting right after Fastify both fail. 185 tests.
- **systemd unit:** also has `Restart=on-failure` with `RestartSec=5`, `After`/`Wants=mongod.service`, and read-only hardening (`ProtectSystem=strict`, `ProtectHome=read-only`, etc.; the app writes nothing). `systemd-analyze verify` passes.
- **PM2:** also sets `interpreter: "/usr/bin/node"` and `restart_delay: 5000`. Loads with the expected fields.
- **Nginx:** `nginx -t` not run (Nginx isn't installed on the dev machine, and running it in a container was not permitted), so this is a careful review only; the operator's `sudo nginx -t` on the VM is the real check. Uses `listen 443 ssl http2` (Nginx 1.18 on Ubuntu 22.04) and documents what the proxy must not do (rewrite the URI or body, forbid framing).
- **README:** the MongoDB steps were rehearsed on a scratch `mongod` (8.3.9, empty data folder, private port): every command and error message matches. The README suggests `openssl rand -hex 32` for the MongoDB password, so it needs no URL-encoding (and explains encoding for other passwords). It also covers the GitHub OAuth App registration (SC 15).

**Dependencies:** Task 10
**Files:** `deploy/octoroster.service`, `deploy/ecosystem.config.cjs`, `deploy/nginx.conf.example`, `README.md`, `src/server.ts` (signal handling) + `test/server.test.ts`
**Scope:** M (config files + one small signal-handling change)

### Checkpoint 2: Real Canvas launch (human-assisted)
- [x] All automated checks pass (188 tests, typecheck, lint; 2026-12-03)
- [x] User deploys to the VM with systemd **or** PM2. `https://octoroster.do.clusterhack.net/healthz` → 200; it survives a reboot (SC 12)
  - Confirmed by the user (2026-12-03): `/healthz` returns `{"status":"ok"}` after a VM reboot.
- [x] Rutgers sandbox: install by URL with the shared key; the tool appears in course navigation (SC 1)
  - Confirmed by the user (2026-12-03): installed By URL in the Rutgers sandbox and launched from the course navigation.
- [x] Launch as instructor and as test student: correct name, course, roles; Mongo records match (SC 2, 4)
  - Pages confirmed by the user (2026-12-03): the launch rendered with the correct name, course and role for the instructor and for Canvas's Test Student. The user's `mongosh` check on the VM showed 2 users, 1 course and 2 enrollments, matching the pages.
- [x] Note the real Canvas parameter names and values seen, and update `test/fixtures` with a sanitized real launch (no real names or emails)
  - **Done (2026-12-03):** `test/fixtures/canvas-launch-instructor.json` (34 parameters from a real instructor launch; names, email, NetID, ids, GUID, hosts and URLs replaced, signing parameters dropped) and `test/lti/canvasLaunch.test.ts` (parses as expected; re-signed, it is accepted, recorded and rendered).
  - Confirmed: the three required ids arrive once each (the `config.xml` custom fields cause no duplicates), `tool_consumer_instance_guid` is present, and Canvas adds `oauth_callback=about:blank` to the signed parameters.
  - **Changed (user decision):** `ext_roles` mixes course, institution and system roles (an instructor carried `urn:lti:instrole:ims/lis/Student`), so `enrollments` now stores `roles` (course roles, from `roles`) and `extRoles` (as sent) separately, and the page shows only `roles`. Existing enrollments get `extRoles` and corrected `roles` on their next launch.
- [x] Human review before Phase 3
  - Signed off by the user (2026-12-03).

---

## Phase 3: GitHub linking

### Task 12: GitHub OAuth client

**Description:** `github/oauth.ts` provides `authorizeUrl(state)` (no `scope` parameter, `redirect_uri` from `PUBLIC_BASE_URL`), `exchangeCode(code)` (POST to GitHub's token endpoint, `Accept: application/json`), and `fetchUser(token)` returning `{ id, login }`. `fetch` is injected.

**Acceptance criteria:**
- [x] The authorize URL has `client_id`, `redirect_uri` and `state`, and no `scope`.
- [x] Error responses from GitHub (`error=bad_verification_code`, non-200 status, malformed JSON) become typed errors. The access token is only returned to the caller, never logged or stored.

**Verification:**
- [x] `npx vitest run test/github/oauth.test.ts`

**Done (2026-12-03).** `createGithubClient({ clientId, clientSecret, publicBaseUrl, fetch? })` returns `authorizeUrl`, `exchangeCode` and `fetchUser`. The authorize URL also sends `prompt=select_account` (per user review; documented by GitHub as "Forces the account picker to appear"), so students always see which account they are about to link. 20 tests (208 total); `src/github` has 100% line coverage.
- GitHub reports token-exchange errors with HTTP 200 and an `error` field; `bad_verification_code` becomes kind `bad-code`, anything else `oauth-error`. GitHub's error code is passed on only if it looks like one (`[a-z_]`), otherwise as `unknown`. Other kinds: `http` (with status), `malformed`, `network`.
- Errors never carry codes, secrets, tokens or response text: no `cause`, and network errors keep only the error name. Node's JSON parse errors quote ~10 characters of the input, so the leak tests look for 8-character fragments and put the token where parsing fails; checked with `inspect()` (message, stack, fields, cause chain) and `JSON.stringify`.
- Each request has a 10 s timeout (`AbortSignal.timeout`). `/user` sends `User-Agent: Octoroster` (GitHub requires one) and `X-GitHub-Api-Version: 2022-11-28`, and only `id` (positive safe integer) and `login` (non-empty) are returned.
- Mutation-checked: a requested `scope`, ignoring HTTP-200 errors, keeping the parse error as `cause`, passing the error code through unchecked, and keeping a network error's message. The first leak test missed the last three until it checked fragments and an `error` field carrying the code.

**Dependencies:** Task 2
**Files:** `src/github/oauth.ts`, `test/github/oauth.test.ts`
**Scope:** S

### Task 13: `/github/start` and `/github/callback` (link and lock)

**Description:** `start` checks the token, refuses if the user is already linked, inserts `oauthStates { state, codeVerifier, userId, courseId }` (TTL 10 min, unique), and redirects to GitHub with the PKCE challenge. `callback` atomically finds and deletes the state, exchanges the code together with the state's `codeVerifier`, fetches the user, and runs the conditional `github` update (`$exists: false`). It renders a success, already-linked or error page.

**PKCE (added 2026-12-03, user decision):** GitHub's docs mark `code_challenge` "strongly recommended". `start` generates a random `codeVerifier` (32 random bytes, base64url: 43 characters), stores it in the `oauthStates` document, and the authorize URL gets `code_challenge` (base64url SHA-256 of the verifier, 43 characters) and `code_challenge_method=S256`. The callback sends `code_verifier` with the code. This extends the Task 12 client: `authorizeUrl(state, codeChallenge)` and `exchangeCode(code, codeVerifier)`.

**Acceptance criteria:**
- [x] Happy path: `github.{id, login, linkedAt}` is stored, and a "you can close this tab" success page is shown (SC 6, server side).
- [x] An already-linked user: `start` refuses, and a callback leaves the link unchanged; both show the "contact course staff" message (SC 8). Two concurrent callbacks for the same user produce exactly one link.
- [x] PKCE: the authorize URL has `code_challenge` = base64url(SHA-256(verifier)) and `code_challenge_method=S256` (checked against the RFC 7636 Appendix B example), the stored state has the matching verifier, the token exchange sends it as `code_verifier`, and the verifier is never logged or shown.
- [x] Expired or tampered tokens, and unknown or reused `state` values, are rejected (SC 9). An expired or invalid token at `/github/start` gets a 401 page with exactly "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." (tested with a token just past the 30-minute TTL).

**Verification:**
- [x] `npx vitest run test/github/routes.test.ts`

**Sign-in cookie (added 2026-12-03, user decision):** `/github/start` sets `octoroster_oauth=<state>` (`HttpOnly`, `SameSite=Lax`, `Path=/github`, `Max-Age=600`, `Secure` on https) in the top-level GitHub tab, and `/github/callback` refuses (400) a state that doesn't match it, without consuming the state or touching another sign-in's cookie. This closes OAuth login CSRF: without it, someone could send their own authorize link to a victim and get the victim's GitHub account linked to the sender. The Canvas iframe still uses no cookies; SC 11 is reworded to "no third-party cookies".

**Done (2026-12-03).** 249 tests; `src/github` 98% lines.
- `src/db/oauthStates.ts`: `createOAuthState` (32-byte random state + PKCE pair) and `consumeOAuthState` (atomic `findOneAndDelete`, also rejecting states past the TTL before MongoDB's TTL monitor removes them). Unique `state` and 10-minute TTL indexes, registered in `ensureIndexes`.
- `src/db/users.ts` `linkGithub`: the only writer of `github`, matching `{ _id, github: { $exists: false } }`; returns `linked`, `already-linked` (with the existing link) or `unknown-user`.
- `src/github/oauth.ts`: `createPkcePair`/`pkceChallenge`, checked against the RFC 7636 Appendix B example (I first recalled the example wrongly; the RFC text and an independent Python computation settled it).
- `src/github/routes.ts` and `src/views/github.ts`; status codes as in the SPEC routes table. GitHub's `error=access_denied` gives a "cancelled" page; other authorize errors and GitHub failures a 502 "try again"; a rejected code a 400.
- `sendPage` moved to `src/views/layout.ts` and now also sends `Referrer-Policy: no-referrer` (URLs here carry tokens and codes).
- `test/helpers/github.ts`: a fake GitHub (token exchange and `/user`) so the real client, including PKCE, runs end to end.
- Mutation-checked: no cookie check, a `github` update without `$exists: false`, an exchange without the verifier, consuming the state before the cookie check, and logging the code all fail tests.

**Dependencies:** Tasks 8, 12
**Files:** `src/github/routes.ts`, `src/github/oauth.ts` (PKCE parameters), `src/db/oauthStates.ts`, `src/db/users.ts` (add `linkGithub`), `src/views/callback.ts`, `test/github/routes.test.ts`
**Scope:** M

### Task 14: Link conflicts

**Description:** Add the unique partial `(platformGuid, github.id)` index and the `linkConflicts` collection and indexes. When `linkGithub` hits a duplicate key on `github.id` and the owner is a different user, insert a conflict record and show the refusal message, which doesn't name the owner.

**Acceptance criteria:**
- [x] User B claiming A's GitHub account leaves B unlinked and A unchanged, and creates exactly one `linkConflicts` doc with the spec's fields (SC 10).
- [x] Two users racing for the same account (`Promise.all`) give exactly one link and one conflict. The same user re-linking their own account isn't a conflict.
- [x] B's page says the account is in use and the attempt was recorded for course staff, and contains neither A's name nor A's NetID.

**Verification:**
- [x] `npx vitest run test/github`

**Done (2026-12-03).** 258 tests.
- `users` gets the unique partial `(platformGuid, github.id)` index (`platformGuid_githubId`, partial on `github.id` existing, so unlinked users never collide). `linkConflicts` gets `(attemptedFromCourseId, attemptedAt)` and `(existingUserId)`; both registered in `ensureIndexes`.
- `linkGithub` turns a duplicate key on `github.id` into `{ status: "conflict", platformGuid, existingUserId }`; the route inserts the conflict record (`recordLinkConflict`, the only writer, insert-only), logs ids only, and shows a `409` "already in use / recorded for course staff" page that names neither the owner nor their NetID.
- `test/helpers/githubApp.ts`: the app-with-fake-GitHub setup and sign-in helpers, now shared by the route and conflict tests.
- Mutation-checked: a non-unique or non-partial index, no conflict record, a page naming the owner, and a missed duplicate key all fail tests.
- Deploying: the new unique index is built at startup. It would fail only if two users on the VM already shared a GitHub id, and no links exist there yet.

**Dependencies:** Task 13
**Files:** `src/db/linkConflicts.ts`, `src/db/users.ts`, `src/db/client.ts`, `src/github/routes.ts`, `test/github/conflicts.test.ts`
**Scope:** M

### Task 15: `/api/link-status` and the "Check status" button

**Description:** A JSON endpoint authenticated by the token. The launch page gets a small inline script: after the user clicks Proceed, a "Check status" button appears, calls the endpoint, and updates the page.

**Acceptance criteria:**
- [x] `GET /api/link-status?t=` returns `{ linked: false }` or `{ linked: true, github: { login } }`, and 401 for an invalid or expired token (SC 7, server side). On a 401 the "Check status" button shows "This link has expired. Please reopen Octoroster from your Canvas course to get a new one."
- [x] The script sets text with `textContent` (no `innerHTML`). An integration test walks the whole launch → start → callback → status flow and checks that the iframe's responses (launch, status) set no cookies, and that `/github/start` and `/github/callback` set only the first-party `octoroster_oauth` cookie on `Path=/github` (SC 11, as reworded in Task 13).

**Verification:**
- [x] `npx vitest run test/github/status.test.ts`
- [x] Manual with `dev:launch` and a dev GitHub OAuth App: click Proceed, link, click Check status, and see the login. (Confirmed by the user, 2026-12-03: sign-in and linking succeeded for a dev user, and Check status showed the login.)

**Done (2026-12-03).** 277 tests.
- `/api/link-status` shares the token check with `/github/start` (`tokenHolder` in `src/github/routes.ts`): invalid, expired or unknown-user tokens give `401 { error: "link-expired" }`. It answers `no-store` and returns only the login, never the GitHub id or `linkedAt`.
- The unlinked launch page has a hidden "Check status" button (revealed by a click or middle-click on Proceed) and a `role="status"` line. The script (`LINK_STATUS_SCRIPT` in `src/views/launch.ts`) is a trusted literal with no interpolation; the token and the expired message reach it through escaped `data-` attributes. `LINK_EXPIRED` is now one shared constant.
- The script itself is tested by running it in `node:vm` against a small fake DOM: reveal, linked (login shown literally via `textContent`), not linked yet, 401, server error, network failure.
- Mutation-checked: ignoring token expiry, returning the whole `github` object, `innerHTML`, no 401 handling, a visible button before Proceed, and a cacheable status answer all fail tests.

**Dependencies:** Task 13
**Files:** `src/github/routes.ts`, `src/views/launch.ts`, `test/github/status.test.ts`
**Scope:** S

### Checkpoint 3: Full flow in Canvas (human-assisted)
- [x] All automated checks pass. User redeploys
- [x] Rutgers sandbox, in Chrome **and** Safari with third-party cookies blocked: Proceed opens a tab, linking works, Check status shows the login, and a relaunch shows the locked link (SC 6–9, 11)
- [x] A second test user claiming the same GitHub account is refused, and the conflict is visible through `mongosh` (SC 10)
- [x] Human review before Phase 4
  - Confirmed by the user (2026-12-03): redeployed; the full flow passed in the Rutgers sandbox; a second test user claiming the same GitHub account was refused, and the user's `mongosh` queries showed exactly one `linkConflicts` record (second user as `attemptedBy`, first as `owner`) and only the first user linked. Checkpoint signed off by the user.

---

## Phase 4: Polish and completion

### Task 16: Rutgers Canvas theme

**Description:** `views/theme.css` holds CSS custom properties with the Rutgers Canvas values (each one annotated with its source), plus base styles for typography, buttons, links, and the info and error boxes. The layout inlines it. No CDN fonts or styles.

**Acceptance criteria:**
- [x] Every page (launch, error, callback result) renders through the layout with the theme (a test asserts the `<style>` is present).
- [x] Colors and fonts are only defined as custom properties in `theme.css`; there are no hex literals anywhere else.

**Verification:**
- [x] `npx vitest run test/views`
- [x] Manual: compare with the Canvas UI around it in the Rutgers sandbox (SC 13; human judgement). The user reported on 2026-12-04 that the visual check looks good, after asking for the buttons to be centered.

**Done (2026-12-04).** 322 tests.
- Theme values were read (with the user's permission) from the user's signed-in Rutgers Canvas with Claude in Chrome: the `--ic-brand-*` variables and the computed styles of `body`, `h1`, `h2`, links, `.Button`, `.Button--primary`, `.alert-info` and `.alert-error`. Only style values were read; each one is noted in `theme.css` with its source.
- Rutgers Canvas uses `#0066cc` for its primary color, links and primary buttons; the scarlet (`#cc0033`) is only the global navigation background, which our pages don't have, so it isn't used.
- Canvas's own error text color is 3.74:1 on its error background (below WCAG AA), so error boxes use the body text color with the red as a left border. All other text pairs are at least 4.6:1.
- `css()` in `src/lib/html.ts` puts a stylesheet into a `<style>` element unescaped, and throws if the text contains a `<`. (It caught `theme.css`'s own header comment, which mentioned one.)
- `scripts/copy-assets.mjs` copies `theme.css` next to the compiled layout; `npm run build` and the server test run it. The server test now empties its build folder first, so a missing copy can't hide behind an earlier run.
- Pages: the Proceed link is a primary button, Check status a Canvas-style button, the "Before you continue" notice an info box, and error pages an error box. At the user's request, both buttons are centered (`.actions` paragraphs).
- Mutation-checked: a hex color in a view, a page without the theme, `css()` without its check, a CDN `@import`, an undefined custom property, and a build that copies nothing all fail tests.

**Dependencies:** Task 8. Theme values: **ask the user first**, then read them from `rutgers.instructure.com` with Claude in Chrome in their logged-in browser.
**Files:** `src/views/theme.css`, `src/views/layout.ts`, `test/views/layout.test.ts`, `package.json` (copy the CSS into `dist/` at build time, if it's read at runtime)
**Scope:** S

### Task 17: Operator README, coverage gates, final pass

**Description:** Document the `mongosh` commands for unlocking a user's GitHub link and for listing a course's link conflicts (attempts from the course, plus attempts on accounts owned by its members). Set Vitest coverage thresholds to the spec's targets. Do a full pass against SC 1–15.

**Acceptance criteria:**
- [x] The README has tested `mongosh` snippets for unlocking and for conflicts, each run against a seeded local DB (SC 15).
- [x] `vitest.config.ts` enforces ≥90% lines on `src/lti/**`, `src/lib/**` and `src/github/**`, and ≥80% overall, and `npm run test:coverage` passes (SC 14).

**Verification:**
- [x] `npm run typecheck && npm run lint && npm run test:coverage && npm run build`
- [x] Walk through SC 1–15 and tick each one with evidence (below)

**Done (2026-12-04).** 329 tests; lines 92.7% overall, 100% in `src/lti`, `src/lib` and `src/github`.
- README **Operator: database queries**: how to connect, then three snippets, each marked `<!-- mongosh: name -->`: a course's roster with links, a course's link conflicts (attempts from the course, plus attempts on accounts its members own, oldest first), and unlocking a student's link (refuses unless exactly one user has the NetID; leaves `linkConflicts` alone).
- `test/readme.test.ts` extracts those snippets and runs them, unchanged, in `mongosh` against a seeded database, checking their output and the database afterwards. It is skipped (visibly) where `mongosh` isn't installed. `mongosh` runs with a throwaway `HOME` whose config turns telemetry off, plus `DO_NOT_TRACK=1`, so tests send no usage data and leave the developer's settings alone (checked: that config reads back `enableTelemetry=false`; a fresh home defaults to `true`).
- `vitest.config.ts` thresholds: 80% lines overall, 90% for `src/lti/**`, `src/lib/**`, `src/github/**`. Checked to fail with a clear error when a target isn't met.
- New `test/app.test.ts` check for SC 12: closing the app lets an in-flight request finish, then refuses new connections (checked to fail if connections are dropped).

**SC 1–15 walkthrough (2026-12-04)**

| SC | Evidence |
| --- | --- |
| 1 | `test/lti/configXml.test.ts` (well-formed, course navigation, ids requested, snapshot). Checkpoint 2: installed By URL in the Rutgers sandbox and launched from course navigation. |
| 2 | `test/lti/launch.test.ts` "records the launch and renders the launch page", roles, placeholders, existing link; `test/lti/canvasLaunch.test.ts` (sanitized real launch). Checkpoint 2 launches by an instructor and the Test Student. |
| 3 | `launch.test.ts` "rejected launches (401, nothing written)": bad signature, unknown key, timestamp over 300 s off, replayed nonce; a bad signature's nonce isn't recorded. |
| 4 | `test/db/launch-persistence.test.ts`: one user, course and enrollment on first launch, the same records updated on repeat, concurrent first launches. Checkpoint 2 `mongosh` counts. |
| 5 | `test/lti/params.test.ts` "rejects a launch without %s" for each identity id; `launch.test.ts` 400 with nothing written; "identity mismatch (409)" refuses, writes nothing and logs the three ids. |
| 6 | `test/github/routes.test.ts` happy path (link stored with id, login and `linkedAt`; success page). Task 15 local check and Checkpoint 3. |
| 7 | `test/github/status.test.ts` (endpoint, and the page's script run against a fake DOM). Task 15 local check and Checkpoint 3. |
| 8 | `launch.test.ts` "shows an existing GitHub link instead of the Proceed link"; `routes.test.ts` start → 409 and late callbacks → 409/200 with the link unchanged, "contact course staff". Checkpoint 3 relaunch. |
| 9 | Token TTL ±1 ms at `/github/start` and `/api/link-status`; reused, unknown and 10-minute-old states; the exact expired message at start and from the Check status script. |
| 10 | `test/github/conflicts.test.ts` (one record with the spec's fields, race, page without A's identity). Checkpoint 3 `mongosh` check. |
| 11 | `status.test.ts` cookie check over launch → start → callback → status; `routes.test.ts` missing or mismatched cookie → 400, nothing linked. Checkpoint 3 in Chrome and Safari. |
| 12 | `test/server.test.ts` (port and `/healthz`; config, credential and connection failures exit 1 without the URI or password; SIGTERM/SIGINT close Fastify then MongoDB); `test/app.test.ts` in-flight request. Checkpoint 2: `/healthz` OK after a VM reboot. Only the process manager the user chose was run on the VM; the other option is reviewed config only. |
| 13 | `test/views/layout.test.ts` (theme on every page; colors and fonts only in `theme.css`). User's visual check, 2026-12-04. |
| 14 | `npm run test:coverage` passes with the thresholds above. Manual Canvas check: Checkpoint 3. |
| 15 | README: instructor install, operator steps 1–7 (env, GitHub OAuth App, MongoDB access control and user, systemd or PM2, Nginx), and the snippets above, run by `test/readme.test.ts`. |

**Dependencies:** Tasks 14, 15, 16
**Files:** `README.md`, `vitest.config.ts`
**Scope:** S

### Checkpoint: Complete
- [x] All 15 spec success criteria met
- [x] Coverage targets met
- [x] Spec updated with anything learned during implementation (for example the real Canvas parameter names)
- [x] Ready for review
  - Signed off by the user (2026-12-04). Evidence for each criterion is in the Task 17 walkthrough; the spec was brought in line with the code in the same pass. Known limits at sign-off: only the process manager the user chose was run on the VM (the other is reviewed config only), and the SC 13 visual check was reported without saying whether it was done locally or in the sandbox.
