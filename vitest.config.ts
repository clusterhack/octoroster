import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/globalSetup.ts"],
    // First run downloads the pinned MongoDB binary (see test/helpers/mongo.ts).
    hookTimeout: 120_000,
    environment: "node",
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The spec's targets (SC 14): `npm run test:coverage` fails below them.
      thresholds: {
        lines: 80,
        "src/lti/**": { lines: 90 },
        "src/lib/**": { lines: 90 },
        "src/github/**": { lines: 90 },
        "src/roster/**": { lines: 90 },
      },
    },
  },
});
