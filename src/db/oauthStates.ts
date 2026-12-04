import { randomBytes } from "node:crypto";
import type { Db, ObjectId } from "mongodb";
import { createPkcePair } from "../github/oauth.js";
import type { CollectionIndexes } from "./util.js";

/**
 * One GitHub sign-in in progress: the OAuth `state` sent to GitHub, the
 * PKCE verifier (never leaves the server except in the token exchange),
 * and who started it. Single use; expires after 10 minutes.
 */
export interface OAuthStateDoc {
  state: string;
  codeVerifier: string;
  userId: ObjectId;
  courseId: ObjectId;
  createdAt: Date;
}

export const OAUTH_STATES = "oauthStates";

/** Long enough to sign in to GitHub, short enough to limit a stolen state. */
export const OAUTH_STATE_TTL_SECONDS = 10 * 60;

export const oauthStateIndexes: CollectionIndexes = {
  collection: OAUTH_STATES,
  indexes: [
    { key: { state: 1 }, name: "state", unique: true },
    {
      key: { createdAt: 1 },
      name: "createdAt_ttl",
      expireAfterSeconds: OAUTH_STATE_TTL_SECONDS,
    },
  ],
};

export interface NewOAuthState {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
}

export async function createOAuthState(
  db: Db,
  owner: { userId: ObjectId; courseId: ObjectId },
  now: Date,
): Promise<NewOAuthState> {
  const state = randomBytes(32).toString("base64url");
  const { verifier, challenge } = createPkcePair();
  await db.collection<OAuthStateDoc>(OAUTH_STATES).insertOne({
    state,
    codeVerifier: verifier,
    userId: owner.userId,
    courseId: owner.courseId,
    createdAt: now,
  });
  return { state, codeVerifier: verifier, codeChallenge: challenge };
}

/**
 * Atomically finds and deletes a state, so it works once. Returns null for
 * an unknown, used or expired state. The age check covers the gap before
 * MongoDB's TTL monitor (which runs about once a minute) deletes it.
 */
export async function consumeOAuthState(
  db: Db,
  state: string,
  now: Date,
): Promise<OAuthStateDoc | null> {
  const oldest = new Date(now.getTime() - OAUTH_STATE_TTL_SECONDS * 1000);
  return db
    .collection<OAuthStateDoc>(OAUTH_STATES)
    .findOneAndDelete({ state, createdAt: { $gt: oldest } });
}
