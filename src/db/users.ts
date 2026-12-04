import type { Collection, Db, ObjectId } from "mongodb";
import type { GithubUser } from "../github/oauth.js";
import type { LaunchUser } from "../lti/params.js";
import {
  duplicateKeyFields,
  isDuplicateKeyError,
  splitNullable,
  type CollectionIndexes,
} from "./util.js";

export interface GithubLink {
  id: number;
  login: string;
  linkedAt: Date;
}

export interface UserDoc extends LaunchUser {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  /** Absent until linked; written only by a conditional update. */
  github?: GithubLink;
}

export const USERS = "users";

export const userIndexes: CollectionIndexes = {
  collection: USERS,
  indexes: [
    // The key: users are looked up and upserted by NetID.
    {
      key: { platformGuid: 1, canvasLoginId: 1 },
      name: "platformGuid_canvasLoginId",
      unique: true,
    },
    // These two catch identity mismatches (docs/SPEC.md, Data Model).
    {
      key: { platformGuid: 1, ltiUserId: 1 },
      name: "platformGuid_ltiUserId",
      unique: true,
    },
    {
      key: { platformGuid: 1, canvasUserId: 1 },
      name: "platformGuid_canvasUserId",
      unique: true,
    },
    // No shared GitHub accounts: one user per GitHub id per platform.
    // Partial, so the many unlinked users don't collide on a missing id.
    {
      key: { platformGuid: 1, "github.id": 1 },
      name: "platformGuid_githubId",
      unique: true,
      partialFilterExpression: { "github.id": { $exists: true } },
    },
  ],
};

export type IdentityField = "canvasLoginId" | "ltiUserId" | "canvasUserId";

/**
 * A launch whose ids clash with an existing user's (e.g. same NetID with a
 * different LTI user_id, or a renamed NetID). Nothing was written.
 */
export class IdentityMismatchError extends Error {
  readonly field: IdentityField;

  constructor(field: IdentityField) {
    super(`Launch identity clashes with an existing user on ${field}`);
    this.name = "IdentityMismatchError";
    this.field = field;
  }
}

function clashField(fields: string[]): IdentityField {
  if (fields.includes("ltiUserId")) return "ltiUserId";
  if (fields.includes("canvasUserId")) return "canvasUserId";
  return "canvasLoginId";
}

/**
 * Creates or updates the user for a launch, matching on the platform and all
 * three ids. A profile field is updated only when the launch has a value for
 * it (a null never erases a known value); `github` is never touched. Throws IdentityMismatchError, writing nothing, when any id
 * belongs to a different user.
 */
export async function upsertUser(
  db: Db,
  user: LaunchUser,
  now: Date,
): Promise<UserDoc> {
  const users = db.collection<UserDoc>(USERS);
  const identity = {
    platformGuid: user.platformGuid,
    canvasLoginId: user.canvasLoginId,
    ltiUserId: user.ltiUserId,
    canvasUserId: user.canvasUserId,
  };
  const profile = splitNullable({
    name: user.name,
    givenName: user.givenName,
    familyName: user.familyName,
    email: user.email,
    sourcedId: user.sourcedId,
  });
  const upsert = async () => {
    const doc = await users.findOneAndUpdate(
      identity,
      {
        // Non-null profile values win; nulls never erase a known value.
        $set: { ...profile.set, updatedAt: now },
        // The identity fields come from the equality filter on insert.
        $setOnInsert: { ...profile.setOnInsert, createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
    if (!doc) throw new Error("users upsert returned no document");
    return doc;
  };

  try {
    return await upsert();
  } catch (err) {
    // Concurrent first launches by the same user never surface here: the
    // server retries an upsert that hits a duplicate key when the filter is
    // an equality match on all of that unique index's fields (MongoDB 4.2+),
    // which holds for every users index. So a duplicate key reaching us is a
    // real clash with a different user.
    if (!isDuplicateKeyError(err)) throw err;
    throw new IdentityMismatchError(clashField(duplicateKeyFields(err)));
  }
}

export type LinkResult =
  | { status: "linked"; github: GithubLink }
  /** The user already had a link; it was left unchanged. */
  | { status: "already-linked"; github: GithubLink }
  /** Another user on the platform has this GitHub account; nothing changed. */
  | { status: "conflict"; platformGuid: string; existingUserId: ObjectId }
  | { status: "unknown-user" };

/**
 * Links a GitHub account to a user who has none. This is the only code
 * that writes `github`, and it never overwrites or clears a link: the
 * update only matches while `github` is absent, so of two racing
 * callbacks for one user exactly one wins. The unique
 * (platformGuid, github.id) index makes the same true across users: of
 * two users racing for one GitHub account, one links and the other gets
 * a conflict.
 */
export async function linkGithub(
  db: Db,
  userId: ObjectId,
  account: GithubUser,
  now: Date,
): Promise<LinkResult> {
  const users = db.collection<UserDoc>(USERS);
  const github: GithubLink = {
    id: account.id,
    login: account.login,
    linkedAt: now,
  };

  let linked: UserDoc | null;
  try {
    linked = await users.findOneAndUpdate(
      { _id: userId, github: { $exists: false } },
      { $set: { github, updatedAt: now } },
      { returnDocument: "after" },
    );
  } catch (err) {
    if (
      !isDuplicateKeyError(err) ||
      !duplicateKeyFields(err).includes("github.id")
    ) {
      throw err;
    }
    return conflictWith(users, userId, account.id);
  }
  if (linked?.github) return { status: "linked", github: linked.github };

  const existing = await users.findOne(
    { _id: userId },
    { projection: { github: 1 } },
  );
  if (!existing) return { status: "unknown-user" };
  if (!existing.github) {
    // Unreachable: the update only fails to match when github exists.
    throw new Error("linkGithub: user has no link but the update missed");
  }
  return { status: "already-linked", github: existing.github };
}

/** After a duplicate-key error on github.id: who owns the account. */
async function conflictWith(
  users: Collection<UserDoc>,
  userId: ObjectId,
  githubId: number,
): Promise<LinkResult> {
  const me = await users.findOne(
    { _id: userId },
    { projection: { platformGuid: 1 } },
  );
  if (!me) return { status: "unknown-user" };
  const owner = await users.findOne(
    { platformGuid: me.platformGuid, "github.id": githubId },
    { projection: { _id: 1 } },
  );
  if (!owner) {
    // Only if the owner was unlinked by hand between the two queries; a
    // retry from the user then succeeds.
    throw new Error("linkGithub: GitHub account conflict without an owner");
  }
  return {
    status: "conflict",
    platformGuid: me.platformGuid,
    existingUserId: owner._id,
  };
}
