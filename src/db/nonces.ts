import type { Db } from "mongodb";
import { isDuplicateKeyError, type CollectionIndexes } from "./util.js";

export interface NonceDoc {
  consumerKey: string;
  nonce: string;
  createdAt: Date;
}

export const LTI_NONCES = "ltiNonces";

/**
 * Nonces must outlive the launch timestamp window (±5 minutes), so they
 * are kept for 10 minutes. MongoDB's TTL monitor deletes them afterwards.
 */
export const NONCE_TTL_SECONDS = 10 * 60;

export const nonceIndexes: CollectionIndexes = {
  collection: LTI_NONCES,
  indexes: [
    {
      key: { consumerKey: 1, nonce: 1 },
      name: "consumerKey_nonce",
      unique: true,
    },
    {
      key: { createdAt: 1 },
      name: "createdAt_ttl",
      expireAfterSeconds: NONCE_TTL_SECONDS,
    },
  ],
};

/** Returns true for a new nonce, false for a replay. */
export async function recordNonce(
  db: Db,
  consumerKey: string,
  nonce: string,
  now: Date,
): Promise<boolean> {
  try {
    await db
      .collection<NonceDoc>(LTI_NONCES)
      .insertOne({ consumerKey, nonce, createdAt: now });
    return true;
  } catch (err) {
    if (isDuplicateKeyError(err)) return false;
    throw err;
  }
}
