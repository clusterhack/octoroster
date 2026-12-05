# Implementation Plan: Octoroster V1

Source spec: [SPEC.md](SPEC.md) (approved 2026-12-02)
Task details (acceptance criteria, verification, files): [todo-v1.md](todo-v1.md)

Status: approved (2026-12-02)

## Overview

Build the V1 LTI 1.1 tool described in the spec. Canvas launches are checked by signature and recorded as NetID-keyed users, courses and enrollments. Users link a GitHub account through OAuth in a new tab. Once linked it can't be changed, and claims on an account someone else already linked are recorded as link conflicts. Pages are server-rendered and styled to look like Rutgers Canvas. The work follows the dependency graph from the bottom up, in vertical slices. The riskiest integration is LTI signature checking behind Nginx inside a real Canvas, so it's tested in Canvas at Checkpoint 2, before any GitHub work starts.

## Architecture Decisions

All of these come from the spec. This section notes how they shape the build order.

- **Pure core, thin I/O shell.** OAuth 1.0a checking, tokens, HTML escaping and launch-param mapping are pure functions, built and unit-tested first (Phase 1 and Task 6). Routes come together in `buildApp(deps)` with the DB, `fetch` and clock injected, so every route can be integration-tested through `app.inject()` without a network.
- **The database enforces the invariants.** Unique indexes (NetID key, `ltiUserId`, `canvasUserId`, `github.id`, nonce, OAuth state) are the single source of truth for "no duplicates", "no shared GitHub accounts" and "no replay". Application code turns duplicate-key errors into 409, "already linked" or conflict outcomes instead of doing check-then-write, which would race.
- **No cookies.** User identity moves from the iframe to the GitHub tab, and to the status check, only through short-lived HMAC tokens (`lib/token.ts`) that carry `userId` and `courseId`.
- **The signed URL comes from config.** Signature checking rebuilds the launch URL from `PUBLIC_BASE_URL`. This is the main failure risk behind Nginx, hence the early Canvas checkpoint.
- **Request logs leave out query strings.** Fastify's default request log includes `req.url`, and ours would contain `?t=`, `?code=` and `?state=`. The logger serializer drops query strings from the start (Task 3), so secrets never reach the logs.
- **Test DB:** `mongodb-memory-server`. Each test file gets a fresh database, and indexes are created by the same `ensureIndexes()` that production uses.

## Dependency Graph

```text
T1 scaffold
 ├─ T2 config
 │   └─ T3 db client + app/server skeleton + /healthz + test harness
 │        └─ T7 persistence (users/courses/enrollments/nonces)
 ├─ T4 html + token ──────────────┐
 ├─ T5 oauth1 signature ──────────┤
 └─ T6 launch param mapping ──────┤
                                  └─ T8 POST /lti/launch + views ─┬─ T9 dev-launch script
                                                                  ├─ T10 /lti/config.xml
                                                                  └─ T11 deploy artifacts + install README
                                                                        └─ [Checkpoint 2: real Canvas]
 T12 github/oauth client ─┐
 T8 ──────────────────────┴─ T13 /github/start + /callback (link happy path, already-linked)
                                  ├─ T14 link conflicts
                                  └─ T15 /api/link-status + Check status button
                                        └─ [Checkpoint 3: real Canvas + GitHub]
 T16 Rutgers theme (needs T8 layout)
 T17 ops README + coverage gates + final pass
```

## Task List

### Phase 1: Foundation
- [x] Task 1: Project scaffold (npm, TypeScript, ESLint/Prettier, Vitest, env example)
- [x] Task 2: Config loading and validation
- [x] Task 3: Mongo client, `buildApp`/server skeleton, `/healthz`, test harness, log redaction
- [x] Task 4: `html` tagged template and signed tokens
- [x] Task 5: OAuth 1.0a signature verification

### Checkpoint 1: Foundation
- [x] `npm run typecheck && npm run lint && npm test` all pass
- [x] `npm run build && npm start` serves `/healthz` → 200 against a local Mongo
- [x] Human review

### Phase 2: LTI launch slice
- [x] Task 6: Launch param mapping (required ids, nullable profile, roles, platform)
- [x] Task 7: Persistence for users, courses, enrollments and nonces, with identity-mismatch detection
- [x] Task 8: `POST /lti/launch` route and launch/error pages
- [x] Task 9: Local dev launch script
- [x] Task 10: `GET /lti/config.xml`
- [x] Task 11: Deployment artifacts (Nginx, plus systemd **or** PM2) and install README

### Checkpoint 2: Real Canvas launch (human-assisted)
- [x] All automated checks pass
- [x] Deployed to the VM; Canvas accepts the config URL with the shared key and secret in a Rutgers sandbox course
- [x] Launch as instructor and as test student shows correct name, course and roles; records in Mongo match; `/healthz` returns 200 behind Nginx (spec success criteria 1–5, 12)
- [x] Human review (signed off 2026-12-03)

### Phase 3: GitHub linking
- [x] Task 12: GitHub OAuth client (authorize URL, code exchange, `/user`)
- [x] Task 13: `/github/start` and `/github/callback` (link, lock, already-linked)
- [x] Task 14: Link conflicts (refuse shared accounts, record incident)
- [x] Task 15: `/api/link-status` and the "Check status" button

### Checkpoint 3: Full flow in Canvas (human-assisted)
- [x] All automated checks pass
- [x] In the Rutgers sandbox in Chrome and Safari: link, check status, relaunch shows the locked link, and a second test user claiming the same GitHub account is refused and recorded (spec success criteria 6–11)
- [x] Human review (signed off by the user, 2026-12-03)

### Phase 4: Polish and completion
- [x] Task 16: Rutgers Canvas theme
- [x] Task 17: Operator README (unlock and conflict queries), coverage gates, final pass

### Checkpoint: Complete
- [x] All 15 spec success criteria met
- [x] Coverage targets met (≥90% lti/lib/github, ≥80% overall)
- [x] Ready for review

## Human Actions Needed (blocking checkpoints)

| When | Action | Who |
| --- | --- | --- |
| Before Task 3 is verified | A local MongoDB for `npm start`. Already in place (MongoDB 8 on the dev machines). Tests don't need it. | Done |
| Before Checkpoint 2 | VM (Ubuntu 22.04) ready: Node 26 from NodeSource and MongoDB 8 (both already installed), Nginx with TLS for `octoroster.do.clusterhack.net`, and `.env` with real secrets | User (Claude provides files and instructions; the user deploys) |
| Before Checkpoint 2 | Rutgers Canvas sandbox course where you can add apps, plus a test student account | User |
| Before Checkpoint 3 | Register a GitHub OAuth App (callback `https://octoroster.do.clusterhack.net/github/callback`). Optionally a second app for local dev (`http://localhost:4000/github/callback`). | User |
| At Task 16 | Let Claude read the Rutgers Canvas theme values with Claude in Chrome (Claude asks first) | User |

## Parallelization

Tasks 4, 5 and 6 are independent pure modules and can run in parallel once Task 1 is done. Task 12 has no dependency on Phase 2. Everything else is sequential, because it shares `app.ts` and the DB modules.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Signature mismatch on real Canvas launches (URL rebuilding behind Nginx, encoding of repeated or special parameters) | High | Task 5 tests against published OAuth 1.0a test vectors. The URL comes only from `PUBLIC_BASE_URL`. A failure logs a *non-secret* diagnostic (the base string's URL and the parameter names). Real Canvas is tested early, at Checkpoint 2. |
| `mongodb-memory-server` has no Manjaro build of its MongoDB binary | Med | First try: set `MONGOMS_DISTRO=ubuntu-22.04` and `MONGOMS_VERSION` to the latest 8.0.x patch in `vitest.config.ts`, so tests run the Ubuntu build at the oldest 8.x feature level; Manjaro's glibc and OpenSSL 3 should run it. Fallbacks: point `MONGOMS_SYSTEM_BINARY` at the dev machine's own MongoDB 8 `mongod`, or run a disposable Mongo 8.0 in Docker. This gets settled in Task 3 before more tests depend on it. |
| Rutgers Canvas setting doesn't send `custom_canvas_user_login_id` or other required ids | High | Known up front: the spec says such launches get a clear 400. Checkpoint 2 confirms the real parameter names and values. |
| Canvas opening the tool in a new window instead of the iframe, or the browser blocking the GitHub tab as a popup | Low | "Proceed to GitHub" is a plain `<a target="_blank">` that the user clicks (no `window.open`), so it isn't treated as a popup. Both modes get tested at Checkpoint 3. |
| Duplicate-key race handling is subtle (conflict vs. already linked vs. identity mismatch) | Med | Each outcome has its own integration test, including concurrent `Promise.all` cases (Tasks 7, 13, 14). |
| Theme values can't be read without a Rutgers login | Low | At Task 16, read them through Claude in Chrome in the user's logged-in browser (ask first). Until then the theme uses neutral Canvas-like defaults, so nothing is blocked. |

## Open Questions

None open.

**Resolved:** Deployment: the user deploys at every checkpoint. Both systemd and PM2 are supported; PM2 is on the VM only, not on dev machines (2026-12-02). Theme values (Task 16): when Task 16 starts, Claude asks the user, then reads them from `rutgers.instructure.com` with Claude in Chrome in the user's logged-in browser. Dev runner: keep `tsx` (2026-12-02). MongoDB 8.x on all machines (minor versions differ). Tests pin 8.0.x, the oldest 8.x feature level (2026-12-02). Node 26 LTS everywhere. The VM uses NodeSource's global install on Ubuntu 22.04; dev machines use nvm on Manjaro (2026-12-02).
