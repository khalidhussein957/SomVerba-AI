import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["convex/**/*.test.ts"],
    server: { deps: { inline: ["convex-test"] } },
    // Tests that run "use node" actions load the provider SDKs, which
    // can exceed the 5s default on a cold run.
    testTimeout: 30_000,
  },
});
