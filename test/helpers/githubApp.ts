// An app wired to a fake GitHub, plus helpers that walk a browser through
// launch → /github/start → GitHub → /github/callback. Shared by the GitHub
// route and conflict tests.
import { createHash } from "node:crypto";
import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Db, Document, ObjectId, WithId } from "mongodb";
import { expect } from "vitest";
import { buildApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { ensureIndexes } from "../../src/db/client.js";
import { recordLaunch } from "../../src/db/launches.js";
import { createGithubClient } from "../../src/github/oauth.js";
import type { CourseSection, LaunchUser } from "../../src/lti/params.js";
import { signToken } from "../../src/lib/token.js";
import { signRosterToken } from "../../src/roster/token.js";
import { createTestDb } from "./db.js";
import {
  fakeGithub,
  type FakeGithub,
  type FakeGithubAccount,
} from "./github.js";

export interface LaunchedUserOptions {
  /** When the link and roster tokens were issued (default: the app's clock). */
  signedAt?: Date;
  /** Course context id (default "ctx-1"). */
  contextId?: string;
  platformGuid?: string;
  /** Course roles (default ["Learner"]). */
  roles?: string[];
  /** Profile fields (default: name "User <login>", the rest null). */
  profile?: Partial<
    Pick<LaunchUser, "name" | "givenName" | "familyName" | "email">
  >;
  /** Sections the launch sent (default: none sent). */
  sections?: CourseSection[];
}

export interface GithubTestApp {
  db: Db;
  gh: FakeGithub;
  app: FastifyInstance;
  logLines: string[];
  cleanup(): Promise<void>;
  /** Records a launch for `login`: the user, course, link and roster tokens. */
  launchedUser(
    login?: string,
    options?: LaunchedUserOptions,
  ): ReturnType<typeof launch>;
  getUser(id: ObjectId): Promise<WithId<Document> | null>;
  start(token?: string): Promise<LightMyRequestResponse>;
  /** Starts a sign-in and returns what the browser carries onwards. */
  startedSignIn(token: string): Promise<{
    res: LightMyRequestResponse;
    location: URL;
    setCookie: string;
    cookie: string;
    state: string;
  }>;
  callback(
    query: Record<string, string>,
    cookie?: string,
  ): Promise<LightMyRequestResponse>;
  /** start → GitHub (as `account`) → callback, in one browser. */
  signIn(
    token: string,
    account: FakeGithubAccount,
    code?: string,
  ): Promise<LightMyRequestResponse>;
}

/** A stable all-digits Canvas user id per login (distinct for distinct logins). */
function canvasUserIdFor(login: string): string {
  const digest = createHash("sha256").update(login).digest();
  return String(digest.readUInt32BE(0));
}

async function launch(
  db: Db,
  config: Config,
  now: Date,
  login: string,
  options: LaunchedUserOptions,
) {
  const platformGuid = options.platformGuid ?? "guid-1";
  const { user, course } = await recordLaunch(
    db,
    {
      user: {
        platformGuid,
        canvasLoginId: login,
        ltiUserId: `lti-${login}`,
        canvasUserId: canvasUserIdFor(login),
        name: `User ${login}`,
        givenName: null,
        familyName: null,
        email: null,
        sourcedId: null,
        ...options.profile,
      },
      course: {
        platformGuid,
        contextId: options.contextId ?? "ctx-1",
        canvasCourseId: "7890",
        title: "Intro",
        label: null,
      },
      roles: options.roles ?? ["Learner"],
      extRoles: [],
      sections:
        options.sections === undefined
          ? { status: "not-sent" }
          : { status: "sent", sections: options.sections },
    },
    now,
  );
  const payload = {
    userId: user._id.toHexString(),
    courseId: course._id.toHexString(),
  };
  const clock = { now: () => (options.signedAt ?? now).getTime() };
  const token = signToken(config.tokenSecret, payload, clock);
  // What a staff page carries for the download (any user gets one here; the
  // route decides whether they are staff).
  const rosterToken = signRosterToken(config.tokenSecret, payload, clock);
  return { user, course, token, rosterToken };
}

export async function githubTestApp(
  config: Config,
  now: Date,
): Promise<GithubTestApp> {
  const testDb = await createTestDb();
  const db = testDb.db;
  await ensureIndexes(db);
  const gh = fakeGithub();
  const logLines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(...chunk.toString("utf8").split("\n").filter(Boolean));
      done();
    },
  });
  const app = buildApp({
    db,
    config,
    logger: { stream },
    now: () => now,
    github: createGithubClient({
      clientId: config.github.clientId,
      clientSecret: config.github.clientSecret,
      publicBaseUrl: config.publicBaseUrl,
      fetch: gh.fetch,
    }),
  });

  const start = (token?: string) =>
    app.inject({
      method: "GET",
      url:
        token === undefined
          ? "/github/start"
          : `/github/start?t=${encodeURIComponent(token)}`,
    });

  const callback = (query: Record<string, string>, cookie?: string) =>
    app.inject({
      method: "GET",
      url: `/github/callback?${new URLSearchParams(query).toString()}`,
      headers: cookie === undefined ? {} : { cookie },
    });

  const startedSignIn = async (token: string) => {
    const res = await start(token);
    expect(res.statusCode, res.body).toBe(302);
    const location = new URL(String(res.headers.location));
    const setCookie = String(res.headers["set-cookie"]);
    return {
      res,
      location,
      setCookie,
      cookie: setCookie.split(";")[0] ?? "",
      state: location.searchParams.get("state") ?? "",
    };
  };

  return {
    db,
    gh,
    app,
    logLines,
    async cleanup() {
      await app.close();
      await testDb.cleanup();
    },
    launchedUser: (login = "ts123", options = {}) =>
      launch(db, config, now, login, options),
    getUser: (id) => db.collection("users").findOne({ _id: id }),
    start,
    startedSignIn,
    callback,
    async signIn(token, account, code = `code-${String(Math.random())}`) {
      const { state, cookie } = await startedSignIn(token);
      gh.willSignIn(code, account);
      return callback({ code, state }, cookie);
    },
  };
}
