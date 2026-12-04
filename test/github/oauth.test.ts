import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import {
  GithubOAuthError,
  createGithubClient,
  createPkcePair,
  pkceChallenge,
  type FetchLike,
} from "../../src/github/oauth.js";

const CLIENT_ID = "Iv1.testclientid";
const CLIENT_SECRET = "test-client-secret-value";
const BASE = "https://octoroster.example.edu";
const CODE = "gh-code-1234567890";
const TOKEN = "gho_testAccessToken0123456789";
const VERIFIER = "pkceVerifierTestValue0123456789abcdefghijkl";
const CHALLENGE = "challengeTestValue0123456789abcdefghijklmn";

interface Call {
  url: string;
  init: RequestInit;
}

/** A fetch stub that records calls and answers with `respond`. */
function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init = {}) => {
    const call = { url: String(input), init };
    calls.push(call);
    return respond(call);
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function client(fetch: FetchLike) {
  return createGithubClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    publicBaseUrl: BASE,
    fetch,
  });
}

/**
 * Fragments of the secrets: a leak can be partial (JSON parse errors quote
 * about 10 characters around the failure, e.g. "gho_testAc").
 */
const SECRET_FRAGMENTS = [CODE, CLIENT_SECRET, TOKEN, VERIFIER].map((v) =>
  v.slice(0, 8),
);

function expectNoSecrets(err: unknown): void {
  const text = errorText(err);
  for (const fragment of SECRET_FRAGMENTS) {
    expect(text).not.toContain(fragment);
  }
}

/**
 * Everything an error could leak through. inspect() covers the message,
 * stack, own fields and the whole cause chain; JSON is what a structured
 * logger would write.
 */
function errorText(err: unknown): string {
  return [inspect(err, { depth: 10 }), JSON.stringify(err)].join("\n");
}

async function caught(promise: Promise<unknown>): Promise<GithubOAuthError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(GithubOAuthError);
    return err as GithubOAuthError;
  }
  throw new Error("expected the call to fail");
}

describe("PKCE", () => {
  it("matches the RFC 7636 Appendix B example", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("creates a fresh 43-character base64url verifier and its challenge", () => {
    const a = createPkcePair();
    const b = createPkcePair();
    for (const { verifier, challenge } of [a, b]) {
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(challenge).toBe(pkceChallenge(verifier));
      expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(a.verifier).not.toBe(b.verifier);
  });
});

describe("authorizeUrl", () => {
  it("has client_id, redirect_uri, state and prompt, and no scope", () => {
    const url = new URL(
      client(stubFetch(() => json({})).fetch).authorizeUrl(
        "st&ate=1",
        CHALLENGE,
      ),
    );
    expect(url.origin + url.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: `${BASE}/github/callback`,
      state: "st&ate=1",
      // Always show GitHub's account picker, so students see which account
      // they are about to link (it can't be changed afterwards).
      prompt: "select_account",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
    });
    expect(url.searchParams.has("scope")).toBe(false);
  });
});

describe("exchangeCode", () => {
  it("POSTs the code to GitHub's token endpoint and returns the token", async () => {
    const { fetch, calls } = stubFetch(() =>
      json({ access_token: TOKEN, token_type: "bearer", scope: "" }),
    );
    expect(await client(fetch).exchangeCode(CODE, VERIFIER)).toBe(TOKEN);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("https://github.com/login/oauth/access_token");
    expect(call?.init.method).toBe("POST");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(
      Object.fromEntries(new URLSearchParams(call?.init.body as string)),
    ).toEqual({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code: CODE,
      code_verifier: VERIFIER,
      redirect_uri: `${BASE}/github/callback`,
    });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns error=bad_verification_code (sent with HTTP 200) into a bad-code error", async () => {
    const { fetch } = stubFetch(() =>
      json({
        error: "bad_verification_code",
        error_description: "The code passed is incorrect or expired.",
        error_uri: "https://docs.github.com/...",
      }),
    );
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("bad-code");
    expect(err.githubError).toBe("bad_verification_code");
  });

  it("turns other OAuth errors into oauth-error with GitHub's code", async () => {
    const { fetch } = stubFetch(() =>
      json({ error: "incorrect_client_credentials" }),
    );
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("oauth-error");
    expect(err.githubError).toBe("incorrect_client_credentials");
  });

  it("turns a non-200 status into an http error", async () => {
    const { fetch } = stubFetch(() => json({ message: "oops" }, 502));
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("http");
    expect(err.status).toBe(502);
  });

  it.each([
    ["not JSON", () => new Response(`access_token=${TOKEN}&scope=`)],
    ["no access_token", () => json({ token_type: "bearer" })],
    ["an empty access_token", () => json({ access_token: "" })],
    ["a JSON array", () => json([TOKEN])],
  ])("turns a response with %s into a malformed error", async (_l, make) => {
    const { fetch } = stubFetch(make);
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("malformed");
  });

  it("turns a network failure into a network error", async () => {
    const { fetch } = stubFetch(() => {
      throw new TypeError(`fetch failed for ${CODE}`);
    });
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("network");
  });

  it("never puts the code, client secret or token in an error", async () => {
    const responses: (() => Response)[] = [
      // Not JSON, with the token where parsing fails.
      () => new Response(`access_token=${TOKEN}&scope=`),
      () => new Response(`{"access_token": ${TOKEN}}`),
      () => new Response(TOKEN),
      // GitHub's error fields echoing request data.
      () => json({ error: "bad_verification_code", error_description: CODE }),
      () => json({ error: `bad ${CODE} ${CLIENT_SECRET}` }),
      () => json({ access_token: "" }),
      () =>
        new Response(`<html>${CLIENT_SECRET} ${CODE}</html>`, { status: 500 }),
      () => {
        throw new TypeError(`fetch failed ${CODE} ${CLIENT_SECRET}`);
      },
    ];
    for (const respond of responses) {
      const { fetch } = stubFetch(respond);
      expectNoSecrets(await caught(client(fetch).exchangeCode(CODE, VERIFIER)));
    }
  });

  it("reports an unrecognizable error code as unknown", async () => {
    const { fetch } = stubFetch(() => json({ error: "Bad Thing <b>" }));
    const err = await caught(client(fetch).exchangeCode(CODE, VERIFIER));
    expect(err.kind).toBe("oauth-error");
    expect(err.githubError).toBe("unknown");
  });
});

describe("fetchUser", () => {
  it("GETs /user with the token and returns only id and login", async () => {
    const { fetch, calls } = stubFetch(() =>
      json({ id: 583231, login: "octocat", name: "The Octocat", email: null }),
    );
    expect(await client(fetch).fetchUser(TOKEN)).toEqual({
      id: 583231,
      login: "octocat",
    });

    const [call] = calls;
    expect(call?.url).toBe("https://api.github.com/user");
    expect(call?.init.method ?? "GET").toBe("GET");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("x-github-api-version")).toBe("2022-11-28");
    expect(headers.get("user-agent")).toBe("Octoroster");
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns a 401 into an http error", async () => {
    const { fetch } = stubFetch(() =>
      json({ message: "Bad credentials" }, 401),
    );
    const err = await caught(client(fetch).fetchUser(TOKEN));
    expect(err.kind).toBe("http");
    expect(err.status).toBe(401);
  });

  it.each([
    ["a string id", { id: "583231", login: "octocat" }],
    ["a non-integer id", { id: 1.5, login: "octocat" }],
    ["a zero id", { id: 0, login: "octocat" }],
    ["no login", { id: 583231 }],
    ["an empty login", { id: 583231, login: "" }],
  ])("turns a user with %s into a malformed error", async (_l, body) => {
    const { fetch } = stubFetch(() => json(body));
    const err = await caught(client(fetch).fetchUser(TOKEN));
    expect(err.kind).toBe("malformed");
  });

  it("never puts the token in an error", async () => {
    const responses: (() => Response)[] = [
      () => json({ message: `bad ${TOKEN}` }, 401),
      () => new Response(TOKEN),
      () => new Response(`{"login": ${TOKEN}}`),
      () => {
        throw new TypeError(`fetch failed ${TOKEN}`);
      },
    ];
    for (const respond of responses) {
      const { fetch } = stubFetch(respond);
      expectNoSecrets(await caught(client(fetch).fetchUser(TOKEN)));
    }
  });
});
