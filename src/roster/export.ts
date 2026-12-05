// The roster export: a course's students with a linked GitHub account, as
// a Classroom50-ready CSV. Students are picked out with isStudent(), the
// same rule the launch page's counts use, so the counts match the file.

import type { Db, ObjectId } from "mongodb";
import type { CourseDoc } from "../db/courses.js";
import { ENROLLMENTS, type EnrollmentDoc } from "../db/enrollments.js";
import { USERS, type GithubLink, type UserDoc } from "../db/users.js";
import { toCsv } from "../lib/csv.js";
import { isStudent } from "../lti/roles.js";
import { exportNames } from "./names.js";

/** Classroom50 reads github_id, username, first_name, last_name and email. */
export const ROSTER_HEADER = [
  "netid",
  "github_id",
  "username",
  "first_name",
  "last_name",
  "email",
] as const;

/** The user fields the export reads. */
type StudentFields = Pick<
  UserDoc,
  "canvasLoginId" | "name" | "givenName" | "familyName" | "email" | "github"
>;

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

/** The course's students (by their latest launch's roles), linked or not. */
async function courseStudents(
  db: Db,
  courseId: ObjectId,
): Promise<StudentFields[]> {
  const enrollments = await db
    .collection<EnrollmentDoc>(ENROLLMENTS)
    .find({ courseId }, { projection: { userId: 1, roles: 1 } })
    .toArray();
  const ids = enrollments
    .filter((e) => isStudent(e.roles))
    .map((e) => e.userId);
  if (ids.length === 0) return [];
  return db
    .collection<UserDoc>(USERS)
    .find<StudentFields>(
      { _id: { $in: ids } },
      {
        projection: {
          _id: 0,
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
