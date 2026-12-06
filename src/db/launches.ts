import type { Db } from "mongodb";
import type { Launch } from "../lti/params.js";
import { upsertCourse, type CourseDoc } from "./courses.js";
import { upsertEnrollment, type EnrollmentDoc } from "./enrollments.js";
import { upsertUser, type UserDoc } from "./users.js";

export interface LaunchRecords {
  user: UserDoc;
  course: CourseDoc;
  enrollment: EnrollmentDoc;
}

/**
 * Records a launch: user, then course, then enrollment. The user goes first
 * so that an IdentityMismatchError stops the launch before anything else is
 * written.
 */
export async function recordLaunch(
  db: Db,
  launch: Launch,
  now: Date,
): Promise<LaunchRecords> {
  const user = await upsertUser(db, launch.user, now);
  const course = await upsertCourse(db, launch.course, now);
  const enrollment = await upsertEnrollment(
    db,
    user._id,
    course._id,
    {
      roles: launch.roles,
      extRoles: launch.extRoles,
      ...(launch.sections.status === "sent" && {
        sections: launch.sections.sections,
      }),
    },
    now,
  );
  return { user, course, enrollment };
}
