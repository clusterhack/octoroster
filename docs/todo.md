# Octoroster V2 (roster CSV export) — Task List

Plan: [plan.md](plan.md) · Spec: [SPEC-roster-export.md](SPEC-roster-export.md) (delta on [SPEC.md](SPEC.md)) · V1 tasks: [todo-v1.md](todo-v1.md)

Every task also has to meet the standing bar:

- `npm run typecheck && npm run lint && npm test` pass.
- 2-space indentation.
- No secrets in code or logs.
- The Boundaries of both specs are respected.

"SC n" refers to success criterion n of the delta spec. "V1 SC n" refers to `SPEC.md`. Task numbers continue from V1.

---

## Phase 1: Pure building blocks

### Task 18: CSV encoder

**Description:** `src/lib/csv.ts` turns a header and rows into the spec's CSV text: UTF-8, CRLF, RFC 4180 quoting, formula neutralization. It does no I/O and knows nothing about rosters.

**Acceptance criteria:**

- [x] `toCsv(header, rows)` ends every line, the last one included, with CRLF.
  - A `null` cell is empty, and numbers are written as plain digits.
  - A field containing a comma, double quote, CR or LF is wrapped in double quotes, with inner quotes doubled.
  - A header-only call gives one line.
- [x] A string field starting with `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'`. Neutralizing happens before quoting, so `=1,2` becomes `"'=1,2"`. Number fields are never changed.
- [x] Non-ASCII text passes through unchanged, and no byte-order mark is added.

**Verification:**

- [x] `npx vitest run test/lib/csv.test.ts`. Expected strings cover each rule. A round-trip test feeds tricky fields to Python's standard `csv` module and gets them back (skipped visibly if `python3` isn't installed, like the `mongosh` tests).

**Done (2026-12-04).** 24 tests; `src/lib/csv.ts` 100% covered. The Python round-trip runs here (Python 3.14). Beyond the criteria: a row whose length differs from the header's, or a non-finite number, throws, which catches programming errors early. Mutation-checked: dropping the neutralization, the tab/CR starts, CR quoting, quote doubling, CRLF or the length check each fails tests.

**Dependencies:** None
**Files:** `src/lib/csv.ts`, `test/lib/csv.test.ts`
**Scope:** S

### Task 19: Course role rules

**Description:** Move `shortRoleNames()` from `views/launch.ts` into a new `src/lti/roles.ts`, and add `isCourseStaff(roles)` and `isStudent(roles)` with the spec's definitions. These rules are used for the launch page, the export and the counts.

**Acceptance criteria:**

- [x] `isCourseStaff` is true when the short names include `Instructor` or `TeachingAssistant`.
- [x] `isStudent` is true when they include `Learner` and none of `Instructor`, `TeachingAssistant` or `ContentDeveloper`.
- [x] Both accept short names and full URNs (`urn:lti:role:ims/lis/Learner`). An observer (`urn:lti:role:ims/lis/Learner/NonCreditLearner`) is neither. Empty roles make neither.
- [x] The launch page shows roles exactly as before. It imports `shortRoleNames` from `lti/roles.ts`, and no copy of it is left behind.

**Verification:**

- [x] `npx vitest run test/lti/roles.test.ts test/lti test/views`
  - The roles test covers mixed roles (Instructor plus Learner), the recorded instructor fixture's `roles`, and duplicates.
  - The existing launch and view tests pass unchanged.

**Done (2026-12-04).** 19 tests in `test/lti/roles.test.ts`. They use Canvas's role strings (short names, `urn:lti:role:ims/lis/...` URNs, the observer's `Learner/NonCreditLearner`) and the recorded instructor fixture. `src/lti/roles.ts` has 100% line coverage. The one uncovered branch is the `?? r` fallback moved unchanged from V1, which can't run. Mutation-checked: dropping TAs from staff, dropping designers from the exclusions, counting staff learners as students, and substring matching each fail tests. The existing launch and view tests pass unchanged.

**Dependencies:** None
**Files:** `src/lti/roles.ts`, `src/views/launch.ts`, `test/lti/roles.test.ts`
**Scope:** S

### Task 20: Exported names: split and title case

**Description:** `src/roster/names.ts` exports `exportNames(user)`, which returns `{ first, last }` following the spec's Names rules: choose the source, split `users.name` as a fallback, then title-case. Add the `src/roster/**` coverage threshold.

**Acceptance criteria:**

- [x] Choosing the source:
  - When `givenName` and `familyName` are both non-null, each column comes from its own field.
  - When either is `null`, `name` is split and gives both columns.
  - When `name` is `null` too, each column comes from its own field, and a `null` field is blank. When all three are `null`, both columns are blank.
- [x] Splitting `name` (after trimming and collapsing whitespace):
  - "Last, First" form: the text before the first comma is the last name, the text after it the first name.
  - Otherwise the last word is the last name and the words before it the first name.
  - A single word is the first name, and the last name is blank.
- [x] Title case, per word:
  - Words are separated by spaces, hyphens, `'` and `’`.
  - An all-lowercase or all-uppercase word is title-cased. A mixed-case word is kept.
  - Case mapping is locale-independent.
  - Examples: "o'brien" → "O'Brien", "SMITH-JONES" → "Smith-Jones", "McDonald" and "DeShawn" are kept, "ÉLODIE" → "Élodie", "van der berg" → "Van Der Berg".
- [x] `vitest.config.ts` adds `"src/roster/**": { lines: 90 }`.

**Verification:**

- [x] `npx vitest run test/roster/names.test.ts`. The test covers each example above, plus "Juan de la Cruz" (documented as splitting to "Juan de la" / "Cruz"), extra whitespace, and an empty string after trimming.

**Done (2026-12-04).** 39 tests in `test/roster/names.test.ts`; `src/roster/` has 100% line coverage, and its 90% threshold is in `vitest.config.ts`. `titleCase()` is exported for its own tests. It maps case by code point, so a first letter outside the BMP works. Mutation-checked: title-casing mixed-case words, dropping apostrophes as separators, splitting at the first space, splitting only when both names are missing, not collapsing whitespace, and uppercasing the first UTF-16 unit each fail tests. A separate branch for separators turned out to be a no-op (they have no case), so it was removed. Known wart, per the spec's rule: an all-caps Roman numeral is title-cased too ("SMITH III" → "Smith Iii").

**Dependencies:** None
**Files:** `src/roster/names.ts`, `test/roster/names.test.ts`, `vitest.config.ts`
**Scope:** S

## Phase 2: Export slice

### Task 21: `enrollments (courseId)` index and roster query

**Description:** Add the spec's one new index. Build `src/roster/export.ts`:

- `loadRoster(db, courseId)`: the course's students who have a GitHub link, sorted by NetID.
- `rosterCounts(db, courseId)`: `{ linked, unlinked }` students.
- `rosterCsv(students)`: the CSV text, built with `toCsv` and `exportNames`.
- `rosterFilename(course, now)`.

**Acceptance criteria:**

- [x] `ensureIndexes()` creates `enrollments` `{ courseId: 1 }` named `courseId`, next to the unique `userId_courseId`. Running it on a database that has only the V1 indexes adds the new one and fails on nothing (SC 12).
- [x] `loadRoster` returns only students (`isStudent`) enrolled in that course who have a `github` link, sorted by `canvasLoginId` in code-unit order. It leaves out:
  - unlinked students;
  - staff and observers;
  - users enrolled only in other courses.

  A user enrolled in two courses appears only where they're a student (SC 3).
- [x] `rosterCounts` counts with the same student rule, so `linked` always equals `loadRoster(...).length`.
- [x] `rosterCsv` builds the CSV:
  - Its header is `netid,github_id,username,first_name,last_name,email`.
  - Cells are mapped as in the spec's table, and a `null` email is blank.
  - With no students, it is header-only.
- [x] `rosterFilename`:
  - is `octoroster-<canvasCourseId>-<YYYY-MM-DD>.csv`, with the UTC date;
  - is `octoroster-roster-<YYYY-MM-DD>.csv` when `canvasCourseId` is `null`.

**Verification:**

- [x] `npx vitest run test/roster/export.test.ts test/db/launch-persistence.test.ts`
  - A seeded database holds two courses with students, a TA, an instructor, an observer, and unlinked and cross-enrolled users, all made through `recordLaunch` and `linkGithub`.
  - The index test asserts both `enrollments` indexes. A V1-only database gains the new one.

**Done (2026-12-04).** 14 tests in `test/roster/export.test.ts`, plus 2 index tests in `test/db/launch-persistence.test.ts`.
- **Seed data:** two courses, with linked and unlinked students, a TA, an instructor, an observer, a designer who is also a learner, and a user who is a student in one course and an instructor in the other.
- **Roles:** a relaunch with new roles changes the roster.
- **Query plan:** an `explain()` test checks that a course's enrollments are found through the `courseId` index (`IXSCAN`, no `COLLSCAN`), and it fails without the index.
- **Upgrade:** a database with only the V1 `enrollments` index gains `courseId` from `ensureIndexes()`, and its data is kept.
- **Rename:** `rosterRows` became `rosterCsv`, because it returns the whole CSV text. The spec, plan and this list are updated to match.
- **Smaller reads:** the users query reads only the six fields the export needs.
- **Mutation checks:** each of these fails tests: no student filter, unlinked students included, no sort, a locale-aware sort, a wrong unlinked count, first and last names swapped, email dropped, a local-time date in the file name, no `roster` fallback, and no index.

**Dependencies:** Tasks 18, 19, 20
**Files:** `src/db/enrollments.ts`, `src/roster/export.ts`, `test/roster/export.test.ts`, `test/db/launch-persistence.test.ts`
**Scope:** M

### Task 22: `POST /roster.csv` and the roster token

**Description:**

- Move `queryParam()` and `tokenHolder()` out of `github/routes.ts` into `src/lib/linkToken.ts`. `tokenHolder()` takes the token text and the key to verify it with; the GitHub routes behave as before.
- Add `src/roster/token.ts`: `rosterTokenKey(secret)` (`HMAC-SHA256(secret, "octoroster roster-token v1")`) and `signRosterToken()`, which signs with `signToken()` under that key.
- Add `src/roster/routes.ts` with `POST /roster.csv`, registered in `buildApp`. It reads `t` from a form-encoded body only, checks the roster token, user, course and stored enrollment, then the staff role, then sends the CSV.

Amended 2026-12-05: first built as `GET /roster.csv?t=<link token>`, then changed to a `POST` with a separate roster token (spec amendment of that date).

**Acceptance criteria:**

- [x] A staff user's roster token gives `200` with the CSV, for the token's course only (SC 2). The response headers are:
  - `text/csv; charset=utf-8`
  - `Content-Disposition: attachment; filename="..."`
  - `Cache-Control: no-store`
  - `Referrer-Policy: no-referrer`
  - `X-Content-Type-Options: nosniff`
- [x] These get the `401` page with `LINK_EXPIRED` (SC 6):
  - an expired, forged or malformed token, or a missing `t`;
  - a link token (signed with `TOKEN_SECRET` itself);
  - a roster token in the query string, or in a JSON or plain-text body;
  - a token for a user, course or enrollment that no longer exists.
- [x] A roster token gets `401` from `/github/start` and `/api/link-status`, and `GET /roster.csv` is a `404` (SC 6).
- [x] A student gets the `403` page "Only course staff (instructors and TAs) can download the roster." (SC 6).
- [x] A user whose latest launch dropped their staff role gets `403`, even with a roster token issued while they were staff (SC 7).
- [x] Logging (SC 10):
  - An export logs `info` "roster: exported" with `userId`, `courseId` and the row count.
  - A `403` logs "roster: refused" with `userId` and `courseId`.
  - Captured logs contain no token, name, email or CSV text.
- [x] Nothing is written: `users` (including `github`) and `linkConflicts` are byte-for-byte unchanged after exports and refusals (SC 11). The GitHub route and status tests pass unchanged.

**Verification:**

- [x] `npx vitest run test/roster test/github`

**Done (2026-12-05).** 26 tests in `test/roster/routes.test.ts` and 6 in `test/roster/token.test.ts`.
- **Downloads:** instructor and TA downloads with exact CSV and headers, a header-only file, and two courses with one instructor (each roster token exports its own course).
- **Refusals:** demotion (`403`), and every `401` case:
  - a missing, empty, malformed, tampered, expired or foreign-secret token;
  - the page's link token;
  - a roster token in the query string, in a JSON or plain-text body, or repeated;
  - a request with no body;
  - the user, course or enrollment gone, or a token for a course the user isn't enrolled in.
- **No GET, no cross-use:** `GET /roster.csv` with a roster token is a `404`. A roster token gets `401` from `/github/start` and `/api/link-status`.
- **Token unit tests:** `rosterTokenKey` is the HMAC of the label. The roster and link tokens don't verify as each other, and both have the same lifetime.
- **Logs and writes:** no path logs either token or any student detail. `users` and `linkConflicts` are unchanged.
- **Refactor:** `tokenHolder()` now takes the token text and key, and the 84 GitHub and app tests pass unchanged.
- **Test helper:** `test/helpers/githubApp.ts`'s `launchedUser()` takes `roles` and `profile` options and also returns a `rosterToken`.
- **Coverage:** 100% lines on `src/roster/routes.ts`, `src/roster/token.ts` and `src/lib/linkToken.ts`.
- **Mutation checks:** each of these fails tests:
  - from the first version: no staff check, no course or enrollment check, an enrollment from any course, a 403 sent as 401, `inline` disposition, each security header dropped, the token or students logged;
  - from the `POST` change: the link key instead of the roster key, the roster key equal to the secret, a different key label, no content-type check, a query-string fallback, and the route also answering `GET`.

**Dependencies:** Task 21
**Files:** `src/lib/linkToken.ts`, `src/github/routes.ts`, `src/roster/token.ts`, `src/roster/routes.ts`, `src/app.ts`, `test/roster/token.test.ts`, `test/roster/routes.test.ts`, `test/helpers/githubApp.ts`
**Scope:** M (8 files, but the route and token modules are small)

### Task 23: "Course roster" section on the launch page for staff

**Description:** When the launch's course roles make the user staff, the launch route gets `rosterCounts`, signs a roster token, and the launch page adds the spec's Course roster section: the counts, the note, and the download form. A student's page is unchanged.

**Acceptance criteria:**

- [x] A staff launch shows:
  - a "Course roster" heading;
  - "_N_ students have linked a GitHub account. _M_ students opened Octoroster but haven't linked one.", with singular forms for 1;
  - the note about students who are not listed;
  - a centered `<form class="actions" method="post" action="/roster.csv" target="_blank" rel="noopener">` with a hidden `t` input (the roster token) and a `<button type="submit" class="button">Download roster (CSV)</button>`.

  This matches SC 1.
- [x] Posting the page's hidden `t` value to `/roster.csv` with `app.inject()` gives the CSV. The page's link token is a different token, and no URL on the page contains the roster token.
- [x] A student launch has no Course roster section, no `/roster.csv` form and no roster token. Staff without a GitHub link still see "Proceed to GitHub".
- [x] The new section passes the theme tests: the page is in `PAGES`, with no inline colors or fonts.

**Verification:**

- [x] `npx vitest run test/lti/launch.test.ts test/views`

**Done (2026-12-05).** 9 new tests in `test/lti/launch.test.ts` and 5 in `test/views/layout.test.ts`; the staff page is added to the theme tests' `PAGES`.
- **Staff page:** for an instructor and a TA, the exact counts, note and form markup appear, after the user's own details. Unlinked staff still get "Proceed to GitHub".
- **Counts:** only this course's students are counted, not staff, observers or another course's students. The 0, 1 and plural forms are checked.
- **Token:** the form's token verifies as a roster token for the user and course, and differs from the link token. It appears once in the page and in no URL. Posting it to `/roster.csv` returns the course's CSV.
- **Other roles:** a student, an observer or a content developer gets no section, no form and no roster token.
- **Escaping:** the token is escaped in the view.
- **Theme:** `.actions` gains `margin: 1em 0`, a paragraph's default margin, so the form sits like the `p.actions` buttons.
- **Mutation checks:** each of these fails tests: the section shown to everyone or to no one, the link token in the form, fixed counts, wrong singular rules, a `GET` form, no new tab, and the token also in a URL.

**Dependencies:** Tasks 19, 21 (Task 22 for the link check)
**Files:** `src/lti/launch.ts`, `src/views/launch.ts`, `src/views/theme.css`, `test/lti/launch.test.ts`, `test/views/layout.test.ts`
**Scope:** M

### Checkpoint V2-A: Local end to end (human-assisted)

- [x] `npm run typecheck && npm run lint && npm run test:coverage` pass. `src/roster/**` is at 90% or more, and the other targets still hold.
- [x] `npm run dev`, then `scripts/dev-launch.ts` as an instructor of a course with linked students (from the V1 dev GitHub app). The page shows the right counts. "Download roster (CSV)" saves `octoroster-<id>-<date>.csv`, whose rows match the database, and the browser's downloads list shows `/roster.csv` with no token.
- [x] That file uploads to a Classroom50 test classroom through web "Upload roster" ("Roster CSV"). Every row is matched to its GitHub account, and nothing is blocked (SC 8).
- [x] Human review

**Done (2026-12-05).**
- **Checks:** `npm run test:coverage` passes, with 481 tests and 100% lines on `src/roster`.
- **Index:** starting the dev server created `enrollments.courseId` on the existing dev database.
- **Dev course state:** one linked student (`stu1`, a real GitHub test account) and three unlinked ones (`alice`, `bob`, `stu2`).
- **Download:** `octoroster-2579814583-2026-12-05.csv` matches a fresh `rosterCsv(loadRoster())` byte for byte. It is UTF-8 with no BOM and CRLF line endings, and "ÉLODIE o'brien-SMITH" was exported as "Élodie" / "O'Brien-Smith".
- **Upload:** the user uploaded it to a Classroom50 test classroom (web "Upload roster", "Roster CSV") without problems (SC 8).
- **Logs:** request logs record `/roster.csv` without a query string, and no roster event logged a student detail.

## Phase 3: Docs and rollout

### Task 24: README: downloading the roster and uploading it to Classroom50

**Description:** Add an instructor section to the README on downloading the roster and uploading it to Classroom50, with the spec's known limits. Update the operator queries intro, which still says "V1 has no admin pages".

**Acceptance criteria:**

- [x] For instructors, the README covers:
  - who sees the button (instructors and TAs);
  - what the file contains (linked students only; NetID first; names title-cased, and split from the full name when needed);
  - uploading it: Classroom50's web "Upload roster" with "Roster CSV" (recommended), or `gh teacher roster import`;
  - that re-uploading is safe.
- [x] It lists the known limits:
  - renamed GitHub accounts (use the web upload);
  - students who never opened Octoroster are missing, and dropped students remain;
  - Canvas Test Student;
  - no sections.
- [x] The `mongosh` snippets are unchanged, and `test/readme.test.ts` still passes (SC 14).

**Verification:**

- [x] `npm run lint` (markdownlint, Prettier) and `npx vitest run test/readme.test.ts`
- [x] The user reads the instructor section.

**Done (2026-12-05).** The user reviewed the section before the commit.
- **New section:** "For instructors: download the roster for Classroom50", after the install section and listed in the contents. It covers:
  - who sees the section, and the three steps (open, download, web upload);
  - the command-line import as the alternative;
  - that uploading again is safe;
  - a column table, the name rules with examples, and that staff aren't exported;
  - the four known limits.
- **Checked against the code:** the name examples match `exportNames()`.
- **Operator intro:** it no longer says "V1 has no admin pages".
- **Checks:** the `mongosh` snippets are unchanged, and `test/readme.test.ts` passes (6 tests, the snippets run).

**Dependencies:** Tasks 22, 23
**Files:** `README.md`
**Scope:** S

### Checkpoint V2-B: Real Canvas (human-assisted)

- [x] The user deploys to the VM. After startup, `db.enrollments.getIndexes()` shows `courseId`.
- [x] In the Rutgers sandbox, in Chrome (Safari skipped; see below):
  - an instructor sees the section with correct counts and downloads the file from inside the iframe (SC 1, 9);
  - the test student sees no section and links as before (SC 11).
  - If a TA account is available, the TA sees the section too. (Skipped.)
- [x] Human review

**Done (2026-12-05), in Chrome only.**
- **Deploy and index:** the user deployed, and `enrollments` has the `courseId` index.
- **Instructor, in Chrome:** saw the Course roster section with counts matching the sandbox course, and downloaded the file from inside the Canvas iframe. The form `POST` in a new tab works there.
- **Test student:** sees no section and links as before.
- **Not checked:** Safari and a TA account, both skipped by the user. SC 9 is met for Chrome only.

## Phase 4: Completion

### Task 25: Fold the delta into `SPEC.md` (V2), final pass

**Description:** Make `SPEC.md` describe the system as it now is, mark the delta spec implemented, and run the final checks.

**Acceptance criteria:**

- [ ] `SPEC.md` becomes "Spec: Octoroster — V2", with:
  - the Objective and user stories updated (the operator no longer pulls rosters);
  - the "Roster export" decision filled in;
  - the `/roster.csv` route;
  - the `courseId` index;
  - the Project Structure (`lib/csv.ts`, `lib/linkToken.ts`, `lti/roles.ts`, `roster/`, and the V1/V2 plan and task files);
  - the coverage target for `roster/**`;
  - the export success criteria;
  - the Deferred list without the roster export, plus the delta's deferred items.
- [ ] `SPEC-roster-export.md` gets `Status: implemented (<date>)`.
- [ ] Every task and checkpoint here and in `plan.md` is ticked, with evidence for each SC.

**Verification:**

- [ ] `npm run typecheck && npm run lint && npm run test:coverage`
- [ ] Each delta SC is mapped to a test or checkpoint note.

**Dependencies:** Checkpoint V2-B
**Files:** `docs/SPEC.md`, `docs/SPEC-roster-export.md`, `docs/plan.md`, `docs/todo.md`
**Scope:** S

### Checkpoint: Complete

- [ ] All 14 delta success criteria met; V1 criteria still hold
- [ ] Coverage targets met
- [ ] Ready for review
