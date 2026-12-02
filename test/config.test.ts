import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

// 32 bytes of 0x01, base64-encoded.
const TOKEN_SECRET_32 = Buffer.alloc(32, 1).toString("base64");

function validEnv(): Record<string, string | undefined> {
  return {
    PUBLIC_BASE_URL: "https://octoroster.example.edu",
    MONGODB_URI:
      "mongodb://octoroster:s3cret@127.0.0.1:27017/octoroster?authSource=octoroster",
    LTI_CONSUMER_KEY: "octoroster-key",
    LTI_SHARED_SECRET: "lti-shared-secret-value",
    GITHUB_CLIENT_ID: "Iv1.0123456789abcdef",
    GITHUB_CLIENT_SECRET: "github-client-secret-value",
    TOKEN_SECRET: TOKEN_SECRET_32,
  };
}

function problemsFor(
  env: Record<string, string | undefined>,
): readonly string[] {
  try {
    loadConfig(env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as ConfigError).problems;
  }
  throw new Error("expected loadConfig to throw");
}

function messageFor(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("expected loadConfig to throw");
}

describe("loadConfig: valid input", () => {
  it("parses a complete production env", () => {
    const config = loadConfig(validEnv());
    expect(config.nodeEnv).toBe("production");
    expect(config.port).toBe(4000);
    expect(config.publicBaseUrl).toBe("https://octoroster.example.edu");
    expect(config.mongodbUri).toBe(validEnv().MONGODB_URI);
    expect(config.lti).toEqual({
      consumerKey: "octoroster-key",
      sharedSecret: "lti-shared-secret-value",
    });
    expect(config.github).toEqual({
      clientId: "Iv1.0123456789abcdef",
      clientSecret: "github-client-secret-value",
    });
    expect(config.tokenSecret).toEqual(Buffer.alloc(32, 1));
  });

  it("accepts an explicit PORT", () => {
    expect(loadConfig({ ...validEnv(), PORT: "8080" }).port).toBe(8080);
  });

  it("strips a trailing slash from PUBLIC_BASE_URL", () => {
    const config = loadConfig({
      ...validEnv(),
      PUBLIC_BASE_URL: "https://octoroster.example.edu/",
    });
    expect(config.publicBaseUrl).toBe("https://octoroster.example.edu");
  });

  it("allows an http PUBLIC_BASE_URL only in development", () => {
    const env = { ...validEnv(), PUBLIC_BASE_URL: "http://localhost:4000" };
    expect(problemsFor(env)).toEqual([
      expect.stringContaining("PUBLIC_BASE_URL"),
    ]);
    const config = loadConfig({ ...env, NODE_ENV: "development" });
    expect(config.nodeEnv).toBe("development");
    expect(config.publicBaseUrl).toBe("http://localhost:4000");
  });

  it("trims surrounding whitespace from values", () => {
    const config = loadConfig({
      ...validEnv(),
      LTI_CONSUMER_KEY: "  octoroster-key \n",
    });
    expect(config.lti.consumerKey).toBe("octoroster-key");
  });

  it("accepts a mongodb+srv URI", () => {
    const uri = "mongodb+srv://u:p@cluster.example.net/octoroster";
    expect(loadConfig({ ...validEnv(), MONGODB_URI: uri }).mongodbUri).toBe(
      uri,
    );
  });

  it("returns a frozen config", () => {
    const config = loadConfig(validEnv());
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.lti)).toBe(true);
    expect(Object.isFrozen(config.github)).toBe(true);
  });
});

describe("loadConfig: invalid input", () => {
  it("lists every missing required variable at once", () => {
    const problems = problemsFor({});
    for (const name of [
      "PUBLIC_BASE_URL",
      "MONGODB_URI",
      "LTI_CONSUMER_KEY",
      "LTI_SHARED_SECRET",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "TOKEN_SECRET",
    ]) {
      expect(problems).toContainEqual(expect.stringContaining(name));
    }
    expect(problems).toHaveLength(7);
  });

  it("treats empty and whitespace-only values as missing", () => {
    const problems = problemsFor({ ...validEnv(), GITHUB_CLIENT_ID: "  " });
    expect(problems).toEqual([expect.stringContaining("GITHUB_CLIENT_ID")]);
  });

  it.each(["abc", "0", "65536", "80.5", "-1", "4000x"])(
    "rejects PORT=%j",
    (port) => {
      expect(problemsFor({ ...validEnv(), PORT: port })).toEqual([
        expect.stringContaining("PORT"),
      ]);
    },
  );

  it.each([
    "not a url",
    "ftp://octoroster.example.edu",
    "https://octoroster.example.edu/app",
    "https://octoroster.example.edu/?x=1",
    "https://octoroster.example.edu/#frag",
  ])("rejects PUBLIC_BASE_URL=%j", (url) => {
    expect(problemsFor({ ...validEnv(), PUBLIC_BASE_URL: url })).toEqual([
      expect.stringContaining("PUBLIC_BASE_URL"),
    ]);
  });

  it("rejects a non-http(s) PUBLIC_BASE_URL even in development", () => {
    const env = {
      ...validEnv(),
      NODE_ENV: "development",
      PUBLIC_BASE_URL: "ftp://localhost",
    };
    expect(problemsFor(env)).toEqual([
      expect.stringContaining("PUBLIC_BASE_URL"),
    ]);
  });

  it.each([
    "http://127.0.0.1:27017/octoroster",
    "mongodb://127.0.0.1:27017",
    "mongodb://127.0.0.1:27017/",
    "mongodb://127.0.0.1:27017/?authSource=admin",
  ])("rejects MONGODB_URI=%j (bad scheme or no database name)", (uri) => {
    expect(problemsFor({ ...validEnv(), MONGODB_URI: uri })).toEqual([
      expect.stringContaining("MONGODB_URI"),
    ]);
  });

  it("rejects a TOKEN_SECRET shorter than 32 bytes", () => {
    const short = Buffer.alloc(31, 1).toString("base64");
    expect(problemsFor({ ...validEnv(), TOKEN_SECRET: short })).toEqual([
      expect.stringContaining("TOKEN_SECRET"),
    ]);
  });

  it("rejects a TOKEN_SECRET that is not valid base64", () => {
    const notBase64 = "!".repeat(64);
    expect(problemsFor({ ...validEnv(), TOKEN_SECRET: notBase64 })).toEqual([
      expect.stringContaining("TOKEN_SECRET"),
    ]);
  });

  it("rejects an unknown NODE_ENV", () => {
    expect(problemsFor({ ...validEnv(), NODE_ENV: "prod" })).toEqual([
      expect.stringContaining("NODE_ENV"),
    ]);
  });

  it("rejects the CHANGE_ME placeholder from .env.example", () => {
    const problems = problemsFor({
      ...validEnv(),
      LTI_SHARED_SECRET: "CHANGE_ME",
      GITHUB_CLIENT_SECRET: "CHANGE_ME",
    });
    expect(problems).toHaveLength(2);
    expect(problems).toContainEqual(
      expect.stringContaining("LTI_SHARED_SECRET"),
    );
    expect(problems).toContainEqual(
      expect.stringContaining("GITHUB_CLIENT_SECRET"),
    );
  });
});

describe("loadConfig: secrets never appear in errors", () => {
  it("names a malformed MONGODB_URI without echoing it or its password", () => {
    const uri = "http://octoroster:hunter2-pw@127.0.0.1:27017/octoroster";
    const message = messageFor({ ...validEnv(), MONGODB_URI: uri });
    expect(message).toContain("MONGODB_URI");
    expect(message).not.toContain("hunter2-pw");
    expect(message).not.toContain(uri);
    expect(message).not.toContain("127.0.0.1");
  });

  it("does not echo any supplied value in the message", () => {
    const marker = "LEAKMARKER";
    const env = {
      NODE_ENV: `${marker}-env`,
      PORT: `${marker}-port`,
      PUBLIC_BASE_URL: `${marker}-url`,
      MONGODB_URI: `${marker}-mongo`,
      LTI_CONSUMER_KEY: "CHANGE_ME",
      LTI_SHARED_SECRET: "CHANGE_ME",
      GITHUB_CLIENT_ID: "CHANGE_ME",
      GITHUB_CLIENT_SECRET: "CHANGE_ME",
      TOKEN_SECRET: `${marker}!!`,
    };
    const message = messageFor(env);
    expect(message).not.toContain(marker);
    expect(problemsFor(env)).toHaveLength(9);
  });
});
