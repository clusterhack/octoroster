// Entry point: load config, connect to MongoDB, ensure indexes, listen.
import type { FastifyInstance } from "fastify";
import type { MongoClient } from "mongodb";
import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { MongoConnectError, connectMongo, ensureIndexes } from "./db/client.js";

// Only Nginx on the same host talks to the app.
const HOST = "127.0.0.1";

/**
 * Longest a graceful shutdown may take before the process exits 1 anyway.
 * The process managers' stop timeouts (deploy/) must be longer than this.
 */
export const SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * On SIGTERM (systemd) or SIGINT (PM2, Ctrl-C): stop accepting requests,
 * let in-flight ones finish, then close MongoDB. The process then exits by
 * itself (code 0) because nothing is left open.
 */
function handleShutdownSignals(app: FastifyInstance, client: MongoClient) {
  let stopping = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) {
      app.log.info({ signal }, "already shutting down");
      return;
    }
    stopping = true;
    app.log.info({ signal }, "shutting down");
    const timer = setTimeout(() => {
      app.log.error("shutdown timed out");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    app
      .close()
      .then(async () => {
        app.log.info("HTTP server closed");
        await client.close();
        app.log.info("MongoDB connection closed");
      })
      .catch((err: unknown) => {
        // Name only: driver messages can include hosts.
        const errName = err instanceof Error ? err.name : typeof err;
        app.log.error({ errName }, "shutdown failed");
        process.exitCode = 1;
      });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const { client, db } = await connectMongo(config.mongodbUri);
  await ensureIndexes(db);
  const app = buildApp({ db, config });
  handleShutdownSignals(app, client);
  await app.listen({ host: HOST, port: config.port });
}

main().catch((err: unknown) => {
  // ConfigError and MongoConnectError messages are written to be safe to
  // print (no values, URIs or credentials).
  if (err instanceof ConfigError || err instanceof MongoConnectError) {
    console.error(err.message);
  } else if (err instanceof Error) {
    console.error(`Startup failed: ${err.name}: ${err.message}`);
  } else {
    console.error("Startup failed");
  }
  process.exit(1);
});
