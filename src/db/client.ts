import {
  MongoClient,
  MongoNetworkError,
  MongoServerError,
  MongoServerSelectionError,
  type Db,
} from "mongodb";
import type { CollectionIndexes } from "./util.js";
import { courseIndexes } from "./courses.js";
import { enrollmentIndexes } from "./enrollments.js";
import { linkConflictIndexes } from "./linkConflicts.js";
import { nonceIndexes } from "./nonces.js";
import { oauthStateIndexes } from "./oauthStates.js";
import { userIndexes } from "./users.js";

/**
 * A MongoDB connection failure, safe to log: the message carries only a
 * summary plus the driver error's name and code, never the original message
 * (which may include hosts) and never the URI or its credentials.
 */
export class MongoConnectError extends Error {
  constructor(summary: string) {
    super(summary);
    this.name = "MongoConnectError";
  }
}

const AUTHENTICATION_FAILED = 18;

export async function connectMongo(
  uri: string,
): Promise<{ client: MongoClient; db: Db }> {
  const client = new MongoClient(uri);
  try {
    await client.connect();
  } catch (err) {
    await client.close().catch(() => undefined);
    throw new MongoConnectError(describeConnectError(err));
  }
  // With no argument, db() uses the database named in the URI.
  return { client, db: client.db() };
}

function describeConnectError(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  const code =
    err instanceof MongoServerError && err.code !== undefined
      ? `, code ${String(err.code)}`
      : "";
  const detail = `(${name}${code})`;

  if (err instanceof MongoServerError && err.code === AUTHENTICATION_FAILED) {
    return `MongoDB authentication failed ${detail}`;
  }
  if (
    err instanceof MongoServerSelectionError ||
    err instanceof MongoNetworkError
  ) {
    return `MongoDB unreachable ${detail}`;
  }
  return `MongoDB connection failed ${detail}`;
}

/**
 * Index definitions per collection, declared next to each collection's
 * code. The spec's Data Model section is the source of truth.
 */
const INDEXES: readonly CollectionIndexes[] = [
  userIndexes,
  courseIndexes,
  enrollmentIndexes,
  nonceIndexes,
  oauthStateIndexes,
  linkConflictIndexes,
];

/** Creates all indexes. Safe to run on every startup (idempotent). */
export async function ensureIndexes(db: Db): Promise<void> {
  for (const { collection, indexes } of INDEXES) {
    if (indexes.length > 0) {
      await db.collection(collection).createIndexes(indexes);
    }
  }
}
