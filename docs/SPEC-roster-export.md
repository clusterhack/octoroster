# Spec Delta: Roster CSV export (V2)

Status: implemented (2026-12-06), and folded into [SPEC.md](SPEC.md), which now describes V2. Approved (2026-12-04); amended 2026-12-05 (the download is a `POST` carrying a separate roster token; Canvas sections are recorded at launch and exported).
Base spec: [SPEC.md](SPEC.md) (V1, implemented 2026-12-04). Everything not changed here is inherited from it, including Tech Stack, Commands, Code Style and Boundaries.
Implements the deferred item "**V2: roster CSV export** for instructors, in Classroom50's expected format".

## Objective

Course staff can download, from Octoroster inside their Canvas course, a CSV of the course's students and their linked GitHub accounts. The file includes each student's Canvas section, recorded when they open Octoroster, and uploads to [Classroom50](https://github.com/foundation50/classroom50) as-is. Today the operator has to pull this out of MongoDB with `mongosh` for each course.

**User stories**

1. As an instructor or TA, when I open Octoroster in my course I see how many students have linked a GitHub account and how many opened Octoroster without linking, and a "Download roster (CSV)" button.
2. As an instructor or TA, I click the button and get a CSV of the linked students that Classroom50's "Upload roster" accepts without edits.
3. As a student, I never see the button, and the download refuses me.
4. As an instructor or TA, each student's row in the file has their Canvas section, so Classroom50 can group students by section.
5. As any user, I see my own section on the Octoroster page, next to my course and role.

## Current Behavior

- The launch page shows the same thing to everyone: the user's own name, course, roles and GitHub link ([SPEC.md § Routes](SPEC.md#routes), `POST /lti/launch`).
- Rosters exist only in the database. The README's `mongosh: roster` snippet lists a course's users, roles and links for the operator ([SPEC.md § Success Criteria](SPEC.md#success-criteria), item 15).
- `enrollments` has one index, unique `(userId, courseId)` ([SPEC.md § Data Model](SPEC.md#data-model-mongodb)).
- Octoroster records no Canvas sections. `/lti/config.xml` asks Canvas for three custom fields: the user's login id, the user id and the course id. Canvas sends no section information unless a custom field asks for it.

## Classroom50's roster format (what we target)

From the Classroom50 wiki's [Web Teacher Guide](https://github.com/foundation50/classroom50/wiki/Web-Teacher-Guide) ("Uploading a roster file", "Roster CSV fields") and [CLI Teacher Guide](https://github.com/foundation50/classroom50/wiki/CLI-Teacher-Guide) ("Bulk import from a CSV"), read 2026-12-04:

- A header row, then one student per row. Headers are matched by name, in any order and any letter case. Unrecognized columns are ignored.
- Each row needs at least one identity column: `github_id` (the numeric account id; preferred, because it survives username changes), `username`, or `email`. Optional: `first_name`, `last_name` (or a single `name`), `section`, `role`.
- Files should be UTF-8.
- Uploading again is safe: students already in the classroom are left alone. A row identified by account is invited and added to the roster. A row with only an email is invited by email.
- The web upload applies `role` (`student`, `ta`, `hta`, `teacher`). The CLI's `gh teacher roster import` ignores it, resolves students by `username`, and fails a line whose `github_id` names a different account than its `username`.

## New Behavior

### Who can export

- **Course staff:** an enrollment whose course roles (`enrollments.roles`, short names as on the launch page; never `extRoles`) include `Instructor` or `TeachingAssistant`.
- The check runs **at download time against the stored enrollment** for the token's user and course, not against anything in the token or the page. A user whose last launch made them staff stays staff until a later launch says otherwise.

### The roster token

The download is authorized by a **roster token**, separate from the launch page's link token (the one `/github/start` and `/api/link-status` take).

- **Issued only on staff pages:** a launch whose course roles make the user course staff gets a roster token for that user and course. A student's page has none.
- **Same format and lifetime as the link token:** the user id, course id and expiry, signed with HMAC-SHA256, valid for 30 minutes (`TOKEN_TTL_MS`). Reopening Octoroster gives a fresh one.
- **Its own key:** it's signed with a key derived from `TOKEN_SECRET`, `HMAC-SHA256(TOKEN_SECRET, "octoroster roster-token v1")`, so neither kind of token verifies as the other. A link token, including one copied from a "Proceed to GitHub" link, can't download the roster, and a roster token can't start a GitHub sign-in or check link status. No new configuration is needed.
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
  | `section` | `enrollments.sections` for this course | Each section name in its export form (`section-it-22-544-650-01`), in section-id order, joined with `;` (no space). Blank when none is recorded. See Sections. |

- **Names.** These rules shape only the exported cells; the stored `users` fields never change.
  - **Source:** when `givenName` and `familyName` are **both** non-null, each column takes its own field as stored. When **either** is `null`, `users.name` is split and gives both columns. If `users.name` is `null` too, there's nothing to split, so each column takes its own field as stored (a `null` one is blank); when all three are `null`, both columns are blank.
  - **Split of `users.name`:** trim it and collapse runs of whitespace to one space. If it contains a comma, it's read as "Last, First": `last_name` is the text before the first comma, `first_name` the text after it (each trimmed). Otherwise the **last word** is `last_name` and everything before it is `first_name` ("Mary Ann Smith" → "Mary Ann" / "Smith"). A single word goes to `first_name`, and `last_name` is blank. Multi-word family names without a comma split wrongly ("Juan de la Cruz" → "Juan de la" / "Cruz"); that's accepted, because Canvas sends the given and family names separately for almost everyone and the split is only a fallback.
  - **Title case,** applied to `first_name` and `last_name` after the split, word by word. A word is a run of letters between spaces, hyphens or apostrophes (`'` or `’`), so "o'brien" → "O'Brien" and "smith-jones" → "Smith-Jones". A word that is **all lowercase or all uppercase** becomes its first letter uppercased and the rest lowercased ("MARY" → "Mary", "smith" → "Smith"). A **mixed-case** word is left as it is, so names that are already cased deliberately survive ("McDonald", "DeShawn", "MacKenzie"). Particles are not special-cased: "van der berg" → "Van Der Berg". Case mapping is locale-independent (`toUpperCase`/`toLowerCase`), so accented letters work ("ÉLODIE" → "Élodie").
- One row per student, sorted by `netid` (plain code-unit order, so the output is deterministic). The header row is always present, so a course with no linked students gets a header-only file.
- UTF-8 without a byte-order mark, CRLF line endings, RFC 4180 quoting: a field containing a comma, double quote, CR or LF is wrapped in double quotes, with inner quotes doubled.
- **Formula neutralization:** names and emails come from Canvas profiles, so a field that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'`, so a spreadsheet opened on the file never runs it as a formula (OWASP "CSV injection"). NetIDs, GitHub ids, logins and exported sections (which start with `section-`) can't start with these characters, so in practice this only touches names and emails.
- Response headers: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="octoroster-<canvasCourseId>-<YYYY-MM-DD>.csv"` (the date in UTC; `octoroster-roster-<YYYY-MM-DD>.csv` when `canvasCourseId` is `null`), `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.

### Sections

Canvas sends a user's sections only when the tool's configuration asks for them, and only the launching user's own. Octoroster asks for them, stores them on the enrollment at every launch, shows them on the page, and exports them.

- **Configuration:** `/lti/config.xml` gains a fourth custom field, `<lticm:property name="canvas_course_sections">$Canvas.course.sections</lticm:property>`, so launches carry `custom_canvas_course_sections`. Per Canvas's variable substitution docs, its value is a JSON array of `{"id": …, "name": …}` objects: the course sections the launching user is actively enrolled in. A course keeps the configuration Canvas read when the tool was installed, so courses installed before this change send no sections until the tool's configuration is updated in Canvas (how is confirmed at Checkpoint V2-C and written in the README).
- **Parsing** (`parseLaunch`), all or nothing:
  - A valid value is a JSON array of at most 50 objects, each with an `id` that is a non-negative integer (or a string of digits) and a `name` that is a non-empty string after trimming. It becomes `sections: { canvasSectionId: string; name: string }[]`: ids as digit strings (like `canvasCourseId`), names trimmed, duplicate ids dropped, sorted by numeric section id. An empty array is valid: Canvas says the user has no active section.
  - **Not sent:** the field is missing, empty, or still the literal `$Canvas.course.sections` (Canvas didn't substitute it).
  - **Malformed:** anything else (bad JSON, not an array, more than 50 entries, or any entry that doesn't fit). It's treated like "not sent", and logged (below).
  - Neither case fails the launch.
- **Storage:** the enrollment's `sections` is replaced by what a launch sent, including an empty array. A launch that sent nothing usable leaves the stored `sections` as it was, so a launch through an install that hasn't been updated never wipes good data. There is no separate timestamp: `lastLaunchAt` is an upper bound on when `sections` was recorded (equal to it whenever the launch carried the field).
- **Launch page:** the user's details gain a "Section" row (or "Sections" when there are several) after "Course", showing the stored names in section-id order joined with `"; "`. The row is left out when no section is recorded (none stored, or an empty list).
- **Stored as Canvas sent them:** the database and the launch page keep each name as Canvas sent it (only trimmed). Only the export changes its form.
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
- **Export:** the `section` column holds the export form of each section, in section-id order, with duplicates (after conversion) dropped, joined with `;` and no space (`section-01;section-lab-b`). With several sections Classroom50 reads the cell as a single section (seen at Checkpoint V2-C); staff can edit it before uploading. The cell is blank when no section is recorded, or none has letters or digits.
- **What isn't known:** only sections of students who opened Octoroster after the configuration update. A student's row has a blank `section` until their next launch, and a section change shows up only at their next launch.

### Route

| Method & path | Purpose |
| --- | --- |
| `POST /roster.csv` (form-encoded body `t=<roster token>`) | Checks the roster token. A missing, expired or invalid token (a link token included), or one whose user, course or enrollment no longer exists, gets the `401` page "This link has expired. Please reopen Octoroster from your Canvas course to get a new one." A user who is not course staff gets a `403` page "Only course staff (instructors and TAs) can download the roster." Otherwise returns the CSV (`200`) for **the token's course only**. |

The route is new; Canvas and GitHub don't know about it, and the Nginx `location /` already proxies it. There's no `GET /roster.csv`: a `GET` gets the app's `404`. Request logs record the method and path only, never a request body, so the token is never logged.

### Launch page

For course staff only, a **Course roster** section after the user's own details, below a horizontal rule (`<hr>`) that sets the staff-only part of the page apart from what every user sees:

- "_N_ students have linked a GitHub account. _M_ students opened Octoroster but haven't linked one." (counts for this course, with the same student rule as the file; singular forms for 1).
- "Students who haven't opened Octoroster aren't listed. The file includes only students with a linked account."
- A centered "Download roster (CSV)" button that submits a small form: `<form class="actions" method="post" action="/roster.csv" target="_blank" rel="noopener">` with a hidden `t` input holding the roster token and a `<button type="submit" class="button">`. It opens in a new tab, because downloads from inside the Canvas iframe can be blocked by its sandbox; the browser saves the file and may close the tab. An error page (`401` or `403`) shows in that tab.
- The roster token stops working after 30 minutes, like the page's link token; reopening Octoroster gives a fresh one.

Staff who have no GitHub link still see "Proceed to GitHub" for themselves, as today.

### Logging

- `info` "roster: exported" with `userId`, `courseId` and the row count. Never the token, and never names, emails or file contents.
- `info` "roster: refused" with `userId` and `courseId` for a `403`.
- `warn` "launch: sections ignored" with `reason: "malformed"` when a launch's `custom_canvas_course_sections` is malformed. Never the value or any section name. A missing or unsubstituted field logs nothing, since that's normal for an install that hasn't been updated.

### Data model

- **One new index:** `enrollments` `(courseId)`, named `courseId`, created by `ensureIndexes()` like the others, so the export and the counts don't scan every enrollment.
- **One new field:** `enrollments.sections?: { canvasSectionId: string; name: string }[]`, sorted by numeric section id (see Sections). It's absent on enrollments whose launches never carried a usable value. No migration: existing enrollments get it at their user's next launch.
- No other collection, field or index changes.

### Code layout

```text
src/
  lib/csv.ts          → RFC 4180 encoder with formula neutralization (pure)
  lib/linkToken.ts    → tokenHolder(): the user and course a verified token names (moved from github/routes.ts, with queryParam())
  lti/roles.ts        → shortRoleNames() (moved from views/launch.ts), isCourseStaff(), isStudent() (pure)
  lti/configXml.ts    → the canvas_course_sections custom field
  lti/params.ts       → parseSections(): custom_canvas_course_sections → sections, "not sent" or "malformed" (pure)
  db/launches.ts      → passes the launch's sections to the enrollment upsert
  roster/names.ts     → exportNames(user) → { first, last }: source selection, split of users.name, title case (pure)
  roster/export.ts    → rosterCsv(students) → CSV text, rosterFilename(course, now) (pure); loadRoster(db, courseId) and rosterCounts(db, courseId); exportSection(sections) → the `section` cell (pure)
  roster/token.ts     → rosterTokenKey(secret), signRosterToken() (pure)
  roster/routes.ts    → POST /roster.csv
  db/enrollments.ts   → the courseId index; the sections field, replaced only when a launch sent one
  views/launch.ts     → Course roster section for staff; the user's Section row
scripts/
  dev-launch.ts       → --section "<id>:<name>" (repeatable) and --sections-raw '<value>' for local launches
```

### README

- Instructors: how to download the roster and upload it to Classroom50 (web "Upload roster" with "Roster CSV", or `gh teacher roster import`), that re-uploading is safe, and the limits below.
- The `section` column: where it comes from, that it fills in as students open Octoroster, and how several sections are written.
- Install and upgrade: after deploying this version, how to update the tool's configuration in Canvas so launches carry sections (confirmed at Checkpoint V2-C).
- The operator's `mongosh: roster` snippet stays as it is.

### Known limits (documented, not fixed in V2)

- **Renamed GitHub accounts:** `username` is the login stored at link time. Classroom50's web upload follows `github_id` and asks to confirm a mismatch. The CLI import fails that line. The README recommends the web upload.
- **Drops and never-launched students:** see "Who is in the file".
- **Canvas Test Student:** "Student view" launches as `Learner`, so it's exported if someone links GitHub with it.
- **Sections come only from launches:** a student's `section` is blank until they open Octoroster after the tool's configuration is updated, and a change shows up at their next launch. Filling them in otherwise would need the Canvas API.
- **Several sections:** written as one cell, joined with `;`, which Classroom50 reads as a single section.
- **Two names, one export form:** different Canvas names can convert to the same value (`Lab A` and `lab-a`), and then share a section in Classroom50.
- **The roster token is a bearer credential:** for 30 minutes, whoever holds it can download the roster, from any browser. Keeping it out of URLs removes the easy ways to pass it on (copied links, history, the downloads list, a shared screen), and a later launch without a staff role revokes it. Tying it to one browser would need a first-party cookie or a sign-in, which the Canvas iframe can't reliably provide.

## Success Criteria

1. A staff launch (course role `Instructor` or `TeachingAssistant`) shows the Course roster section with correct linked and unlinked student counts and a "Download roster (CSV)" form that posts a roster token to `/roster.csv`. A student launch shows none of it and carries no roster token. No URL on either page contains a roster token.
2. `POST /roster.csv` with a staff user's roster token returns `200` with the headers listed above and a CSV whose header is `netid,github_id,username,first_name,last_name,email,section`, holding exactly the course's linked students, sorted by `netid`.
3. The file leaves out unlinked students, staff, observers, and users enrolled only in other courses. A user enrolled in several courses appears only in the files of courses where they're a student.
4. Names: `first_name`/`last_name` come from `givenName`/`familyName` when both are set, and from splitting `users.name` (comma form, last-word form, single word) when either is `null`, and from whichever of `givenName`/`familyName` exists when `users.name` is `null` too. Both are title-cased by the rule above, mixed-case words stay unchanged, and the stored `users` documents are unchanged by an export.
5. CSV encoding: commas, double quotes, CR/LF and non-ASCII text round-trip through a standard CSV parser; `null` profile fields are blank; fields starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`.
6. A student's roster token gets `403` and no CSV. These get `401` with the "This link has expired..." message:
   - a missing, expired, forged or malformed token;
   - a link token instead of a roster token;
   - a roster token sent in the query string instead of the form body;
   - a token for a user, course or enrollment that no longer exists.

   A staff user's token only ever exports the course in that token. A roster token is refused by `/github/start` and `/api/link-status`, and `GET /roster.csv` is a `404`.
7. Demoting a user (a later launch without a staff role) makes their next download `403`, even with a roster token issued while they were staff.
8. A generated file is accepted by Classroom50's web "Upload roster" ("Roster CSV") with every row matched to its GitHub account and nothing blocked (manual check, with a test classroom).
9. In the Rutgers Canvas sandbox, in Chrome and Safari, an instructor downloads the file from inside the iframe (manual check).
10. Logs from export, refusal and launches contain no token, name, email or section name.
11. **Unchanged:** every V1 success criterion still holds; no `github` link is written, changed or cleared by the export; `linkConflicts` is untouched; the launch, GitHub and status routes behave as before for students.
12. `enrollments` has the new `courseId` index (and still the unique `(userId, courseId)` one); `ensureIndexes()` stays idempotent on an existing V1 database. Enrollments without `sections` (from V1 or from installs that haven't been updated) still load, display and export.
13. Coverage: at least 90% lines on `src/roster/**` (added to the `vitest.config.ts` thresholds), plus the existing targets.
14. The README documents the instructor download and Classroom50 upload, the `section` column, updating the tool's configuration in Canvas, and the known limits.
15. `/lti/config.xml` includes the `canvas_course_sections` custom field set to `$Canvas.course.sections`, and still the three V1 fields.
16. A launch with a valid `custom_canvas_course_sections` stores the user's sections on the enrollment (trimmed, de-duplicated, sorted by numeric id), replacing what was stored, including with an empty list. A launch where it's missing, empty, unsubstituted or malformed succeeds and leaves the stored `sections` unchanged; only the malformed case logs a warning.
17. The launch page shows a "Section" row (or "Sections"), after "Course", with the user's stored section names joined with `"; "`, and no such row when none is recorded. This holds for every role.
18. The `section` column has the export form of the student's section (`1` → `section-1`, `Section 1` → `section-1` and `Sections 1-2` → `sections-1-2` with no repeated prefix, `IT 22:544:650:01` → `section-it-22-544-650-01`, accents removed), several sections' export forms joined with `;` (no space) in section-id order without duplicates, or is blank when the student has no recorded sections. The stored `sections` and the launch page keep the names as Canvas sent them.
19. In the Rutgers Canvas sandbox, after the tool's configuration is updated, a student launch records the student's real section, the page shows it, and the downloaded file's `section` column has it. The file uploads to Classroom50's web "Upload roster" (manual check).

## Testing Strategy (delta)

- **Unit (pure):** `csv.ts` (quoting, CRLF, neutralization, empty and `null` fields, non-ASCII); `roles.ts` (staff, student, observer, mixed roles, full URNs and short names); `names.ts` (source selection, comma/last-word/single-word splits, whitespace, title case for lower, upper and mixed-case words, hyphens, apostrophes, accented letters); `rosterCsv` (including the `section` column), `exportSection` (the examples above, a name already starting with `section`, punctuation runs, leading and trailing separators, accents, non-Latin text, a name with no letters or digits, duplicates after conversion) and `rosterFilename`; the roster token key (link and roster tokens don't verify as each other); `parseSections` (valid, empty, not sent, unsubstituted, malformed shapes, the 50-entry cap, string and number ids, duplicates, sorting).
- **Integration (`app.inject()`, `mongodb-memory-server`):** the route's `200`/`401`/`403` cases, cross-course isolation, demotion, response headers, empty course, tokens in the wrong place or of the wrong kind; the launch page for staff and students, with counts, submitting the page's form; index creation on a database that already has V1 indexes; launches that store, replace and keep `sections`, and the Section row; `config.xml` with the new field.
- **Manual:** criteria 8, 9 and 19.

## Boundaries (delta)

- **Always**
  - Decide staff access from the stored enrollment at request time, and export only the token's course.
  - Send the CSV with `no-store` and `no-referrer`, like the HTML pages.
  - Carry the roster token only in a form `POST` body, and issue it only on staff pages.
- **Ask first:** unchanged. Approving this spec approves the `enrollments` `(courseId)` index, the `enrollments.sections` field, the `canvas_course_sections` custom field in `config.xml`, and the `POST /roster.csv` route, and nothing else in the data model or the Canvas configuration.
- **Never**
  - Include unlinked students, staff, or another course's users in an export.
  - Log a roster's contents, names, emails or section names, or a launch's raw sections value.
  - Clear stored `sections` because a launch didn't send them.
  - Put a roster token in a URL, accept it from a query string, or accept a link token for the roster (or a roster token anywhere else).
  - Write to Classroom50, GitHub or Canvas (uploading the file is the instructor's step).

## Out of Scope (Deferred)

- **Link-conflict review UI** (marking conflicts reviewed, notes): its own delta spec, since it's a separate capability with its own data writes.
- An instructor page listing students by name (linked or not) inside Octoroster.
- Refreshing stored GitHub logins after renames (a read of `GET /user/:id`), so `username` stays current for the CLI import.
- A complete roster, and detecting drops, through LTI Names and Roles (needs LTI 1.3; V4 or later).
- Exporting staff with a `role` column.
- Filling in sections of students who haven't launched since the configuration update, through the Canvas API.
- Other formats (XLSX, a UTF-8 BOM for Excel).

## Open Questions

None open.

**Resolved (2026-12-04):** instructors and TAs can export; unlinked students are left out; students only, no staff rows; a `netid` column comes first; when the given or family name is missing, `users.name` is split (changed 2026-12-04 from "both missing"); exported names are title-cased.

**Resolved (2026-12-05):** the download is a form `POST` instead of a `GET` link, so its token never appears in a URL, and it uses a separate roster token instead of the page's link token, so a forwarded GitHub or status link can't download the roster.

**Resolved (2026-12-05, sections):** Canvas sections are part of V2: recorded from `$Canvas.course.sections` at each launch, stored on the enrollment, shown on the user's page and exported as a `section` column. Section names, not SIS ids: stored and shown as Canvas sent them, and exported as lowercase, hyphen-separated pieces with a `section-` prefix that is never repeated (`section-it-22-544-650-01`; `Section 1` → `section-1`; `Sections 1-2` → `sections-1-2`). In the file, several sections are joined with `;` and no space, in section-id order; the launch page joins the names as Canvas sent them with `"; "`. No separate "recorded at" timestamp: `lastLaunchAt` is an upper bound. Staff see no count of students without a recorded section.
