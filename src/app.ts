import formbody from "@fastify/formbody";
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import type { Db } from "mongodb";
import type { Config } from "./config.js";
import { createGithubClient, type GithubClient } from "./github/oauth.js";
import { registerGithubRoutes } from "./github/routes.js";
import { registerConfigXmlRoute } from "./lti/configXml.js";
import { registerLaunchRoute } from "./lti/launch.js";
import { registerRosterRoutes } from "./roster/routes.js";

type LoggerOptions = Exclude<
  FastifyServerOptions["logger"],
  boolean | undefined
>;

export interface AppDeps {
  db: Db;
  config: Config;
  /** Logger options (e.g. a capture stream in tests), or false to disable. */
  logger?: false | LoggerOptions;
  /** Clock, injectable for tests. Defaults to the real time. */
  now?: () => Date;
  /** GitHub OAuth client, injectable for tests. Built from config if absent. */
  github?: GithubClient;
}

/** Strips the query string: it can carry link tokens, OAuth codes and state. */
function pathOnly(url: string): string {
  const q = url.indexOf("?");
  return q === -1 ? url : url.slice(0, q);
}

// Replaces Fastify's default request serializer, which logs the full URL.
function serializeRequest(req: FastifyRequest) {
  return {
    method: req.method,
    url: pathOnly(req.url),
    remoteAddress: req.ip,
  };
}

/** Builds the Fastify app without listening, so tests can use inject(). */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            level: "info",
            ...deps.logger,
            serializers: { req: serializeRequest },
          },
  });

  // Parses LTI launch bodies; repeated keys become arrays.
  void app.register(formbody);

  // Fastify's default 404 handler logs "Route GET:<url> not found" with the
  // full URL; this one relies on the (query-free) request log instead.
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: "Not Found" }),
  );

  app.get("/healthz", async (request, reply) => {
    try {
      await deps.db.command({ ping: 1 });
      return { status: "ok" };
    } catch (err) {
      // Name only: driver messages can include hosts.
      const name = err instanceof Error ? err.name : typeof err;
      request.log.warn({ errName: name }, "healthz: MongoDB ping failed");
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  registerConfigXmlRoute(app, deps);
  registerLaunchRoute(app, deps);
  registerRosterRoutes(app, deps);
  registerGithubRoutes(app, {
    ...deps,
    github:
      deps.github ??
      createGithubClient({
        clientId: deps.config.github.clientId,
        clientSecret: deps.config.github.clientSecret,
        publicBaseUrl: deps.config.publicBaseUrl,
      }),
  });

  return app;
}
