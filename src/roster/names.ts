// first_name and last_name for the roster export. These rules shape only
// the exported cells; the stored user is never changed.
//
// Source: the given and family names Canvas sent, when it sent both. If
// either is missing, the full name is split instead: "Last, First" if it has
// a comma, otherwise the last word is the last name. With no full name to
// split, whichever of the given and family names exists is kept. Then each
// part is title-cased.

import type { UserDoc } from "../db/users.js";

export interface ExportNames {
  first: string;
  last: string;
}

/** Spaces, hyphens and apostrophes separate the words that get title-cased. */
const SEPARATORS = /([\s\-'’]+)/;

/**
 * Title-cases each word that is all lowercase or all uppercase, and leaves
 * mixed-case words ("McDonald", "DeShawn") as they are. Separators are kept
 * exactly. Case mapping is locale-independent.
 */
export function titleCase(text: string): string {
  // The capture group keeps the separators in the parts; title-casing
  // leaves them as they are, since they have no case.
  return text
    .split(SEPARATORS)
    .map((part) => {
      const lower = part.toLowerCase();
      if (part !== lower && part !== part.toUpperCase()) return part;
      const [head = "", ...rest] = lower;
      return head.toUpperCase() + rest.join("");
    })
    .join("");
}

function splitFullName(name: string): ExportNames {
  const full = name.trim().replace(/\s+/g, " ");
  const comma = full.indexOf(",");
  if (comma !== -1) {
    return {
      first: full.slice(comma + 1).trim(),
      last: full.slice(0, comma).trim(),
    };
  }
  const space = full.lastIndexOf(" ");
  return space === -1
    ? { first: full, last: "" }
    : { first: full.slice(0, space), last: full.slice(space + 1) };
}

/** The exported first and last name for a user ("" when unknown). */
export function exportNames(
  user: Pick<UserDoc, "name" | "givenName" | "familyName">,
): ExportNames {
  const { first, last } =
    (user.givenName === null || user.familyName === null) && user.name !== null
      ? splitFullName(user.name)
      : { first: user.givenName ?? "", last: user.familyName ?? "" };
  return { first: titleCase(first), last: titleCase(last) };
}
