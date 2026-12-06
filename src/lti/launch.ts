// POST /lti/launch: verify an LTI 1.1 launch, record it, render the page.
//
// Checks run cheapest-first, and the nonce (the only check that writes) runs
// last, so forged launches cannot fill the nonce collection.

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { recordLaunch } from "../db/launches.js";
import { recordNonce } from "../db/nonces.js";
import { IdentityMismatchError } from "../db/users.js";
import { signToken } from "../lib/token.js";
import { rosterCounts } from "../roster/export.js";
import { signRosterToken } from "../roster/token.js";
import { errorPage } from "../views/error.js";
import { launchPage } from "../views/launch.js";
import { sendPage } from "../views/layout.js";
import { verifySignature, type OAuthParams } from "./oauth1.js";
import { parseLaunch } from "./params.js";
import { isCourseStaff } from "./roles.js";

/** Accepted clock difference between Canvas and us (docs/SPEC.md). */
export const TIMESTAMP_WINDOW_SECONDS = 5 * 60;

const TIMESTAMP = /^\d{1,12}$/;
const MAX_NONCE_LENGTH = 256;

export const MESSAGES = {
  unverified:
    "This launch could not be verified. Please open Octoroster again from your Canvas course.",
  missingIdentity:
    "Octoroster could not read your Canvas login. Ask your instructor to check that the tool is installed with privacy level Public.",
  missingContext: "Open Octoroster from a Canvas course.",
  identityMismatch:
    "Your Canvas account doesn't match the record Octoroster already has for you. Please contact course staff.",
} as const;

export function registerLaunchRoute(app: FastifyInstance, deps: AppDeps): void {
  const now = deps.now ?? (() => new Date());

  app.post("/lti/launch", async (request, reply) => {
    const unverified = (
      reason: string,
      details: Record<string, unknown> = {},
    ) => {
      request.log.warn({ reason, ...details }, "launch: rejected");
      return sendPage(
        reply,
        401,
        errorPage("Launch not verified", MESSAGES.unverified),
      );
    };

    const contentType = request.headers["content-type"] ?? "";
    if (!contentType.startsWith("application/x-www-form-urlencoded")) {
      return unverified("not-form-encoded");
    }
    const params = (request.body ?? {}) as OAuthParams;

    if (params.oauth_consumer_key !== deps.config.lti.consumerKey) {
      return unverified("unknown-key");
    }

    // The signed URL is rebuilt from PUBLIC_BASE_URL plus the request-line
    // path and query: never from Host or X-Forwarded-* headers.
    const url = deps.config.publicBaseUrl + request.url;
    if (
      !verifySignature({
        method: "POST",
        url,
        params,
        consumerSecret: deps.config.lti.sharedSecret,
      })
    ) {
      // Non-secret diagnostics for debugging real Canvas launches.
      return unverified("bad-signature", {
        baseUrl: deps.config.publicBaseUrl,
        paramNames: Object.keys(params).sort(),
      });
    }

    const at = now();
    const timestamp = params.oauth_timestamp;
    if (typeof timestamp !== "string" || !TIMESTAMP.test(timestamp)) {
      return unverified("bad-timestamp");
    }
    const skew = Math.abs(at.getTime() / 1000 - Number(timestamp));
    if (skew > TIMESTAMP_WINDOW_SECONDS) {
      return unverified("stale-timestamp", { skewSeconds: Math.round(skew) });
    }

    const nonce = params.oauth_nonce;
    if (
      typeof nonce !== "string" ||
      nonce === "" ||
      nonce.length > MAX_NONCE_LENGTH
    ) {
      return unverified("bad-nonce");
    }
    if (!(await recordNonce(deps.db, deps.config.lti.consumerKey, nonce, at))) {
      return unverified("replayed-nonce");
    }

    const parsed = parseLaunch(params);
    if (!parsed.ok) {
      if (parsed.kind === "missing-identity") {
        request.log.info(
          { missing: parsed.missing },
          "launch: missing identity",
        );
        return sendPage(
          reply,
          400,
          errorPage("Canvas login not available", MESSAGES.missingIdentity),
        );
      }
      request.log.info("launch: missing course context");
      return sendPage(
        reply,
        400,
        errorPage("No course", MESSAGES.missingContext),
      );
    }

    const { launch } = parsed;
    if (launch.sections.status === "malformed") {
      // Never the value: it holds section names. The launch goes on, and
      // the stored sections are kept.
      request.log.warn({ reason: "malformed" }, "launch: sections ignored");
    }
    let records;
    try {
      records = await recordLaunch(deps.db, launch, at);
    } catch (err) {
      if (!(err instanceof IdentityMismatchError)) throw err;
      request.log.warn(
        {
          field: err.field,
          platformGuid: launch.user.platformGuid,
          canvasLoginId: launch.user.canvasLoginId,
          ltiUserId: launch.user.ltiUserId,
          canvasUserId: launch.user.canvasUserId,
        },
        "launch: identity mismatch",
      );
      return sendPage(
        reply,
        409,
        errorPage("Account mismatch", MESSAGES.identityMismatch),
      );
    }

    const payload = {
      userId: records.user._id.toHexString(),
      courseId: records.course._id.toHexString(),
    };
    const clock = { now: () => at.getTime() };
    const token = signToken(deps.config.tokenSecret, payload, clock);
    // Course staff also get the roster section, with its own token. The
    // download checks the stored enrollment again, so this only decides
    // what the page shows.
    const roster = isCourseStaff(launch.roles)
      ? {
          counts: await rosterCounts(deps.db, records.course._id),
          token: signRosterToken(deps.config.tokenSecret, payload, clock),
        }
      : undefined;
    return sendPage(
      reply,
      200,
      launchPage({
        user: records.user,
        course: records.course,
        roles: launch.roles,
        sections: records.enrollment.sections,
        token,
        roster,
      }),
    );
  });
}
