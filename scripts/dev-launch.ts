// Local dev launch: writes a signed, auto-submitting LTI launch form to a
// temporary file, so the launch page can be clicked through without Canvas.
//
//   npm run dev:launch -- --login alice [--role Instructor] [--course cs101]
//     [--section "2001:Section 01"]...
//
// Uses the .env credentials and the same signer as the tests. Refuses to
// run unless PUBLIC_BASE_URL points at localhost. The form must be opened
// within 5 minutes (the timestamp window) and works once (the nonce).

import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { ConfigError, loadConfig, type Config } from "../src/config.js";
import { html } from "../src/lib/html.js";
import {
  canvasLaunchParams,
  signLaunch,
  type FormParams,
} from "../test/helpers/lti.js";

export interface DevLaunchOptions {
  login: string;
  roles: string[];
  course: string;
  courseTitle?: string;
  name?: string;
  /**
   * The raw custom_canvas_course_sections value. Absent means the field
   * isn't sent, as from an install whose configuration predates sections.
   */
  sections?: string;
}

const USAGE = `Usage: npm run dev:launch -- --login <netid> [options]

  --login <netid>          Canvas login (NetID) to launch as (required)
  --name <full name>       Display name (default: "Dev User <netid>")
  --role <role>            LTI role, repeatable (default: Learner)
  --course <id>            Course context id (default: dev-course)
  --course-title <title>   Course title (default: "Dev course <id>")
  --section <id>:<name>    A section of the user, repeatable; the id is digits
                           (e.g. --section "2001:IT 22:544:650:01")
  --sections-raw <value>   The sections field verbatim, e.g. '[]' or a
                           malformed value (not with --section)
  Without --section or --sections-raw, the launch sends no sections field.`;

/** The JSON Canvas sends for $Canvas.course.sections, from --section values. */
function sectionsJson(specs: string[]): string {
  return JSON.stringify(
    specs.map((spec) => {
      const colon = spec.indexOf(":");
      const id = spec.slice(0, colon);
      const name = spec.slice(colon + 1);
      if (colon === -1 || !/^\d+$/.test(id) || name.trim() === "") {
        throw new Error(
          `--section must be <digits>:<name>, got "${spec}"\n\n${USAGE}`,
        );
      }
      return { id: Number(id), name };
    }),
  );
}

/** Parses command-line options; throws with usage text on bad input. */
export function parseDevLaunchArgs(argv: string[]): DevLaunchOptions {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        login: { type: "string" },
        name: { type: "string" },
        role: { type: "string", multiple: true },
        course: { type: "string" },
        "course-title": { type: "string" },
        section: { type: "string", multiple: true },
        "sections-raw": { type: "string" },
      },
    }));
  } catch (err) {
    throw new Error(`${(err as Error).message}\n\n${USAGE}`);
  }
  if (!values.login) {
    throw new Error(`--login is required\n\n${USAGE}`);
  }
  if (values.section !== undefined && values["sections-raw"] !== undefined) {
    throw new Error(
      `--section and --sections-raw can't be combined\n\n${USAGE}`,
    );
  }
  const sections =
    values.section !== undefined
      ? sectionsJson(values.section)
      : values["sections-raw"];
  return {
    login: values.login,
    roles: values.role ?? ["Learner"],
    course: values.course ?? "dev-course",
    ...(values["course-title"] !== undefined && {
      courseTitle: values["course-title"],
    }),
    ...(values.name !== undefined && { name: values.name }),
    ...(sections !== undefined && { sections }),
  };
}

/** A stable numeric id for a dev login or course (same input, same id). */
function numericId(kind: string, value: string): string {
  const digest = createHash("sha256").update(`${kind}:${value}`).digest();
  return String(digest.readUInt32BE(0));
}

/**
 * Unsigned Canvas launch parameters for the options. The LTI and Canvas
 * user ids are derived from the login, so relaunching as the same login
 * matches the same user instead of tripping the identity-mismatch check.
 */
export function devLaunchParams(options: DevLaunchOptions): FormParams {
  const name = options.name ?? `Dev User ${options.login}`;
  const [given = name, ...rest] = name.split(" ");
  return canvasLaunchParams({
    tool_consumer_instance_guid: "octoroster-dev:canvas-lms",
    user_id: `dev-user-${options.login}`,
    custom_canvas_user_id: numericId("user", options.login),
    custom_canvas_user_login_id: options.login,
    lis_person_name_full: name,
    lis_person_name_given: given,
    lis_person_name_family: rest.join(" "),
    lis_person_contact_email_primary: `${options.login}@example.edu`,
    context_id: options.course,
    custom_canvas_course_id: numericId("course", options.course),
    context_title: options.courseTitle ?? `Dev course ${options.course}`,
    context_label: options.course.toUpperCase(),
    roles: options.roles.join(","),
    ...(options.sections !== undefined && {
      custom_canvas_course_sections: options.sections,
    }),
  });
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Throws unless the URL's host is this machine. */
export function assertLocalBaseUrl(baseUrl: string): void {
  if (!LOCAL_HOSTS.has(new URL(baseUrl).hostname)) {
    throw new Error(
      "dev:launch only signs launches for a local server: PUBLIC_BASE_URL must be http://localhost:<port> (or 127.0.0.1 / [::1]).",
    );
  }
}

/** An HTML page that POSTs `params` to `action` as soon as it loads. */
export function launchFormHtml(action: string, params: FormParams): string {
  const inputs = Object.entries(params).flatMap(([name, value]) =>
    (typeof value === "string" ? [value] : value).map(
      (v) => html`<input type="hidden" name="${name}" value="${v}">
`,
    ),
  );
  return String(html`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Octoroster dev launch</title></head>
<body>
<form method="post" action="${action}">
${inputs}<button type="submit">Launch Octoroster</button>
</form>
<script>document.forms[0].submit();</script>
</body>
</html>
`);
}

/** Signs a dev launch with the config's credentials and renders the form. */
export function signedDevLaunch(
  config: Config,
  options: DevLaunchOptions,
): { action: string; page: string } {
  assertLocalBaseUrl(config.publicBaseUrl);
  const action = `${config.publicBaseUrl}/lti/launch`;
  const params = signLaunch(devLaunchParams(options), {
    url: action,
    consumerKey: config.lti.consumerKey,
    secret: config.lti.sharedSecret,
  });
  return { action, page: launchFormHtml(action, params) };
}

async function main(): Promise<void> {
  const options = parseDevLaunchArgs(process.argv.slice(2));
  const config = loadConfig();
  const { page } = signedDevLaunch(config, options);
  const dir = await mkdtemp(join(tmpdir(), "octoroster-launch-"));
  const file = join(dir, "launch.html");
  await writeFile(file, page, { mode: 0o600 });
  const sections =
    options.sections === undefined ? "no sections field" : "with sections";
  console.log(
    `Launch form for ${options.login} (${options.roles.join(", ")}; ${sections}):`,
  );
  console.log(`  ${pathToFileURL(file).href}`);
  console.log("Open it within 5 minutes; each form works once.");
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    // ConfigError messages never contain values.
    console.error(
      err instanceof ConfigError || err instanceof Error
        ? err.message
        : "dev:launch failed",
    );
    process.exit(1);
  });
}
