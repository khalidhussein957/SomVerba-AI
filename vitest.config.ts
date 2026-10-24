import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./website/src", import.meta.url)),
      "@convex": fileURLToPath(new URL("./convex", import.meta.url)),
    },
  },
  test: {
    environment: "edge-runtime",
    include: ["e2e/**/*.test.ts", "convex/**/*.test.ts", "website/src/**/*.test.ts"],
    server: { deps: { inline: ["convex-test"] } },
    // Tests that run "use node" actions load the provider SDKs, which
    // can exceed the 5s default on a cold run.
    testTimeout: 30_000,
  },
});
