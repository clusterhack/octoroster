// GitHub OAuth App client (web application flow). Requests no scopes: the
// token only lets us read the user's public id and login once, after which
// the caller throws it away.
//
// Nothing here logs. Errors carry only safe details (a kind, the HTTP
// status, GitHub's error code), never codes, secrets, tokens or response
// text.

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

/** Per-request limit, so a stalled GitHub can't hold a callback open. */
export const GITHUB_TIMEOUT_MS = 10_000;

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type GithubErrorKind =
  /** GitHub rejected the code (wrong, expired or already used). */
  | "bad-code"
  /** Any other OAuth error, e.g. incorrect_client_credentials. */
  | "oauth-error"
  /** GitHub answered with a non-200 status. */
  | "http"
  /** The response wasn't the JSON we expect. */
  | "malformed"
  /** No response: network failure or timeout. */
  | "network";

export class GithubOAuthError extends Error {
  readonly kind: GithubErrorKind;
  /** HTTP status, for "http" errors. */
  readonly status?: number;
  /** GitHub's error code (e.g. "bad_verification_code"), if it sent one. */
  readonly githubError?: string;

  constructor(
    kind: GithubErrorKind,
    details: { status?: number; githubError?: string; errName?: string } = {},
  ) {
    const parts = [
      details.status !== undefined ? `status ${String(details.status)}` : "",
      details.githubError ?? "",
      details.errName ?? "",
    ].filter(Boolean);
    super(
      `GitHub OAuth ${kind}${parts.length ? ` (${parts.join(", ")})` : ""}`,
    );
    this.name = "GithubOAuthError";
    this.kind = kind;
    if (details.status !== undefined) this.status = details.status;
    if (details.githubError !== undefined) {
      this.githubError = details.githubError;
    }
  }
}

export interface GithubUser {
  id: number;
  login: string;
}

export interface GithubClientOptions {
  clientId: string;
  clientSecret: string;
  /** The redirect URI is built from this, never from request headers. */
  publicBaseUrl: string;
  fetch?: FetchLike;
}

export interface GithubClient {
  authorizeUrl(state: string): string;
  /** Exchanges a callback code for an access token. */
  exchangeCode(code: string): Promise<string>;
  /** Reads the token's user. */
  fetchUser(token: string): Promise<GithubUser>;
}

// GitHub's OAuth error codes are short snake_case words; anything else is
// not passed on, in case it echoes request data.
const SAFE_ERROR_CODE = /^[a-z_]{1,64}$/;

type JsonObject = Record<string, unknown>;

async function request(
  fetch: FetchLike,
  url: string,
  init: RequestInit,
): Promise<JsonObject> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (err) {
    // The error name only (TypeError, TimeoutError): messages can include
    // request details.
    throw new GithubOAuthError("network", {
      errName: err instanceof Error ? err.name : typeof err,
    });
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    throw new GithubOAuthError("http", { status: res.status });
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    // Not the parse error itself: its message quotes the response text,
    // which may contain a token.
    throw new GithubOAuthError("malformed");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new GithubOAuthError("malformed");
  }
  return body as JsonObject;
}

export function createGithubClient(options: GithubClientOptions): GithubClient {
  const fetch = options.fetch ?? globalThis.fetch;
  const redirectUri = `${options.publicBaseUrl}/github/callback`;

  return {
    authorizeUrl(state) {
      const url = new URL(AUTHORIZE_URL);
      url.searchParams.set("client_id", options.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      // Always show GitHub's account picker, so students see which account
      // they are about to link: a link can't be changed afterwards. The
      // callback still trusts only the user /user returns.
      url.searchParams.set("prompt", "select_account");
      return url.href;
    },

    async exchangeCode(code) {
      const body = await request(fetch, TOKEN_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: options.clientId,
          client_secret: options.clientSecret,
          code,
          redirect_uri: redirectUri,
        }).toString(),
      });
      // GitHub reports OAuth errors with HTTP 200 and an `error` field.
      if (body.error !== undefined) {
        const githubError =
          typeof body.error === "string" && SAFE_ERROR_CODE.test(body.error)
            ? body.error
            : "unknown";
        throw new GithubOAuthError(
          githubError === "bad_verification_code" ? "bad-code" : "oauth-error",
          { githubError },
        );
      }
      const token = body.access_token;
      if (typeof token !== "string" || token === "") {
        throw new GithubOAuthError("malformed");
      }
      return token;
    },

    async fetchUser(token) {
      const body = await request(fetch, USER_URL, {
        method: "GET",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "Octoroster",
          "x-github-api-version": "2022-11-28",
        },
      });
      const { id, login } = body;
      if (
        typeof id !== "number" ||
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        typeof login !== "string" ||
        login === ""
      ) {
        throw new GithubOAuthError("malformed");
      }
      return { id, login };
    },
  };
}
