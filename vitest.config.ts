import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": fileURLToPath(new URL("./apps/website/src", import.meta.url)),
    },
  },
  test: {
    setupFiles: ['./apps/website/test/i18n-default-setup.ts'],
    // Bound memory use when jsdom and provider SDK suites run together.
    maxWorkers: 2,
    // Transform the website dependency so resolve.dedupe shares the renderer's React.
    server: { deps: { inline: ["react-hook-form"] } },
    environment: "edge-runtime",
    include: ["e2e/**/*.test.ts", "shared/**/*.test.ts", "apps/website/src/**/*.test.ts"],
    // Tests that run "use node" actions load the provider SDKs, which
    // can exceed the 5s default on a cold run.
    testTimeout: 30_000,
  },
});
