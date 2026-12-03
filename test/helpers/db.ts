import { randomUUID } from "node:crypto";
import { MongoClient, type Db } from "mongodb";
import { inject } from "vitest";
import { ensureIndexes } from "../../src/db/client.js";

export interface TestDb {
  client: MongoClient;
  db: Db;
  /** Drops the database and closes the client. */
  cleanup(): Promise<void>;
}

/**
 * Connects to the run-wide in-memory MongoDB and returns a fresh, uniquely
 * named database with production indexes applied.
 */
export async function createTestDb(): Promise<TestDb> {
  const client = await MongoClient.connect(inject("mongoUri"));
  const db = client.db(`test_${randomUUID().replaceAll("-", "")}`);
  await ensureIndexes(db);
  return {
    client,
    db,
    async cleanup() {
      await db.dropDatabase();
      await client.close();
    },
  };
}
