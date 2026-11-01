# Browser regression tests

The browser suite uses the real PostgreSQL API and Better Auth against disposable local PostgreSQL. CI runs the generated OpenNext web Worker on port 3200 and the private Hono API Worker on port 8787. The normal development server on port 3000 stays untouched.

Install workspace dependencies once with `pnpm install --frozen-lockfile` at the root, start disposable PostgreSQL on `127.0.0.1:55432` with database `somverba_test` and password `local-test-only`, and install engines with `pnpm exec playwright install chromium firefox webkit`. Then run from the repository root:

```sh
pnpm --filter website build:worker
pnpm exec playwright test -c e2e/postgres-workers.config.ts
pnpm exec playwright test -c e2e/postgres-workers.config.ts --project=chromium
pnpm exec playwright test -c e2e/postgres-workers.config.ts --project=firefox --project=webkit
pnpm exec playwright test -c e2e/postgres-workers.config.ts --project=mobile-chromium --project=mobile-webkit
```

`postgres.config.ts` includes every `postgres*.spec.ts`. Its setup validates the localhost-only database target, seeds synthetic verified users, and gives browser fixtures a generous document allowance. Production quotas are separately covered in PostgreSQL integration tests. An existing port-3200 server is rejected to avoid testing the wrong configuration.

The Worker configuration inherits these tests and setup but replaces the server with `apps/website/test/browser.mjs`, which starts both local Workers with an explicit empty environment file and local database binding. Test contexts provide synthetic Cloudflare client IPs so separate clients do not share a local rate-limit bucket; production Cloudflare supplies this header itself. Rebuild `build:worker` after frontend changes. See CLOUDFLARE.md for supported artifact-build platforms.

For the embedded Node development fallback, `pnpm run e2e:postgres` still builds and starts Next.js directly. CI runs one authentication smoke test on that fallback; the full matrix targets both Workers.

Coverage includes proposal draft refresh/navigation/multiple-tab recovery, quota warnings, offline reconciliation, exact objective/question pairs, renewed review after edits, chapter approvals/evidence, rich editing and exports, collaboration/cursors/history, comments and permissions, main-app navigation, projects, AI error recovery, subscriptions and administrator denial. Tests use real persistence; narrowly scoped provider or transport mocks are labeled where no paid provider request is appropriate.

Shared `app-navigation.ts`, `page-errors.ts`, and `network.ts` remain test helpers. Worker failure traces live in `e2e/postgres-workers-test-results`; Node fallback traces use `e2e/postgres-test-results`. Chromium, Firefox and WebKit run alongside Pixel and iPhone emulation. Emulation is not physical-device certification; see REAL-DEVICES.md.
