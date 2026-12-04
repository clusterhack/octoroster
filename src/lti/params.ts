// Maps a verified LTI 1.1 launch's form fields to the records we store.
// Pure: no I/O. Field names follow docs/SPEC.md (Data Model).

import type { OAuthParams } from "./oauth1.js";

export interface LaunchUser {
  platformGuid: string;
  /** The key: Canvas login id (the NetID at Rutgers). */
  canvasLoginId: string;
  ltiUserId: string;
  /** Canvas's numeric user id, as a string of digits. */
  canvasUserId: string;
  name: string | null;
  givenName: string | null;
  familyName: string | null;
  email: string | null;
  sourcedId: string | null;
}

export interface LaunchCourse {
  platformGuid: string;
  contextId: string;
  canvasCourseId: string | null;
  title: string | null;
  label: string | null;
}

export interface Launch {
  user: LaunchUser;
  course: LaunchCourse;
  /** Course roles in this context, from `roles` (deduplicated, in order). */
  roles: string[];
  /**
   * Canvas's `ext_roles` (deduplicated, in order), kept apart because they
   * mix course roles with institution (`urn:lti:instrole:`) and system
   * (`urn:lti:sysrole:`) roles: an instructor can carry
   * `urn:lti:instrole:ims/lis/Student`.
   */
  extRoles: string[];
}

export const IDENTITY_FIELDS = [
  "custom_canvas_user_login_id",
  "user_id",
  "custom_canvas_user_id",
] as const;

export type IdentityField = (typeof IDENTITY_FIELDS)[number];

export type ParseResult =
  | { ok: true; launch: Launch }
  | { ok: false; kind: "missing-identity"; missing: IdentityField[] }
  | { ok: false; kind: "missing-context" };

const DIGITS = /^\d+$/;

/**
 * A single trimmed, non-empty value, or null. Repeated fields are ambiguous
 * and count as absent, as do unsubstituted Canvas variables such as
 * "$Canvas.user.loginId" (sent literally when the tool's privacy level does
 * not allow the real value).
 */
function single(params: OAuthParams, name: string): string | null {
  const value = params[name];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.startsWith("$Canvas.")) return null;
  return trimmed;
}

function digits(params: OAuthParams, name: string): string | null {
  const value = single(params, name);
  return value !== null && DIGITS.test(value) ? value : null;
}

function roleList(params: OAuthParams, name: string): string[] {
  return [
    ...new Set(
      (single(params, name) ?? "")
        .split(",")
        .map((r) => r.trim())
        .filter((r) => r !== ""),
    ),
  ];
}

export function parseLaunch(params: OAuthParams): ParseResult {
  const canvasLoginId = single(params, "custom_canvas_user_login_id");
  const ltiUserId = single(params, "user_id");
  const canvasUserId = digits(params, "custom_canvas_user_id");

  const missing: IdentityField[] = [];
  if (canvasLoginId === null) missing.push("custom_canvas_user_login_id");
  if (ltiUserId === null) missing.push("user_id");
  if (canvasUserId === null) missing.push("custom_canvas_user_id");
  if (canvasLoginId === null || ltiUserId === null || canvasUserId === null) {
    return { ok: false, kind: "missing-identity", missing };
  }

  const contextId = single(params, "context_id");
  if (contextId === null) {
    return { ok: false, kind: "missing-context" };
  }

  // A verified launch always has oauth_consumer_key (verification looks the
  // secret up by it), so the final "" fallback is unreachable in practice.
  const platformGuid =
    single(params, "tool_consumer_instance_guid") ??
    single(params, "oauth_consumer_key") ??
    "";

  return {
    ok: true,
    launch: {
      user: {
        platformGuid,
        canvasLoginId,
        ltiUserId,
        canvasUserId,
        name: single(params, "lis_person_name_full"),
        givenName: single(params, "lis_person_name_given"),
        familyName: single(params, "lis_person_name_family"),
        email: single(params, "lis_person_contact_email_primary"),
        sourcedId: single(params, "lis_person_sourcedid"),
      },
      course: {
        platformGuid,
        contextId,
        canvasCourseId: digits(params, "custom_canvas_course_id"),
        title: single(params, "context_title"),
        label: single(params, "context_label"),
      },
      roles: roleList(params, "roles"),
      extRoles: roleList(params, "ext_roles"),
    },
  };
}
