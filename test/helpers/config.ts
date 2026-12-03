import { loadConfig, type Config } from "../../src/config.js";

export const TEST_CONSUMER_KEY = "octoroster-test-key";
export const TEST_SHARED_SECRET = "test-shared-secret";
export const TEST_BASE_URL = "https://octoroster.example.edu";

/** A valid Config for tests, built through the real loader. */
export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    PUBLIC_BASE_URL: TEST_BASE_URL,
    MONGODB_URI: "mongodb://127.0.0.1:27017/unused",
    LTI_CONSUMER_KEY: TEST_CONSUMER_KEY,
    LTI_SHARED_SECRET: TEST_SHARED_SECRET,
    GITHUB_CLIENT_ID: "test-client-id",
    GITHUB_CLIENT_SECRET: "test-client-secret",
    TOKEN_SECRET: Buffer.alloc(32, 3).toString("base64"),
    ...env,
  });
}
