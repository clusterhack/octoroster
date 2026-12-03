import type { Db, ObjectId } from "mongodb";
import type { LaunchCourse } from "../lti/params.js";
import { splitNullable, type CollectionIndexes } from "./util.js";

export interface CourseDoc extends LaunchCourse {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const COURSES = "courses";

export const courseIndexes: CollectionIndexes = {
  collection: COURSES,
  indexes: [
    {
      key: { platformGuid: 1, contextId: 1 },
      name: "platformGuid_contextId",
      unique: true,
    },
  ],
};

/**
 * Creates or updates the course for a launch. Optional fields are updated
 * only when the launch has a value (a null never erases a known value).
 */
export async function upsertCourse(
  db: Db,
  course: LaunchCourse,
  now: Date,
): Promise<CourseDoc> {
  const courses = db.collection<CourseDoc>(COURSES);
  const optional = splitNullable({
    canvasCourseId: course.canvasCourseId,
    title: course.title,
    label: course.label,
  });
  // Concurrent upserts are safe: the filter is an equality match on the
  // unique index, so the server retries a duplicate-key insert itself.
  const doc = await courses.findOneAndUpdate(
    { platformGuid: course.platformGuid, contextId: course.contextId },
    {
      $set: { ...optional.set, updatedAt: now },
      $setOnInsert: { ...optional.setOnInsert, createdAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!doc) throw new Error("courses upsert returned no document");
  return doc;
}
