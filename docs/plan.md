# Implementation Plan: Octoroster V2 (roster CSV export)

Source spec: [SPEC-roster-export.md](SPEC-roster-export.md) (approved 2026-12-04, amended 2026-12-05), a delta on [SPEC.md](SPEC.md) (V1)
Task details (acceptance criteria, verification, files): [todo.md](todo.md)
V1 plan and tasks (complete): [plan-v1.md](plan-v1.md), [todo-v1.md](todo-v1.md)

Status: approved (2026-12-04); amended 2026-12-05 for the `POST` download and roster token (Tasks 22, 23)

## Overview

Course staff get a "Download roster (CSV)" button on the launch page. It posts a roster token to a new `POST /roster.csv`, which returns a Classroom50-ready file of the course's linked students. The work follows V1's shape: pure pieces first (CSV encoding, role rules, name handling), then the database query, then the route and the launch-page section, then the README. Two checkpoints come after that. The first is local: a real file, made from the dev setup, is uploaded to Classroom50 before anything is deployed, because whether Classroom50 accepts the file is the riskiest assumption. The second is in the Rutgers Canvas sandbox, for downloading from inside the iframe. The last task folds the delta into `SPEC.md`, which then describes V2.

Task numbers continue from V1 (Tasks 1–17), so commit messages such as "Task 13" stay unambiguous.

## Architecture Decisions

All of these come from the delta spec or follow from V1's design.

- **Pure core, thin I/O shell (as in V1).**
  - Pure modules: `lib/csv.ts`, `lti/roles.ts` and `roster/names.ts`. They're unit-tested on their own.
  - `roster/export.ts`: `rosterCsv` and `rosterFilename` are pure. `loadRoster` and `rosterCounts` are the only database reads.
- **Staff access is decided from the database at request time.**
  - The route reads the stored enrollment for the token's user and course. Role checks go through `isCourseStaff(enrollment.roles)`.
  - The token itself grants nothing beyond identifying who and which course. A student's roster token (should one ever exist) reaches `/roster.csv` and gets `403`.
- **A separate roster token, posted in a form body (amended 2026-12-05).**
  - Staff launch pages carry a second token, signed with `HMAC-SHA256(TOKEN_SECRET, "octoroster roster-token v1")` as its key. `signToken()` and `verifyToken()` are reused unchanged; only the key differs, so link and roster tokens can't stand in for each other and V1's token code doesn't change.
  - The page's "Download roster (CSV)" button submits a form (`POST`, `target="_blank"`) with the token in a hidden field. The route reads it only from a form-encoded body (`@fastify/formbody` is already registered for LTI launches), so the token never appears in a URL.
- **One shared token helper.**
  - `tokenHolder()` and `queryParam()` move out of `github/routes.ts` into a small shared module, `src/lib/linkToken.ts`. `tokenHolder()` takes the token text and the key to verify it with, so the GitHub routes pass `?t=` and `TOKEN_SECRET`, and the roster route passes the body's `t` and the roster key. The roster route loads the course and enrollment itself.
  - The GitHub routes keep their behavior, and their existing tests are the check.
- **Role classification lives in `lti/roles.ts`.**
  - It holds `shortRoleNames()` (moved from `views/launch.ts`), `isCourseStaff()` and `isStudent()`.
  - The launch page, the export and the counts use the same rules, so the counts on the page always match the file.
- **Filtering is in JS, not in Mongo.**
  - The query finds a course's enrollments by `courseId` (through the new index) and classifies roles with `isStudent()`. It then loads the linked users with one `$in` query and sorts them by `canvasLoginId` with a code-unit comparison.
  - Course sizes are in the hundreds, so this is cheap. It also keeps one definition of "student".
- **The new index is created at startup by `ensureIndexes()`, as V1's are.**
  - Deploying needs no migration step and no `.env` change.
  - `createIndexes` is idempotent on a V1 database.

## Dependency Graph

```text
T18 lib/csv.ts ───────────────┐
T19 lti/roles.ts ─────────────┤
T20 roster/names.ts ──────────┤
                              └─ T21 enrollments courseId index + roster/export.ts
                                    ├─ T22 POST /roster.csv, roster token (+ shared lib/linkToken.ts)
                                    └─ T23 launch page "Course roster" section (staff)
                                          └─ [Checkpoint V2-A: local download + Classroom50 upload]
                                                └─ T24 README (instructor download, Classroom50 upload, limits)
                                                      └─ [Checkpoint V2-B: Rutgers Canvas sandbox]
                                                            └─ T25 fold the delta into SPEC.md, final pass
```

## Task List

### Phase 1: Pure building blocks

- [x] Task 18: CSV encoder (`src/lib/csv.ts`)
- [x] Task 19: Course role rules (`src/lti/roles.ts`)
- [x] Task 20: Exported names: split and title case (`src/roster/names.ts`)

### Phase 2: Export slice

- [x] Task 21: `enrollments (courseId)` index and roster query (`src/roster/export.ts`)
- [x] Task 22: `POST /roster.csv` and the roster token
- [x] Task 23: "Course roster" section on the launch page for staff

### Checkpoint V2-A: Local end to end (human-assisted)

- [x] `npm run typecheck && npm run lint && npm run test:coverage` pass (including `src/roster/**` at 90% or more)
- [x] Local dev launch as an instructor shows the counts; the downloaded file matches the spec
- [x] That file is accepted by Classroom50's web "Upload roster" in a test classroom (SC 8)
- [x] Human review

### Phase 3: Docs and rollout

- [x] Task 24: README: downloading the roster and uploading it to Classroom50

### Checkpoint V2-B: Real Canvas (human-assisted)

- [x] Deployed to the VM; the `courseId` index exists on `enrollments`
- [x] In the Rutgers sandbox, in Chrome: an instructor sees the section and downloads the file from inside the iframe; a test student sees no section (SC 1, 9). Safari and a TA were not checked (skipped by the user, 2026-12-05).
- [x] Human review

### Phase 4: Completion

- [ ] Task 25: Fold the delta into `SPEC.md` (V2), final pass

### Checkpoint: Complete

- [ ] All 14 delta success criteria met; V1 criteria still hold
- [ ] Coverage targets met (90% or more on lti/lib/github/roster, 80% or more overall)
- [ ] Ready for review

## Human Actions Needed

| When | Action | Who |
| --- | --- | --- |
| Checkpoint V2-A | A Classroom50 test classroom to upload the file into. The dev setup's linked users are real GitHub accounts (linked through the dev OAuth App), so uploading invites them to that classroom. | User |
| Checkpoint V2-B | Deploy to the VM (`git pull && npm ci && npm run build`, then restart). No `.env` change. Optionally a TA account in the sandbox course. | User |

## Parallelization

- Tasks 18, 19 and 20 are independent pure modules.
- Tasks 22 and 23 both depend on Task 21. They touch different files: the route, `app.ts` and the GitHub routes for one; the launch route and view for the other. So either order works.
- Everything else is sequential.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Classroom50 rejects the file or matches rows wrongly (the format comes from its wiki, read 2026-12-04, and may change) | High | Upload a real file at Checkpoint V2-A, before deploying. The headers are the documented names, and Classroom50 matches them case-insensitively. `github_id` is present on every row, so renamed logins still match in the web upload. |
| Download from inside the Canvas iframe fails or misbehaves (sandbox, Safari opening a blank tab) | Med | The download form opens in a new tab (`target="_blank"`), as "Proceed to GitHub" does. Unlike that link, a form submission also needs the iframe sandbox's `allow-forms`, which V1 never relied on. Checked at Checkpoint V2-B. If the form is blocked, the fallback is a spec change decided then, not an improvised `GET` link. |
| Staff or student detection misses a real Canvas role string | Med | `roles.ts` tests use Canvas's real forms: short names, full `urn:lti:role:ims/lis/...` URNs, `Learner/NonCreditLearner` for observers, and the recorded instructor fixture. Checkpoint V2-B covers an instructor and, if available, a TA. |
| Title-casing or the name split produces odd names | Low | Mixed-case words are left alone, and the split only runs when Canvas sent no given or family name. Both are documented in the README. Only the exported cells change, never the stored data. |
| Refactoring `tokenHolder` out of the GitHub routes changes their behavior | Low | The refactor is behavior-preserving, and the existing GitHub route and status tests pass unchanged. |

## Open Questions

None open.
