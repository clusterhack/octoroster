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

/** One of the user's sections in the launch's course. */
export interface CourseSection {
  /** Canvas's numeric section id, as a string of digits. */
  canvasSectionId: string;
  /** The section name as Canvas sent it, trimmed. */
  name: string;
}

/**
 * What a launch said about the user's sections. Only "sent" replaces the
 * stored sections; the other two leave them as they were.
 */
export type SectionsField =
  | { status: "sent"; sections: CourseSection[] }
  | { status: "not-sent" }
  | { status: "malformed" };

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
  /** From `custom_canvas_course_sections` ($Canvas.course.sections). */
  sections: SectionsField;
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

export const SECTIONS_FIELD = "custom_canvas_course_sections";
const SECTIONS_VARIABLE = "$Canvas.course.sections";
export const MAX_SECTIONS = 50;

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

/** A section id as canonical digits ("007" and 7 are both "7"), or null. */
function sectionId(id: unknown): string | null {
  if (typeof id === "number") {
    return Number.isSafeInteger(id) && id >= 0 ? String(id) : null;
  }
  if (typeof id === "string" && DIGITS.test(id)) return BigInt(id).toString();
  return null;
}

function bySectionId(a: CourseSection, b: CourseSection): number {
  const x = BigInt(a.canvasSectionId);
  const y = BigInt(b.canvasSectionId);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Reads `$Canvas.course.sections`: a JSON array of `{ id, name }`, the
 * course sections the user is actively enrolled in. All or nothing: one
 * entry that doesn't fit makes the whole value malformed. Pure.
 */
export function parseSections(
  value: string | readonly string[] | undefined,
): SectionsField {
  if (value === undefined) return { status: "not-sent" };
  if (typeof value !== "string") return { status: "malformed" };
  const text = value.trim();
  if (text === "" || text === SECTIONS_VARIABLE) return { status: "not-sent" };

  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    return { status: "malformed" };
  }
  if (!Array.isArray(entries) || entries.length > MAX_SECTIONS) {
    return { status: "malformed" };
  }
  const byId = new Map<string, CourseSection>();
  for (const entry of entries as unknown[]) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { status: "malformed" };
    }
    const { id, name } = entry as Record<string, unknown>;
    const canvasSectionId = sectionId(id);
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (canvasSectionId === null || trimmed === "") {
      return { status: "malformed" };
    }
    // A repeated id keeps its first name.
    if (!byId.has(canvasSectionId)) {
      byId.set(canvasSectionId, { canvasSectionId, name: trimmed });
    }
  }
  return { status: "sent", sections: [...byId.values()].sort(bySectionId) };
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
      sections: parseSections(params[SECTIONS_FIELD]),
    },
  };
}
