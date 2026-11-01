import { defineConfig, devices } from "@playwright/test";
export default defineConfig({ testDir: ".", testMatch: /postgres(?:-.*)?\.spec\.ts$/, globalSetup: "./setup-postgres.mjs",
  outputDir: "./postgres-test-results", workers: 1, retries: 0, timeout: 90000,
  expect: { timeout: 15000 }, reporter: "list",
  projects: [ { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
    { name: "mobile-webkit", use: { ...devices["iPhone 13"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } } ],
  use: { baseURL: "http://localhost:3200", trace: "retain-on-failure" },
  webServer: { command: "pnpm run build && pnpm run start -p 3200", cwd: "../apps/website", url: "http://localhost:3200/postgres",
    reuseExistingServer: false, timeout: 600000, env: {
      SOMVERBA_API_ORIGIN: '',
      NEON_DATABASE_URL: "postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test",
      NEON_AUTH_URL: "http://localhost:3200", NEON_AUTH_SECRET: "local-e2e-only-secret-at-least-thirty-two-characters",
    } },
});
