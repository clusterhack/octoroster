// The user and course a launch page's token names. Used by every route the
// page leads to: the GitHub tab and the status check (the link token, from
// `?t=`) and the roster download (the roster token, from a form body). The
// token only identifies; each route decides what that user may do.

import type { FastifyRequest } from "fastify";
import { ObjectId, type Db } from "mongodb";
import { USERS, type UserDoc } from "../db/users.js";
import { verifyToken } from "./token.js";

const OBJECT_ID = /^[0-9a-f]{24}$/;

/** A single string query parameter (repeated or missing counts as absent). */
export function queryParam(
  request: FastifyRequest,
  name: string,
): string | null {
  const value = (request.query as Record<string, unknown>)[name];
  return typeof value === "string" && value !== "" ? value : null;
}

export type TokenHolder =
  | { user: UserDoc; courseId: ObjectId }
  | { refused: "invalid-token" | "unknown-user" };

/** The user (and course) `token`, verified under `key`, was issued for. */
export async function tokenHolder(
  db: Db,
  key: Buffer,
  token: string | null,
  at: Date,
): Promise<TokenHolder> {
  const payload = verifyToken(key, token ?? "", { now: () => at.getTime() });
  if (
    !payload ||
    !OBJECT_ID.test(payload.userId) ||
    !OBJECT_ID.test(payload.courseId)
  ) {
    return { refused: "invalid-token" };
  }
  const user = await db
    .collection<UserDoc>(USERS)
    .findOne({ _id: new ObjectId(payload.userId) });
  if (!user) return { refused: "unknown-user" };
  return { user, courseId: new ObjectId(payload.courseId) };
}
