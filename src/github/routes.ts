// GET /github/start and GET /github/callback: link a GitHub account once.
//
// Both run in a top-level tab opened from the Canvas iframe, so a
// first-party cookie works there (the iframe itself uses none). /start
// sets a short-lived cookie holding the OAuth state, and /callback only
// accepts a state that matches it: a sign-in started by someone else (for
// example a GitHub authorize link sent to a victim) can't be completed in
// another browser and attach the victim's GitHub account to the sender.

import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ObjectId } from "mongodb";
import type { AppDeps } from "../app.js";
import { recordLinkConflict } from "../db/linkConflicts.js";
import {
  OAUTH_STATE_TTL_SECONDS,
  consumeOAuthState,
  createOAuthState,
} from "../db/oauthStates.js";
import { USERS, linkGithub, type UserDoc } from "../db/users.js";
import { verifyToken } from "../lib/token.js";
import { errorPage } from "../views/error.js";
import {
  accountInUsePage,
  alreadyLinkedPage,
  cancelledPage,
  linkedPage,
} from "../views/github.js";
import { LINK_EXPIRED } from "../views/launch.js";
import { sendPage } from "../views/layout.js";
import { GithubOAuthError, type GithubClient } from "./oauth.js";

export const STATE_COOKIE = "octoroster_oauth";

export const MESSAGES = {
  linkExpired: LINK_EXPIRED,
  signInInvalid:
    "This GitHub sign-in has expired or can't be completed here. Close this tab, go back to Octoroster in Canvas and click Proceed to GitHub again.",
  githubFailed:
    "GitHub sign-in didn't work this time, so nothing was linked. Please close this tab and try again in a few minutes.",
} as const;

const OBJECT_ID = /^[0-9a-f]{24}$/;

/** A single string query parameter (repeated or missing counts as absent). */
function queryParam(request: FastifyRequest, name: string): string | null {
  const value = (request.query as Record<string, unknown>)[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function readCookie(request: FastifyRequest, name: string): string | null {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function registerGithubRoutes(
  app: FastifyInstance,
  deps: AppDeps & { github: GithubClient },
): void {
  const now = deps.now ?? (() => new Date());
  // Looked up per request: registering routes never touches the database.
  const users = () => deps.db.collection<UserDoc>(USERS);
  const secure = deps.config.publicBaseUrl.startsWith("https:")
    ? "; Secure"
    : "";
  const cookieAttributes = `Path=/github; HttpOnly; SameSite=Lax${secure}`;

  const setStateCookie = (reply: FastifyReply, state: string) =>
    reply.header(
      "set-cookie",
      `${STATE_COOKIE}=${state}; ${cookieAttributes}; Max-Age=${String(OAUTH_STATE_TTL_SECONDS)}`,
    );
  const clearStateCookie = (reply: FastifyReply) =>
    reply.header(
      "set-cookie",
      `${STATE_COOKIE}=; ${cookieAttributes}; Max-Age=0`,
    );

  /** The user (and course) a link token in `?t=` was issued for. */
  async function tokenHolder(
    request: FastifyRequest,
    at: Date,
  ): Promise<
    | { user: UserDoc; courseId: ObjectId }
    | { refused: "invalid-token" | "unknown-user" }
  > {
    const payload = verifyToken(
      deps.config.tokenSecret,
      queryParam(request, "t") ?? "",
      { now: () => at.getTime() },
    );
    if (
      !payload ||
      !OBJECT_ID.test(payload.userId) ||
      !OBJECT_ID.test(payload.courseId)
    ) {
      return { refused: "invalid-token" };
    }
    const user = await users().findOne({ _id: new ObjectId(payload.userId) });
    if (!user) return { refused: "unknown-user" };
    return { user, courseId: new ObjectId(payload.courseId) };
  }

  // For the launch page's "Check status" button (in the Canvas iframe).
  app.get("/api/link-status", async (request, reply) => {
    void reply.header("cache-control", "no-store");
    const holder = await tokenHolder(request, now());
    if ("refused" in holder) {
      request.log.info({ reason: holder.refused }, "link-status refused");
      return reply.code(401).send({ error: "link-expired" });
    }
    const { github } = holder.user;
    return github
      ? { linked: true, github: { login: github.login } }
      : { linked: false };
  });

  app.get("/github/start", async (request, reply) => {
    const expired = (reason: string) => {
      request.log.info({ reason }, "github: start refused");
      return sendPage(
        reply,
        401,
        errorPage("Link expired", MESSAGES.linkExpired),
      );
    };

    const at = now();
    const holder = await tokenHolder(request, at);
    if ("refused" in holder) return expired(holder.refused);
    const { user, courseId } = holder;
    const userId = user._id;
    if (user.github) {
      request.log.info({ userId }, "github: start refused, already linked");
      return sendPage(reply, 409, alreadyLinkedPage(user.github.login, false));
    }

    const { state, codeChallenge } = await createOAuthState(
      deps.db,
      { userId, courseId },
      at,
    );
    request.log.info({ userId, courseId }, "github: start");
    setStateCookie(reply, state);
    return reply
      .code(302)
      .header("cache-control", "no-store")
      .header("referrer-policy", "no-referrer")
      .header("location", deps.github.authorizeUrl(state, codeChallenge))
      .send();
  });

  app.get("/github/callback", async (request, reply) => {
    const invalid = (reason: string) => {
      request.log.warn({ reason }, "github: callback refused");
      return sendPage(
        reply,
        400,
        errorPage("Sign-in can't be completed", MESSAGES.signInInvalid),
      );
    };
    const failed = (details: Record<string, unknown>) => {
      request.log.warn(details, "github: sign-in failed");
      return sendPage(
        reply,
        502,
        errorPage("GitHub sign-in failed", MESSAGES.githubFailed),
      );
    };

    const state = queryParam(request, "state");
    if (!state) return invalid("missing-state");
    // Only the browser that started this sign-in may finish it. A mismatch
    // leaves the state (and any cookie of another sign-in) untouched.
    const cookie = readCookie(request, STATE_COOKIE);
    if (!cookie || !sameText(cookie, state)) return invalid("cookie-mismatch");
    clearStateCookie(reply);

    const at = now();
    const githubError = queryParam(request, "error");
    if (githubError) {
      const pending = await consumeOAuthState(deps.db, state, at);
      if (githubError === "access_denied") {
        request.log.info({ userId: pending?.userId }, "github: cancelled");
        return sendPage(reply, 200, cancelledPage());
      }
      return failed({
        kind: "authorize-error",
        githubError: /^[a-z_]{1,64}$/.test(githubError)
          ? githubError
          : "unknown",
      });
    }

    const code = queryParam(request, "code");
    if (!code) return invalid("missing-code");

    const pending = await consumeOAuthState(deps.db, state, at);
    if (!pending) return invalid("unknown-state");

    let account;
    try {
      // The access token lives only in this block: it is used once for
      // GET /user and never stored or logged.
      const token = await deps.github.exchangeCode(code, pending.codeVerifier);
      account = await deps.github.fetchUser(token);
    } catch (err) {
      if (!(err instanceof GithubOAuthError)) throw err;
      if (err.kind === "bad-code") return invalid("bad-code");
      return failed({
        userId: pending.userId,
        kind: err.kind,
        status: err.status,
        githubError: err.githubError,
      });
    }

    const result = await linkGithub(deps.db, pending.userId, account, at);
    switch (result.status) {
      case "linked": {
        request.log.info(
          {
            userId: pending.userId,
            courseId: pending.courseId,
            githubId: account.id,
            githubLogin: account.login,
          },
          "github: linked",
        );
        const user = await users().findOne(
          { _id: pending.userId },
          { projection: { canvasLoginId: 1 } },
        );
        return sendPage(
          reply,
          200,
          linkedPage(account.login, user?.canvasLoginId ?? ""),
        );
      }
      case "already-linked": {
        const sameAccount = result.github.id === account.id;
        request.log.info(
          { userId: pending.userId, sameAccount },
          "github: already linked",
        );
        return sendPage(
          reply,
          sameAccount ? 200 : 409,
          alreadyLinkedPage(result.github.login, sameAccount),
        );
      }
      case "conflict": {
        await recordLinkConflict(
          deps.db,
          {
            platformGuid: result.platformGuid,
            github: account,
            attemptedByUserId: pending.userId,
            attemptedFromCourseId: pending.courseId,
            existingUserId: result.existingUserId,
          },
          at,
        );
        request.log.warn(
          {
            userId: pending.userId,
            courseId: pending.courseId,
            existingUserId: result.existingUserId,
            githubId: account.id,
          },
          "github: link conflict",
        );
        // The page never names the other user.
        return sendPage(reply, 409, accountInUsePage(account.login));
      }
      case "unknown-user":
        return invalid("unknown-user");
    }
  });
}
