// Starts src/server.ts as a real child process (via tsx) to check startup
// behavior end to end: exit codes, messages, and that it serves /healthz.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { startMongoServer } from "./helpers/mongo.js";

const VALID_ENV = {
  NODE_ENV: "test",
  PUBLIC_BASE_URL: "https://octoroster.example.edu",
  LTI_CONSUMER_KEY: "key",
  LTI_SHARED_SECRET: "lti-secret",
  GITHUB_CLIENT_ID: "client-id",
  GITHUB_CLIENT_SECRET: "client-secret",
  TOKEN_SECRET: Buffer.alloc(32, 7).toString("base64"),
};

function startServer(env: Record<string, string>): {
  child: ChildProcess;
  output: () => string;
} {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/server.ts"],
    // Only PATH from the parent: no stray settings from the developer's env.
    { env: { PATH: process.env.PATH ?? "", ...env }, stdio: "pipe" },
  );
  let out = "";
  child.stdout?.on("data", (d: Buffer) => (out += d.toString("utf8")));
  child.stderr?.on("data", (d: Buffer) => (out += d.toString("utf8")));
  return { child, output: () => out };
}

async function runToExit(
  env: Record<string, string>,
): Promise<{ code: number | null; output: string }> {
  const { child, output } = startServer(env);
  const [code] = (await once(child, "exit")) as [number | null];
  return { code, output: output() };
}

async function freePort(): Promise<number> {
  const srv = createServer();
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const { port } = srv.address() as { port: number };
  srv.close();
  await once(srv, "close");
  return port;
}

describe("server startup failures", () => {
  it("exits 1 with every config problem and no values", async () => {
    const { code, output } = await runToExit({
      ...VALID_ENV,
      MONGODB_URI: "http://u:leaky-pw@db.example/x",
      LTI_SHARED_SECRET: "",
    });
    expect(code).toBe(1);
    expect(output).toContain("Invalid configuration");
    expect(output).toContain("MONGODB_URI");
    expect(output).toContain("LTI_SHARED_SECRET");
    expect(output).not.toContain("leaky-pw");
  });

  describe("with access control on", () => {
    let authServer: MongoMemoryServer;

    beforeAll(async () => {
      authServer = await startMongoServer({
        auth: { user: "root", password: "right-pw" },
      });
    });

    afterAll(async () => {
      await authServer.stop();
    });

    it("exits 1 on bad credentials without the URI or password", async () => {
      const hostPort = authServer.getUri().replace(/^mongodb:\/\/|\/$/g, "");
      const uri = `mongodb://root:wrong-pw-hunter2@${hostPort}/octoroster?authSource=admin`;
      const { code, output } = await runToExit({
        ...VALID_ENV,
        MONGODB_URI: uri,
      });
      expect(code).toBe(1);
      expect(output).toContain("MongoDB authentication failed");
      expect(output).not.toContain("wrong-pw-hunter2");
      expect(output).not.toContain(uri);
    });
  });

  it("exits 1 when MongoDB is unreachable, without the URI", async () => {
    const uri =
      "mongodb://u:unreachable-pw@127.0.0.1:1/octoroster?serverSelectionTimeoutMS=300";
    const { code, output } = await runToExit({
      ...VALID_ENV,
      MONGODB_URI: uri,
    });
    expect(code).toBe(1);
    expect(output).toContain("MongoDB unreachable");
    expect(output).not.toContain("unreachable-pw");
  });
});

describe("server startup success", () => {
  it("listens on PORT and serves /healthz", async () => {
    const port = await freePort();
    const mongoUri = `${inject("mongoUri")}octoroster_server_test`;
    const { child, output } = startServer({
      ...VALID_ENV,
      MONGODB_URI: mongoUri,
      PORT: String(port),
    });
    try {
      let status = 0;
      for (let i = 0; i < 100 && status !== 200; i++) {
        status = await fetch(`http://127.0.0.1:${port}/healthz`).then(
          (r) => r.status,
          () => 0,
        );
        if (status !== 200) await new Promise((r) => setTimeout(r, 100));
      }
      expect(status, output()).toBe(200);
    } finally {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  });
});
