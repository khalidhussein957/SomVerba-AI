import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against a LOCAL Convex backend (never a real
 * deployment). One-time setup, from the repo root:
 *
 *   CONVEX_AGENT_MODE=anonymous npx convex dev   # leave running
 *   node e2e/setup-backend.mjs                   # env: E2E_TEST, AI_FAKE, keys
 *   website/.env.local:
 *     NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210
 *     NEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211
 *
 * Then: npx playwright test -c e2e
 *
 * CI (.github/workflows/ci.yml, job `e2e`) runs these same steps on
 * every PR and push to dev, against a throwaway local backend.
 */
export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // Flaky auth writes are retried inside the test (submitAuth); one
  // whole-test retry covers anything else the busy machine throws up.
  retries: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3100",
    viewport: { width: 1600, height: 900 },
    trace: "retain-on-failure",
  },
  // A production build, not `next dev`: on-demand compiles competed
  // with the local backend for CPU and pushed auth mutations past
  // Convex's 1s limit.
  webServer: {
    command: "bun run build && bun run start -- -p 3100",
    cwd: "../website",
    url: "http://localhost:3100",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
