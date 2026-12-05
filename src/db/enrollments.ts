import type { Db, ObjectId } from "mongodb";
import type { CollectionIndexes } from "./util.js";

export interface EnrollmentDoc {
  _id: ObjectId;
  userId: ObjectId;
  courseId: ObjectId;
  /** Course roles (LTI `roles`), shown on the page and used for rosters. */
  roles: string[];
  /** Canvas `ext_roles` as sent, including institution and system roles. */
  extRoles: string[];
  lastLaunchAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const ENROLLMENTS = "enrollments";

export const enrollmentIndexes: CollectionIndexes = {
  collection: ENROLLMENTS,
  indexes: [
    { key: { userId: 1, courseId: 1 }, name: "userId_courseId", unique: true },
    // A course's enrollments, for the roster export and its counts.
    { key: { courseId: 1 }, name: "courseId" },
  ],
};

/** Records that a user launched from a course; roles refresh every launch. */
export async function upsertEnrollment(
  db: Db,
  userId: ObjectId,
  courseId: ObjectId,
  { roles, extRoles }: { roles: string[]; extRoles: string[] },
  now: Date,
): Promise<EnrollmentDoc> {
  const enrollments = db.collection<EnrollmentDoc>(ENROLLMENTS);
  // Concurrent upserts are safe: the filter is an equality match on the
  // unique index, so the server retries a duplicate-key insert itself.
  const doc = await enrollments.findOneAndUpdate(
    { userId, courseId },
    {
      $set: { roles, extRoles, lastLaunchAt: now, updatedAt: now },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!doc) throw new Error("enrollments upsert returned no document");
  return doc;
}
