// Course roles from the LTI `roles` parameter (never `ext_roles`), and who
// counts as course staff or as a student. The launch page, the roster
// export and its counts all use these rules, so they always agree.

/** Course roles that may download the roster. */
const STAFF = new Set(["Instructor", "TeachingAssistant"]);
/** Roles that keep a learner out of the roster (staff, and designers). */
const NOT_STUDENT = new Set([...STAFF, "ContentDeveloper"]);

/** "urn:lti:role:ims/lis/TeachingAssistant" → "TeachingAssistant". */
export function shortRoleNames(roles: readonly string[]): string[] {
  return [...new Set(roles.map((r) => r.split(/[/#:]/).at(-1) ?? r))];
}

/** Instructors and TAs. */
export function isCourseStaff(roles: readonly string[]): boolean {
  return shortRoleNames(roles).some((r) => STAFF.has(r));
}

/**
 * Learners who are not also staff or designers. Observers
 * (`Learner/NonCreditLearner`) are not `Learner`, so they're left out.
 */
export function isStudent(roles: readonly string[]): boolean {
  const names = shortRoleNames(roles);
  return names.includes("Learner") && !names.some((r) => NOT_STUDENT.has(r));
}
