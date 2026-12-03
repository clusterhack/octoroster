import type { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MongoConnectError,
  connectMongo,
  ensureIndexes,
} from "../../src/db/client.js";
import { createTestDb, type TestDb } from "../helpers/db.js";
import { startMongoServer } from "../helpers/mongo.js";

const ROOT = { user: "root", password: "root-pw-for-tests" };

describe("connectMongo", () => {
  let authServer: MongoMemoryServer;

  beforeAll(async () => {
    authServer = await startMongoServer({ auth: ROOT });
  });

  afterAll(async () => {
    await authServer.stop();
  });

  // getUri() returns mongodb://127.0.0.1:<port>/ (no credentials).
  const authUri = (user: string, password: string, dbName: string) => {
    const base = authServer.getUri().replace("mongodb://", "");
    return `mongodb://${user}:${encodeURIComponent(password)}@${base}${dbName}?authSource=admin`;
  };

  it("connects and uses the database named in the URI", async () => {
    const { client, db } = await connectMongo(
      authUri(ROOT.user, ROOT.password, "octoroster_t"),
    );
    try {
      expect(db.databaseName).toBe("octoroster_t");
      await expect(db.command({ ping: 1 })).resolves.toMatchObject({ ok: 1 });
    } finally {
      await client.close();
    }
  });

  it("reports an authentication failure without the URI or password", async () => {
    const password = "wrong-pw-hunter2";
    const uri = authUri(ROOT.user, password, "octoroster_t");
    const err = await connectMongo(uri).then(
      () => {
        throw new Error("expected connectMongo to fail");
      },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(MongoConnectError);
    const { message } = err as MongoConnectError;
    expect(message).toMatch(/^MongoDB authentication failed \(/);
    expect(message).not.toContain(password);
    expect(message).not.toContain(uri);
    expect((err as MongoConnectError).cause).toBeUndefined();
  });

  it("reports an unreachable server without the URI or password", async () => {
    // Port 1 is never a MongoDB server; keep server selection short.
    const uri =
      "mongodb://u:unreachable-pw@127.0.0.1:1/octoroster?serverSelectionTimeoutMS=300";
    const err = await connectMongo(uri).then(
      () => {
        throw new Error("expected connectMongo to fail");
      },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(MongoConnectError);
    const { message } = err as MongoConnectError;
    expect(message).toMatch(/^MongoDB unreachable \(/);
    expect(message).not.toContain("unreachable-pw");
    expect(message).not.toContain(uri);
  });
});

describe("ensureIndexes", () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.cleanup();
  });

  it("can run repeatedly on the same database", async () => {
    await expect(ensureIndexes(testDb.db)).resolves.toBeUndefined();
    await expect(ensureIndexes(testDb.db)).resolves.toBeUndefined();
  });
});
