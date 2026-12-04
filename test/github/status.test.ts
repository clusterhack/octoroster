import { runInNewContext } from "node:vm";
import type { LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkGithub } from "../../src/db/users.js";
import { TOKEN_TTL_MS } from "../../src/lib/token.js";
import {
  LINK_EXPIRED,
  LINK_STATUS_SCRIPT,
  launchPage,
} from "../../src/views/launch.js";
import { testConfig } from "../helpers/config.js";
import { githubTestApp, type GithubTestApp } from "../helpers/githubApp.js";
import { canvasLaunchParams, formBody, signLaunch } from "../helpers/lti.js";

const NOW = new Date("2027-01-15T10:00:00Z");
const config = testConfig();
const OCTOCAT = { id: 583231, login: "octocat" };

let t: GithubTestApp;

beforeEach(async () => {
  t = await githubTestApp(config, NOW);
});

afterEach(async () => {
  await t.cleanup();
});

function status(token?: string) {
  return t.app.inject({
    method: "GET",
    url:
      token === undefined
        ? "/api/link-status"
        : `/api/link-status?t=${encodeURIComponent(token)}`,
  });
}

describe("GET /api/link-status", () => {
  it("reports an unlinked user", async () => {
    const { token } = await t.launchedUser();
    const res = await status(token);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/json/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(res.json()).toEqual({ linked: false });
  });

  it("reports the linked login, and nothing else about the account", async () => {
    const { user, token } = await t.launchedUser();
    await linkGithub(t.db, user._id, OCTOCAT, NOW);
    const res = await status(token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ linked: true, github: { login: "octocat" } });
  });

  it("still answers with a token that /github/start has used", async () => {
    const { token } = await t.launchedUser();
    expect((await t.signIn(token, OCTOCAT)).statusCode).toBe(200);
    expect((await status(token)).json()).toEqual({
      linked: true,
      github: { login: "octocat" },
    });
  });

  it.each([
    ["no token", undefined],
    ["a malformed token", "not-a-token"],
    ["a tampered token", "TAMPER"],
    ["a token just past its 30-minute TTL", "EXPIRED"],
    ["a token for a user that no longer exists", "DELETED"],
  ])("refuses %s with 401", async (_l, kind) => {
    const { user, token } = await t.launchedUser("ts123", {
      signedAt:
        kind === "EXPIRED" ? new Date(NOW.getTime() - TOKEN_TTL_MS - 1) : NOW,
    });
    if (kind === "DELETED") {
      await t.db.collection("users").deleteOne({ _id: user._id });
    }
    const sent =
      kind === "TAMPER"
        ? `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`
        : kind === "EXPIRED" || kind === "DELETED"
          ? token
          : kind;
    const res = await status(sent);
    expect(res.statusCode).toBe(401);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ error: "link-expired" });
  });

  it("never logs the token", async () => {
    const { token } = await t.launchedUser();
    await status(token);
    await status(`${token}x`);
    expect(t.logLines.join("\n")).not.toContain(token);
  });
});

describe("cookies across launch → start → callback → status (SC 11)", () => {
  it("sets none in the Canvas iframe, and only the sign-in cookie on /github", async () => {
    const responses: [string, LightMyRequestResponse][] = [];

    const launch = await t.app.inject({
      method: "POST",
      url: "/lti/launch",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: formBody(
        signLaunch(canvasLaunchParams(), { nowMs: NOW.getTime() }),
      ),
    });
    expect(launch.statusCode, launch.body).toBe(200);
    responses.push(["launch", launch]);
    const token = /data-token="([^"]+)"/.exec(launch.body)?.[1] ?? "";
    expect(launch.body).toContain(`href="/github/start?t=${token}"`);

    const before = await status(token);
    responses.push(["status (before)", before]);
    expect(before.json()).toEqual({ linked: false });

    const { res: start, state, cookie } = await t.startedSignIn(token);
    responses.push(["start", start]);
    t.gh.willSignIn("code-1", OCTOCAT);
    const callback = await t.callback({ code: "code-1", state }, cookie);
    expect(callback.statusCode).toBe(200);
    responses.push(["callback", callback]);

    const after = await status(token);
    responses.push(["status (after)", after]);
    expect(after.json()).toEqual({
      linked: true,
      github: { login: "octocat" },
    });

    for (const [name, res] of responses) {
      const setCookie = res.headers["set-cookie"];
      if (name === "start" || name === "callback") {
        const cookies = [setCookie ?? []].flat();
        expect(cookies, name).toHaveLength(1);
        expect(cookies[0], name).toMatch(/^octoroster_oauth=/);
        expect(cookies[0], name).toContain("Path=/github");
      } else {
        expect(setCookie, name).toBeUndefined();
      }
    }
  });
});

describe("the launch page's Check status button", () => {
  const user = {
    _id: null as never,
    platformGuid: "guid-1",
    canvasLoginId: "ts123",
    ltiUserId: "lti-ts123",
    canvasUserId: "1",
    name: "Test Student",
    givenName: null,
    familyName: null,
    email: null,
    sourcedId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const course = {
    _id: null as never,
    platformGuid: "guid-1",
    contextId: "ctx-1",
    canvasCourseId: null,
    title: "Intro",
    label: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const unlinkedPage = String(
    launchPage({ user, course, roles: ["Learner"], token: "tok.en_1-2" }),
  );

  it("is on the unlinked page, hidden, with the token and expired message", () => {
    const button = /<button [^>]*id="check-status"[^>]*>/.exec(unlinkedPage);
    expect(button?.[0]).toContain(" hidden");
    expect(button?.[0]).toContain('data-token="tok.en_1-2"');
    expect(button?.[0]).toContain(`data-expired="${LINK_EXPIRED}"`);
    expect(unlinkedPage).toContain('id="proceed"');
    expect(unlinkedPage).toMatch(/<p id="link-status" role="status"/);
    expect(unlinkedPage).toContain(String(LINK_STATUS_SCRIPT));
  });

  it("isn't on the page of a linked user", () => {
    const page = String(
      launchPage({
        user: { ...user, github: { ...OCTOCAT, linkedAt: NOW } },
        course,
        roles: ["Learner"],
        token: "tok",
      }),
    );
    expect(page).not.toContain("check-status");
    expect(page).not.toContain("<script");
  });

  it("writes only through textContent", () => {
    const source = String(LINK_STATUS_SCRIPT);
    expect(source).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write/,
    );
  });

  // Runs the real script against a minimal fake DOM.
  interface FakeElement {
    hidden: boolean;
    disabled: boolean;
    textContent: string;
    dataset: Record<string, string>;
    listeners: Record<string, (() => void)[]>;
    addEventListener(type: string, fn: () => void): void;
    fire(type: string): void;
  }

  function element(dataset: Record<string, string> = {}): FakeElement {
    return {
      hidden: false,
      disabled: false,
      textContent: "",
      dataset,
      listeners: {},
      addEventListener(type, fn) {
        (this.listeners[type] ??= []).push(fn);
      },
      fire(type) {
        for (const fn of this.listeners[type] ?? []) fn();
      },
    };
  }

  function runScript(
    answer: () => Promise<{ status: number; body?: unknown }>,
  ) {
    const els = {
      "check-status": element({ token: "tok.en_1-2", expired: LINK_EXPIRED }),
      proceed: element(),
      "link-status": element(),
      "github-login": element(),
      "link-steps": element(),
    };
    els["check-status"].hidden = true;
    els["github-login"].textContent = "Not linked yet";
    const requests: { url: string; init: unknown }[] = [];
    const source = String(LINK_STATUS_SCRIPT).replace(
      /^<script>|<\/script>$/g,
      "",
    );
    runInNewContext(source, {
      document: {
        getElementById: (id: string) => els[id as keyof typeof els] ?? null,
      },
      fetch: async (url: string, init: unknown) => {
        requests.push({ url, init });
        const { status: code, body } = await answer();
        return {
          status: code,
          ok: code >= 200 && code < 300,
          json: () => Promise.resolve(body),
        };
      },
      encodeURIComponent,
    });
    return { els, requests };
  }

  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("appears once Proceed is clicked (or middle-clicked)", () => {
    for (const type of ["click", "auxclick"]) {
      const { els } = runScript(() => Promise.resolve({ status: 200 }));
      expect(els["check-status"].hidden).toBe(true);
      els.proceed.fire(type);
      expect(els["check-status"].hidden).toBe(false);
    }
  });

  it("asks the API with the token and shows the linked login", async () => {
    const { els, requests } = runScript(() =>
      Promise.resolve({
        status: 200,
        body: { linked: true, github: { login: "<b>octocat</b>" } },
      }),
    );
    els.proceed.fire("click");
    els["check-status"].fire("click");
    await settle();

    expect(requests).toEqual([
      {
        url: "/api/link-status?t=tok.en_1-2",
        init: { cache: "no-store", credentials: "omit" },
      },
    ]);
    // textContent: the login is shown literally, never parsed.
    expect(els["github-login"].textContent).toBe("<b>octocat</b>");
    expect(els["link-steps"].hidden).toBe(true);
    expect(els["check-status"].hidden).toBe(true);
    expect(els["link-status"].textContent).toContain("contact course staff");
  });

  it("says when the account isn't linked yet, and lets the user check again", async () => {
    const { els } = runScript(() =>
      Promise.resolve({ status: 200, body: { linked: false } }),
    );
    els["check-status"].fire("click");
    await settle();
    expect(els["link-status"].textContent).toContain("Not linked yet");
    expect(els["check-status"].disabled).toBe(false);
    expect(els["github-login"].textContent).toBe("Not linked yet");
  });

  it("shows the expired-link message on a 401", async () => {
    const { els } = runScript(() =>
      Promise.resolve({ status: 401, body: { error: "link-expired" } }),
    );
    els["check-status"].fire("click");
    await settle();
    expect(els["link-status"].textContent).toBe(LINK_EXPIRED);
    expect(els["check-status"].hidden).toBe(true);
    expect(els["link-steps"].hidden).toBe(true);
  });

  it.each([
    ["a server error", () => Promise.resolve({ status: 500 })],
    ["a network failure", () => Promise.reject(new TypeError("offline"))],
  ])("asks the user to try again after %s", async (_l, answer) => {
    const { els } = runScript(answer);
    els["check-status"].fire("click");
    await settle();
    expect(els["link-status"].textContent).toContain("try again");
    expect(els["check-status"].disabled).toBe(false);
  });
});
