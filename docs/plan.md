# Implementation Plan: Octoroster V2 (roster CSV export)

Source spec: [SPEC-roster-export.md](SPEC-roster-export.md) (approved 2026-12-04), a delta on [SPEC.md](SPEC.md) (V1)
Task details (acceptance criteria, verification, files): [todo.md](todo.md)
V1 plan and tasks (complete): [plan-v1.md](plan-v1.md), [todo-v1.md](todo-v1.md)

Status: approved (2026-12-04)

## Overview

Course staff get a "Download roster (CSV)" button on the launch page. It downloads, from a new `GET /roster.csv`, a Classroom50-ready file of the course's linked students. The work follows V1's shape: pure pieces first (CSV encoding, role rules, name handling), then the database query, then the route and the launch-page section, then the README. Two checkpoints come after that. The first is local: a real file, made from the dev setup, is uploaded to Classroom50 before anything is deployed, because whether Classroom50 accepts the file is the riskiest assumption. The second is in the Rutgers Canvas sandbox, for downloading from inside the iframe. The last task folds the delta into `SPEC.md`, which then describes V2.

Task numbers continue from V1 (Tasks 1–17), so commit messages such as "Task 13" stay unambiguous.

## Architecture Decisions

All of these come from the delta spec or follow from V1's design.

- **Pure core, thin I/O shell (as in V1).**
  - Pure modules: `lib/csv.ts`, `lti/roles.ts` and `roster/names.ts`. They're unit-tested on their own.
  - `roster/export.ts`: `rosterRows` and `rosterFilename` are pure. `loadRoster` and `rosterCounts` are the only database reads.
- **Staff access is decided from the database at request time.**
  - The route reads the stored enrollment for the token's user and course. Role checks go through `isCourseStaff(enrollment.roles)`.
  - The token itself grants nothing beyond identifying who and which course.
  - That's why reusing the existing link token is safe: a student's token reaches `/roster.csv` and gets `403`.
- **One shared token helper.**
  - `tokenHolder()` and `queryParam()` move out of `github/routes.ts` into a small shared module, `src/lib/linkToken.ts`. That module also loads the course and enrollment, and the roster route uses it.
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
                                    ├─ T22 GET /roster.csv (+ shared lib/linkToken.ts)
                                    └─ T23 launch page "Course roster" section (staff)
                                          └─ [Checkpoint V2-A: local download + Classroom50 upload]
                                                └─ T24 README (instructor download, Classroom50 upload, limits)
                                                      └─ [Checkpoint V2-B: Rutgers Canvas sandbox]
                                                            └─ T25 fold the delta into SPEC.md, final pass
```

## Task List

### Phase 1: Pure building blocks

- [x] Task 18: CSV encoder (`src/lib/csv.ts`)
- [ ] Task 19: Course role rules (`src/lti/roles.ts`)
- [ ] Task 20: Exported names: split and title case (`src/roster/names.ts`)

### Phase 2: Export slice

- [ ] Task 21: `enrollments (courseId)` index and roster query (`src/roster/export.ts`)
- [ ] Task 22: `GET /roster.csv`
- [ ] Task 23: "Course roster" section on the launch page for staff

### Checkpoint V2-A: Local end to end (human-assisted)

- [ ] `npm run typecheck && npm run lint && npm run test:coverage` pass (including `src/roster/**` at 90% or more)
- [ ] Local dev launch as an instructor shows the counts; the downloaded file matches the spec
- [ ] That file is accepted by Classroom50's web "Upload roster" in a test classroom (SC 8)
- [ ] Human review

### Phase 3: Docs and rollout

- [ ] Task 24: README: downloading the roster and uploading it to Classroom50

### Checkpoint V2-B: Real Canvas (human-assisted)

- [ ] Deployed to the VM; the `courseId` index exists on `enrollments`
- [ ] In the Rutgers sandbox, in Chrome and Safari: an instructor sees the section and downloads the file from inside the iframe; a test student sees no section (SC 1, 9)
- [ ] Human review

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
| Download from inside the Canvas iframe fails or misbehaves (sandbox, Safari opening a blank tab) | Med | The download link opens in a new tab (`target="_blank"`), like "Proceed to GitHub", which already works in both browsers. Checked at Checkpoint V2-B. Fallback if needed: the new tab shows a small page with a download link instead of the file itself. |
| Staff or student detection misses a real Canvas role string | Med | `roles.ts` tests use Canvas's real forms: short names, full `urn:lti:role:ims/lis/...` URNs, `Learner/NonCreditLearner` for observers, and the recorded instructor fixture. Checkpoint V2-B covers an instructor and, if available, a TA. |
| Title-casing or the name split produces odd names | Low | Mixed-case words are left alone, and the split only runs when Canvas sent no given or family name. Both are documented in the README. Only the exported cells change, never the stored data. |
| Refactoring `tokenHolder` out of the GitHub routes changes their behavior | Low | The refactor is behavior-preserving, and the existing GitHub route and status tests pass unchanged. |

## Open Questions

None open.
