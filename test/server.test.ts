// Starts the server as a real child process to check startup and shutdown
// end to end: exit codes, messages, and that it serves /healthz. Startup
// runs src/server.ts through tsx; shutdown runs the built dist/server.js,
// as both process managers do in production.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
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

function startServer(
  env: Record<string, string>,
  args: string[] = ["--import", "tsx", "src/server.ts"],
): {
  child: ChildProcess;
  output: () => string;
} {
  const child = spawn(
    process.execPath,
    args,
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

/** Polls /healthz until it answers 200 (or gives up after ~10 s). */
async function waitForHealthy(port: number): Promise<number> {
  let status = 0;
  for (let i = 0; i < 100 && status !== 200; i++) {
    status = await fetch(`http://127.0.0.1:${port}/healthz`).then(
      (r) => r.status,
      () => 0,
    );
    if (status !== 200) await new Promise((r) => setTimeout(r, 100));
  }
  return status;
}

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
      expect(await waitForHealthy(port), output()).toBe(200);
    } finally {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  });
});

describe("graceful shutdown of dist/server.js", () => {
  // Built into a cache folder inside the project (so node_modules resolves),
  // leaving the developer's own dist/ alone.
  const outDir = join("node_modules", ".cache", "octoroster-test-dist");

  beforeAll(() => {
    // Start empty, so a file the build no longer produces (or copies) can't
    // linger from an earlier run.
    rmSync(outDir, { recursive: true, force: true });
    execFileSync(
      process.execPath,
      [
        join("node_modules", "typescript", "bin", "tsc"),
        "-p",
        "tsconfig.build.json",
        "--outDir",
        outDir,
      ],
      { stdio: "inherit" },
    );
    execFileSync(
      process.execPath,
      [join("scripts", "copy-assets.mjs"), outDir],
      { stdio: "inherit" },
    );
  });

  // systemd sends SIGTERM; PM2 sends SIGINT.
  it.each(["SIGTERM", "SIGINT"] as const)(
    "exits 0 on %s after closing Fastify, then MongoDB",
    async (signal) => {
      const port = await freePort();
      const { child, output } = startServer(
        {
          ...VALID_ENV,
          MONGODB_URI: `${inject("mongoUri")}octoroster_shutdown_test`,
          PORT: String(port),
        },
        [join(outDir, "server.js")],
      );
      expect(await waitForHealthy(port), output()).toBe(200);

      const started = Date.now();
      child.kill(signal);
      const [code, killedBy] = (await once(child, "exit")) as [
        number | null,
        string | null,
      ];
      // A natural exit (no process.exit) proves nothing was left open,
      // including the MongoDB connection; the safety timer would exit 1.
      expect({ code, killedBy }, output()).toEqual({ code: 0, killedBy: null });
      expect(Date.now() - started).toBeLessThan(5_000);

      const messages = output()
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { msg: string }).msg);
      const order = [
        "shutting down",
        "HTTP server closed",
        "MongoDB connection closed",
      ].map((msg) => messages.indexOf(msg));
      expect(
        order.every((i) => i >= 0),
        messages.join(" | "),
      ).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    },
    30_000,
  );
});
