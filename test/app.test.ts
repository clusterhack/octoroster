import { Writable } from "node:stream";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { testConfig } from "./helpers/config.js";
import { createTestDb, type TestDb } from "./helpers/db.js";

const config = testConfig();

/** Collects everything the app logs, one JSON line per entry. */
function logCapture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
      done();
    },
  });
  return { stream, text: () => lines.join("\n") };
}

describe("GET /healthz", () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.cleanup();
  });

  it("returns 200 when MongoDB answers a ping", async () => {
    const app = buildApp({ db: testDb.db, config, logger: false });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
    await app.close();
  });

  it("returns 503 without error details when the ping fails", async () => {
    const brokenDb = {
      command: () =>
        Promise.reject(new Error("connection to 10.1.2.3:27017 closed")),
    } as unknown as Db;
    const logs = logCapture();
    const app = buildApp({
      db: brokenDb,
      config,
      logger: { stream: logs.stream },
    });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "unavailable" });
    expect(res.body).not.toContain("10.1.2.3");
    expect(logs.text()).toContain("MongoDB ping failed");
    expect(logs.text()).not.toContain("10.1.2.3");
    await app.close();
  });
});

describe("request logging", () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.cleanup();
  });

  it("logs request paths without query strings", async () => {
    const logs = logCapture();
    const app = buildApp({
      db: testDb.db,
      config,
      logger: { stream: logs.stream },
    });
    const res = await app.inject({
      method: "GET",
      url: "/healthz?t=secret-token-123&code=gh-code-456",
    });
    expect(res.statusCode).toBe(200);
    const text = logs.text();
    expect(text).toContain('"url":"/healthz"');
    expect(text).not.toContain("secret-token-123");
    expect(text).not.toContain("gh-code-456");
    expect(text).not.toContain("?");
    await app.close();
  });

  it("does not log the query string of unknown routes", async () => {
    const logs = logCapture();
    const app = buildApp({
      db: testDb.db,
      config,
      logger: { stream: logs.stream },
    });
    const res = await app.inject({
      method: "GET",
      url: "/no-such-route?state=secret-state-789",
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("secret-state-789");
    const text = logs.text();
    expect(text).toContain('"url":"/no-such-route"');
    expect(text).not.toContain("secret-state-789");
    await app.close();
  });
});

describe("closing the app (what SIGTERM and SIGINT do)", () => {
  it("lets an in-flight request finish, then stops accepting new ones", async () => {
    const app = buildApp({ db: {} as Db, config, logger: false });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrived = () => {};
    const inFlight = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    // A test-only route that answers when the test says so.
    app.get("/test/slow", async () => {
      arrived();
      await held;
      return { done: true };
    });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });

    const response = fetch(`${address}/test/slow`);
    await inFlight;
    const closed = app.close();
    release();

    const res = await response;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: true });
    await closed;
    await expect(fetch(`${address}/test/slow`)).rejects.toThrow();
  });
});
