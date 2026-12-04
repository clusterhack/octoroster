import type { Db, ObjectId } from "mongodb";
import type { CollectionIndexes } from "./util.js";

/**
 * A refused attempt to link a GitHub account that another user on the same
 * platform already has. Append-only in V1: records are never updated or
 * deleted by the app (the `reviewed*` fields and `note` are reserved for
 * the instructor review UI).
 */
export interface LinkConflictDoc {
  _id: ObjectId;
  platformGuid: string;
  github: { id: number; login: string };
  attemptedByUserId: ObjectId;
  attemptedFromCourseId: ObjectId;
  existingUserId: ObjectId;
  attemptedAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const LINK_CONFLICTS = "linkConflicts";

export const linkConflictIndexes: CollectionIndexes = {
  collection: LINK_CONFLICTS,
  indexes: [
    // A course's conflicts, newest last.
    {
      key: { attemptedFromCourseId: 1, attemptedAt: 1 },
      name: "attemptedFromCourseId_attemptedAt",
    },
    // Conflicts involving an existing owner (joined through enrollments).
    { key: { existingUserId: 1 }, name: "existingUserId" },
  ],
};

export async function recordLinkConflict(
  db: Db,
  conflict: {
    platformGuid: string;
    github: { id: number; login: string };
    attemptedByUserId: ObjectId;
    attemptedFromCourseId: ObjectId;
    existingUserId: ObjectId;
  },
  now: Date,
): Promise<void> {
  await db.collection<Omit<LinkConflictDoc, "_id">>(LINK_CONFLICTS).insertOne({
    platformGuid: conflict.platformGuid,
    github: { id: conflict.github.id, login: conflict.github.login },
    attemptedByUserId: conflict.attemptedByUserId,
    attemptedFromCourseId: conflict.attemptedFromCourseId,
    existingUserId: conflict.existingUserId,
    attemptedAt: now,
    reviewedAt: null,
    reviewedBy: null,
    note: null,
    createdAt: now,
    updatedAt: now,
  });
}
