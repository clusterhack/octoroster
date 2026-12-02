// Loads and validates configuration from environment variables.
//
// Error messages name the offending variable but never echo its value:
// several variables are secrets (MONGODB_URI embeds a password), and the
// rest are not worth the risk of a copy-paste mistake leaking one.

export type NodeEnv = "production" | "development" | "test";

export interface Config {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  /** Origin only, e.g. "https://octoroster.example.edu" (no trailing slash). */
  readonly publicBaseUrl: string;
  /** Secret: contains database credentials. Never log it. */
  readonly mongodbUri: string;
  readonly lti: Readonly<{ consumerKey: string; sharedSecret: string }>;
  readonly github: Readonly<{ clientId: string; clientSecret: string }>;
  /** Secret: HMAC key for link tokens, at least 32 bytes. */
  readonly tokenSecret: Buffer;
}

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      `Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
    this.name = "ConfigError";
    this.problems = problems;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

const NODE_ENVS: readonly NodeEnv[] = ["production", "development", "test"];
const DEFAULT_PORT = 4000;
const MIN_TOKEN_SECRET_BYTES = 32;
const PLACEHOLDER = "CHANGE_ME";
// Scheme, at least one host, then a non-empty database name before any query.
const MONGODB_URI_PATTERN = /^mongodb(\+srv)?:\/\/[^/?#]+\/[^/?#]+(\?.*)?$/;
const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function loadConfig(env: Env = process.env): Config {
  const problems: string[] = [];

  const read = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };

  const required = (name: string): string => {
    const value = read(name);
    if (value === undefined) {
      problems.push(`${name} is required`);
    } else if (value === PLACEHOLDER) {
      problems.push(`${name} still has the ${PLACEHOLDER} placeholder value`);
    }
    return value ?? "";
  };

  // NODE_ENV
  const rawNodeEnv = read("NODE_ENV") ?? "production";
  let nodeEnv: NodeEnv = "production";
  if ((NODE_ENVS as readonly string[]).includes(rawNodeEnv)) {
    nodeEnv = rawNodeEnv as NodeEnv;
  } else {
    problems.push(`NODE_ENV must be one of: ${NODE_ENVS.join(", ")}`);
  }

  // PORT
  let port = DEFAULT_PORT;
  const rawPort = read("PORT");
  if (rawPort !== undefined) {
    const parsed = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      port = parsed;
    } else {
      problems.push("PORT must be an integer between 1 and 65535");
    }
  }

  // PUBLIC_BASE_URL
  let publicBaseUrl = "";
  const rawBaseUrl = read("PUBLIC_BASE_URL");
  if (rawBaseUrl === undefined) {
    problems.push("PUBLIC_BASE_URL is required");
  } else {
    const problem = checkBaseUrl(rawBaseUrl, nodeEnv);
    if (problem) {
      problems.push(problem);
    } else {
      publicBaseUrl = new URL(rawBaseUrl).origin;
    }
  }

  // MONGODB_URI
  const mongodbUri = required("MONGODB_URI");
  if (mongodbUri && mongodbUri !== PLACEHOLDER) {
    if (!MONGODB_URI_PATTERN.test(mongodbUri)) {
      problems.push(
        "MONGODB_URI must be a mongodb:// or mongodb+srv:// URI that includes a database name",
      );
    }
  }

  // LTI and GitHub credentials
  const lti = Object.freeze({
    consumerKey: required("LTI_CONSUMER_KEY"),
    sharedSecret: required("LTI_SHARED_SECRET"),
  });
  const github = Object.freeze({
    clientId: required("GITHUB_CLIENT_ID"),
    clientSecret: required("GITHUB_CLIENT_SECRET"),
  });

  // TOKEN_SECRET
  let tokenSecret = Buffer.alloc(0);
  const rawTokenSecret = required("TOKEN_SECRET");
  if (rawTokenSecret && rawTokenSecret !== PLACEHOLDER) {
    if (!BASE64_PATTERN.test(rawTokenSecret)) {
      problems.push("TOKEN_SECRET must be base64-encoded");
    } else {
      tokenSecret = Buffer.from(rawTokenSecret, "base64");
      if (tokenSecret.length < MIN_TOKEN_SECRET_BYTES) {
        problems.push(
          `TOKEN_SECRET must decode to at least ${MIN_TOKEN_SECRET_BYTES} bytes (generate with: openssl rand -base64 32)`,
        );
      }
    }
  }

  if (problems.length > 0) {
    throw new ConfigError(problems);
  }

  // The Buffer itself can't be frozen (typed arrays with elements throw).
  return Object.freeze({
    nodeEnv,
    port,
    publicBaseUrl,
    mongodbUri,
    lti,
    github,
    tokenSecret,
  });
}

function checkBaseUrl(raw: string, nodeEnv: NodeEnv): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "PUBLIC_BASE_URL must be an absolute URL";
  }
  const allowHttp = nodeEnv === "development";
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) {
    return allowHttp
      ? "PUBLIC_BASE_URL must use https: or http:"
      : "PUBLIC_BASE_URL must use https: (http: is allowed only when NODE_ENV=development)";
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    return "PUBLIC_BASE_URL must be an origin only, with no path, query or fragment";
  }
  return undefined;
}
