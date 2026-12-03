// Entry point: load config, connect to MongoDB, ensure indexes, listen.
import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { MongoConnectError, connectMongo, ensureIndexes } from "./db/client.js";

// Only Nginx on the same host talks to the app.
const HOST = "127.0.0.1";

async function main(): Promise<void> {
  const config = loadConfig();
  const { db } = await connectMongo(config.mongodbUri);
  await ensureIndexes(db);
  const app = buildApp({ db, config });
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
