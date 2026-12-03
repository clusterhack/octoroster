// Vitest global setup: one in-memory MongoDB for the whole run. Each test
// file gets its own randomly named database on it (see helpers/db.ts).
import type { TestProject } from "vitest/node";
import { startMongoServer } from "./helpers/mongo.js";

declare module "vitest" {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

export default async function setup(project: TestProject) {
  const server = await startMongoServer();
  project.provide("mongoUri", server.getUri());
  return async () => {
    await server.stop();
  };
}
