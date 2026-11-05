import {defineConfig} from '@playwright/test';

// Office and the API are mocked in this suite. No database or provider is used.
export default defineConfig({
  testDir: '.', testMatch: 'word-addin.spec.ts',
  outputDir: './word-addin-test-results',
  workers: 1, retries: 0, timeout: 60_000,
  expect: {timeout: 15_000},
  use: {baseURL: 'http://localhost:3320', trace: 'retain-on-failure'},
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({
    name: browserName, use: {browserName: browserName as 'chromium' | 'firefox' | 'webkit', viewport: {width: 360, height: 800}},
  })),
  webServer: {
    env: {SOMVERBA_WORD_E2E: '1'},
    command: 'node node_modules/next/dist/bin/next dev --port 3320',
    cwd: '../apps/website', url: 'http://localhost:3320/en/contact',
    reuseExistingServer: !process.env.CI, timeout: 180_000,
  },
});
