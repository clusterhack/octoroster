// Signs LTI 1.1 launches the way Canvas does, for tests (and the dev launch
// script). Uses src/lti/oauth1.ts, which is itself checked against oauthlib.
import { randomUUID } from "node:crypto";
import {
  hmacSha1Signature,
  signatureBaseString,
} from "../../src/lti/oauth1.js";
import {
  TEST_BASE_URL,
  TEST_CONSUMER_KEY,
  TEST_SHARED_SECRET,
} from "./config.js";

export type FormParams = Record<string, string | string[]>;

/** A typical Canvas launch for a student (synthetic values). */
export function canvasLaunchParams(overrides: FormParams = {}): FormParams {
  return {
    lti_message_type: "basic-lti-launch-request",
    lti_version: "LTI-1p0",
    resource_link_id: "rl-1",
    tool_consumer_instance_guid: "guid-1:canvas-lms",
    user_id: "lti-user-1",
    custom_canvas_user_id: "123456",
    custom_canvas_user_login_id: "ts123",
    lis_person_name_full: "Test Student",
    lis_person_name_given: "Test",
    lis_person_name_family: "Student",
    lis_person_contact_email_primary: "ts@example.edu",
    context_id: "ctx-1",
    custom_canvas_course_id: "7890",
    context_title: "Intro to Computing",
    context_label: "CS 101",
    roles: "Learner",
    ...overrides,
  };
}

export interface SignOptions {
  url?: string;
  consumerKey?: string;
  secret?: string;
  /** Epoch milliseconds used for oauth_timestamp. */
  nowMs?: number;
  /** Overrides oauth_timestamp verbatim (e.g. to test malformed values). */
  timestamp?: string;
  /** null omits oauth_nonce (still correctly signed). */
  nonce?: string | null;
}

/** Adds oauth_* parameters and the HMAC-SHA1 signature. */
export function signLaunch(
  params: FormParams,
  options: SignOptions = {},
): FormParams {
  const signed: FormParams = {
    ...params,
    oauth_consumer_key: options.consumerKey ?? TEST_CONSUMER_KEY,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp:
      options.timestamp ??
      String(Math.floor((options.nowMs ?? Date.now()) / 1000)),
    oauth_version: "1.0",
  };
  if (options.nonce !== null) {
    signed.oauth_nonce = options.nonce ?? randomUUID();
  }
  const base = signatureBaseString(
    "POST",
    options.url ?? `${TEST_BASE_URL}/lti/launch`,
    signed,
  );
  signed.oauth_signature = hmacSha1Signature(
    base,
    options.secret ?? TEST_SHARED_SECRET,
  );
  return signed;
}

/** application/x-www-form-urlencoded body; arrays become repeated keys. */
export function formBody(params: FormParams): string {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const v of typeof value === "string" ? [value] : value) {
      body.append(name, v);
    }
  }
  return body.toString();
}
