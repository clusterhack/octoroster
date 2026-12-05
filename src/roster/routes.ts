// POST /roster.csv: the course's roster for course staff, as a CSV download.
//
// The launch page of instructors and TAs has a form that posts a roster
// token (roster/token.ts) here and opens the result in a new tab. The token
// travels only in the form body, so it never appears in a URL, and it only
// says who is asking and for which course: whether they are staff is read
// from their stored enrollment on every request, so a later launch without
// a staff role takes the download away at once.

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppDeps } from "../app.js";
import { COURSES, type CourseDoc } from "../db/courses.js";
import { ENROLLMENTS, type EnrollmentDoc } from "../db/enrollments.js";
import { tokenHolder } from "../lib/linkToken.js";
import { isCourseStaff } from "../lti/roles.js";
import { errorPage } from "../views/error.js";
import { LINK_EXPIRED } from "../views/launch.js";
import { sendPage } from "../views/layout.js";
import { loadRoster, rosterCsv, rosterFilename } from "./export.js";
import { rosterTokenKey } from "./token.js";

export const MESSAGES = {
  linkExpired: LINK_EXPIRED,
  staffOnly: "Only course staff (instructors and TAs) can download the roster.",
} as const;

/** `t` from a form-encoded body; never from the query string. */
function postedToken(request: FastifyRequest): string | null {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.startsWith("application/x-www-form-urlencoded")) {
    return null;
  }
  // @fastify/formbody: repeated keys become arrays, which count as absent.
  const value = (request.body as Record<string, unknown> | undefined)?.t;
  return typeof value === "string" && value !== "" ? value : null;
}

export function registerRosterRoutes(
  app: FastifyInstance,
  deps: AppDeps,
): void {
  const now = deps.now ?? (() => new Date());
  const key = rosterTokenKey(deps.config.tokenSecret);
  // Looked up per request: registering routes never touches the database.
  const courses = () => deps.db.collection<CourseDoc>(COURSES);
  const enrollments = () => deps.db.collection<EnrollmentDoc>(ENROLLMENTS);

  app.post("/roster.csv", async (request, reply) => {
    const expired = (reason: string) => {
      request.log.info({ reason }, "roster: link expired");
      return sendPage(
        reply,
        401,
        errorPage("Link expired", MESSAGES.linkExpired),
      );
    };

    const at = now();
    const holder = await tokenHolder(deps.db, key, postedToken(request), at);
    if ("refused" in holder) return expired(holder.refused);
    const userId = holder.user._id;
    const { courseId } = holder;

    const [course, enrollment] = await Promise.all([
      courses().findOne({ _id: courseId }),
      enrollments().findOne({ userId, courseId }),
    ]);
    if (!course) return expired("unknown-course");
    if (!enrollment) return expired("not-enrolled");
    if (!isCourseStaff(enrollment.roles)) {
      request.log.info({ userId, courseId }, "roster: refused");
      return sendPage(
        reply,
        403,
        errorPage("Course staff only", MESSAGES.staffOnly),
      );
    }

    const students = await loadRoster(deps.db, courseId);
    request.log.info(
      { userId, courseId, rows: students.length },
      "roster: exported",
    );
    return reply
      .code(200)
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="${rosterFilename(course, at)}"`,
      )
      .header("cache-control", "no-store")
      .header("referrer-policy", "no-referrer")
      .header("x-content-type-options", "nosniff")
      .send(rosterCsv(students));
  });
}
