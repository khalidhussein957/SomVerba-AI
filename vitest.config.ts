import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./website/src", import.meta.url)),
    },
  },
  test: {
    environment: "edge-runtime",
    include: ["e2e/**/*.test.ts", "shared/**/*.test.ts", "website/src/**/*.test.ts"],
    // Tests that run "use node" actions load the provider SDKs, which
    // can exceed the 5s default on a cold run.
    testTimeout: 30_000,
  },
});
