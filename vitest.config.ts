import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["e2e/**/*.test.ts", "convex/**/*.test.ts", "website/src/**/*.test.ts"],
    server: { deps: { inline: ["convex-test"] } },
    // Tests that run "use node" actions load the provider SDKs, which
    // can exceed the 5s default on a cold run.
    testTimeout: 30_000,
  },
});
