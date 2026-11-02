import {defineConfig} from '@playwright/test';
import base from './postgres.config';

// Both the frontend and private API run in workerd, including server-side auth.
export default defineConfig({
  ...base,
  outputDir: './postgres-workers-test-results',
  webServer: [
    {
      command: 'node test/browser.mjs', cwd: '../apps/website',
      url: 'http://localhost:3200/api/postgres/auth/get-session', reuseExistingServer: false, timeout: 180000,
      env: {
        CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false',
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'true',
        CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: 'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test',
      },
    },
  ],
});
