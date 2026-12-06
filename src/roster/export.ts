// The roster export: a course's students with a linked GitHub account, as
// a Classroom50-ready CSV. Students are picked out with isStudent(), the
// same rule the launch page's counts use, so the counts match the file.
// Each row's section comes from the student's enrollment in this course.

import type { Db, ObjectId } from "mongodb";
import type { CourseDoc } from "../db/courses.js";
import { ENROLLMENTS, type EnrollmentDoc } from "../db/enrollments.js";
import { USERS, type GithubLink, type UserDoc } from "../db/users.js";
import { toCsv } from "../lib/csv.js";
import type { CourseSection } from "../lti/params.js";
import { isStudent } from "../lti/roles.js";
import { exportNames } from "./names.js";

/**
 * Classroom50 reads github_id, username, first_name, last_name, email and
 * section.
 */
export const ROSTER_HEADER = [
  "netid",
  "github_id",
  "username",
  "first_name",
  "last_name",
  "email",
  "section",
] as const;

/** The user fields the export reads, plus this course's sections. */
type StudentFields = Pick<
  UserDoc,
  "canvasLoginId" | "name" | "givenName" | "familyName" | "email" | "github"
> & { sections?: CourseSection[] };

export type RosterStudent = StudentFields & { github: GithubLink };

export interface RosterCounts {
  linked: number;
  unlinked: number;
}

function isLinked(user: StudentFields): user is RosterStudent {
  return user.github !== undefined;
}

/** Code-unit order, so the file is the same on every machine. */
function byNetid(a: StudentFields, b: StudentFields): number {
  if (a.canvasLoginId < b.canvasLoginId) return -1;
  return a.canvasLoginId > b.canvasLoginId ? 1 : 0;
}

/**
 * The course's students (by their latest launch's roles), linked or not,
 * each with their sections in this course.
 */
async function courseStudents(
  db: Db,
  courseId: ObjectId,
): Promise<StudentFields[]> {
  const enrollments = await db
    .collection<EnrollmentDoc>(ENROLLMENTS)
    .find({ courseId }, { projection: { userId: 1, roles: 1, sections: 1 } })
    .toArray();
  const enrolled = enrollments.filter((e) => isStudent(e.roles));
  if (enrolled.length === 0) return [];
  // Sections come from this course's enrollment, never another course's.
  const sections = new Map(
    enrolled.map((e) => [e.userId.toHexString(), e.sections]),
  );
  const students = await db
    .collection<UserDoc>(USERS)
    .find<Omit<StudentFields, "sections"> & { _id: ObjectId }>(
      { _id: { $in: enrolled.map((e) => e.userId) } },
      {
        projection: {
          _id: 1,
          canvasLoginId: 1,
          name: 1,
          givenName: 1,
          familyName: 1,
          email: 1,
          github: 1,
        },
      },
    )
    .toArray();
  return students.map(({ _id, ...student }) => {
    const own = sections.get(_id.toHexString());
    return own === undefined ? student : { ...student, sections: own };
  });
}

/** The course's students with a GitHub link, sorted by NetID. */
export async function loadRoster(
  db: Db,
  courseId: ObjectId,
): Promise<RosterStudent[]> {
  return (await courseStudents(db, courseId)).filter(isLinked).sort(byNetid);
}

/** How many of the course's students have and haven't linked GitHub. */
export async function rosterCounts(
  db: Db,
  courseId: ObjectId,
): Promise<RosterCounts> {
  const students = await courseStudents(db, courseId);
  const linked = students.filter(isLinked).length;
  return { linked, unlinked: students.length - linked };
}

/**
 * A section name's export form: accents removed (NFKD, then combining marks
 * dropped), lowercased, split on runs of anything but a-z and 0-9, joined
 * with "-", and prefixed "section-" unless it already starts with
 * "section" or "sections" ("IT 22:544:650:01" → "section-it-22-544-650-01",
 * "Section 1" → "section-1"). Null when no letters or digits are left.
 */
function sectionSlug(name: string): string | null {
  const pieces = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((piece) => piece !== "");
  if (pieces.length === 0) return null;
  const prefixed = pieces[0] === "section" || pieces[0] === "sections";
  return (prefixed ? pieces : ["section", ...pieces]).join("-");
}

/**
 * The `section` cell: each section's export form, in the stored
 * (section-id) order, without duplicates, joined with ";" and no space.
 * Null when there is nothing to export.
 */
export function exportSection(
  sections: readonly CourseSection[] | undefined,
): string | null {
  const slugs = new Set(
    (sections ?? [])
      .map((s) => sectionSlug(s.name))
      .filter((slug) => slug !== null),
  );
  return slugs.size > 0 ? [...slugs].join(";") : null;
}

/** The CSV text for the students, in the order given. */
export function rosterCsv(students: readonly RosterStudent[]): string {
  return toCsv(
    ROSTER_HEADER,
    students.map((s) => {
      const { first, last } = exportNames(s);
      return [
        s.canvasLoginId,
        s.github.id,
        s.github.login,
        first,
        last,
        s.email,
        exportSection(s.sections),
      ];
    }),
  );
}

/** "octoroster-<Canvas course id>-<UTC date>.csv". */
export function rosterFilename(
  course: Pick<CourseDoc, "canvasCourseId">,
  now: Date,
): string {
  const date = now.toISOString().slice(0, 10);
  return `octoroster-${course.canvasCourseId ?? "roster"}-${date}.csv`;
}
