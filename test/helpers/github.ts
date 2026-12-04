// A fake GitHub for route tests: answers the token exchange and GET /user
// the way GitHub does, and records what the app sent.
import type { FetchLike } from "../../src/github/oauth.js";

export interface FakeGithubAccount {
  id: number;
  login: string;
}

export interface FakeGithub {
  fetch: FetchLike;
  /** Bodies of token-exchange requests, decoded. */
  exchanges: Record<string, string>[];
  /** Number of requests per URL. */
  calls: string[];
  /** Makes the next sign-in with `code` return `account`. */
  willSignIn(code: string, account: FakeGithubAccount): void;
  /** Makes the token endpoint answer with this JSON (or status). */
  failTokenWith(response: { status?: number; body?: unknown }): void;
  failUserWith(status: number): void;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function fakeGithub(): FakeGithub {
  const byCode = new Map<string, FakeGithubAccount>();
  const byToken = new Map<string, FakeGithubAccount>();
  let tokenFailure: { status?: number; body?: unknown } | null = null;
  let userFailure: number | null = null;
  let issued = 0;

  const fake: FakeGithub = {
    exchanges: [],
    calls: [],
    willSignIn(code, account) {
      byCode.set(code, account);
    },
    failTokenWith(response) {
      tokenFailure = response;
    },
    failUserWith(status) {
      userFailure = status;
    },
    fetch: (input, init = {}) => Promise.resolve(respond(String(input), init)),
  };

  function respond(url: string, init: RequestInit): Response {
    fake.calls.push(url);
    if (url === "https://github.com/login/oauth/access_token") {
      const body = Object.fromEntries(new URLSearchParams(init.body as string));
      fake.exchanges.push(body);
      if (tokenFailure) {
        return json(tokenFailure.body ?? {}, tokenFailure.status ?? 200);
      }
      const account = byCode.get(body.code ?? "");
      if (!account) return json({ error: "bad_verification_code" });
      byCode.delete(body.code ?? "");
      const token = `gho_fakeToken${String(++issued).padStart(20, "0")}`;
      byToken.set(token, account);
      return json({ access_token: token, token_type: "bearer", scope: "" });
    }
    if (url === "https://api.github.com/user") {
      if (userFailure) return json({ message: "nope" }, userFailure);
      const auth = new Headers(init.headers).get("authorization") ?? "";
      const account = byToken.get(auth.replace(/^Bearer /, ""));
      if (!account) return json({ message: "Bad credentials" }, 401);
      return json({ ...account, name: "Someone", email: null });
    }
    return json({ message: "Not Found" }, 404);
  }
  return fake;
}

/** Every token the fake issued so far, for "never stored or logged" checks. */
export function issuedTokenPattern(): RegExp {
  return /gho_fakeToken\d{20}/;
}
