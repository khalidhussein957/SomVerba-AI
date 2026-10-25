# Browser regression tests

The browser suite uses the real PostgreSQL API and Better Auth against disposable local PostgreSQL. It starts a production Next.js build on port 3200 and leaves the normal development server on port 3000 untouched.

Install root and website dependencies, start the disposable PostgreSQL container described in NEON-MIGRATION.md, and install engines with `bun x playwright install chromium firefox webkit`. Then run from the repository root:

```sh
bun run e2e:postgres
bun run e2e:postgres --project=chromium
bun run e2e:postgres --project=firefox --project=webkit
bun run e2e:postgres --project=mobile-chromium --project=mobile-webkit
```

`postgres.config.ts` includes every `postgres*.spec.ts`. Its setup validates the localhost-only database target, seeds synthetic verified users, and gives browser fixtures a generous document allowance. Production quotas are separately covered in PostgreSQL integration tests. An existing port-3200 server is rejected to avoid testing the wrong configuration.

Coverage includes proposal draft refresh/navigation/multiple-tab recovery, quota warnings, offline reconciliation, exact objective/question pairs, renewed review after edits, chapter approvals/evidence, rich editing and exports, collaboration/cursors/history, comments and permissions, main-app navigation, projects, AI error recovery, subscriptions and administrator denial. Tests use real persistence; narrowly scoped provider or transport mocks are labeled where no paid provider request is appropriate.

Shared `app-navigation.ts`, `page-errors.ts`, and `network.ts` remain test helpers. Failure traces live in `e2e/postgres-test-results`. Chromium, Firefox and WebKit run alongside Pixel and iPhone emulation. Emulation is not physical-device certification; see REAL-DEVICES.md.
