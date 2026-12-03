// Starts throwaway MongoDB servers for tests via mongodb-memory-server.
//
// Pinned to the oldest 8.x feature level we support (docs/SPEC.md: code may
// only use MongoDB 8.0 features) and to the Ubuntu 22.04 build that the
// production VM runs. Override with the usual MONGOMS_* env vars, e.g.
// MONGOMS_SYSTEM_BINARY=/usr/bin/mongod to use a locally installed mongod.
import { MongoMemoryServer } from "mongodb-memory-server";

export const TEST_MONGODB_VERSION = "8.0.38";
export const TEST_MONGODB_DISTRO = "ubuntu-22.04";

export interface StartOptions {
  /** Enable access control with this root user. */
  auth?: { user: string; password: string };
}

export async function startMongoServer(
  options: StartOptions = {},
): Promise<MongoMemoryServer> {
  process.env.MONGOMS_DISTRO ??= TEST_MONGODB_DISTRO;
  return MongoMemoryServer.create({
    binary: { version: process.env.MONGOMS_VERSION ?? TEST_MONGODB_VERSION },
    ...(options.auth && {
      auth: {
        enable: true,
        customRootName: options.auth.user,
        customRootPwd: options.auth.password,
      },
    }),
  });
}
