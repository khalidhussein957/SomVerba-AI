# PostgreSQL / Neon application

The website and browser extension use PostgreSQL, Better Auth, and TanStack React Query. All application services use the PostgreSQL backend. Permanent tests verify the PostgreSQL/authentication/query dependencies, the shared query provider, and the authentication route.

The user selected a fresh start: no existing production data import is required. The retired backend source, browser harness and snapshot-import tooling have been removed.

## Migrated functionality

- Email/password authentication, six-digit email verification and password reset, Google/GitHub OAuth configuration, profile/writing preferences, privacy export/deletion, and administrator authorization.
- Main dashboard, navigation, personal/team workspaces, invitations, organizations, classroom assignments, inherited permissions, and activity reports.
- Guided project/proposal building, objective/question pairs, draft autosave/recovery, reviewed plan confirmation, five/seven-chapter defence workflows, evidence, ordered chapter approvals, reports and exports.
- Main rich editor, ProseMirror collaboration, cursors, offline recovery, formatting, tables, task lists, typography/layout, images, comments, mentions, claims, history and collaborative restore.
- Research sources, uploaded files, citation formatting/insertion/audits, provenance, stable-identifier deduplication, open-access links, DOCX/PDF handling and Google Docs import.
- Assistant conversations, streaming, rewriting, structured academic actions, usage reservations/refunds, plan/resource limits, prepaid credits, subscriptions, signed payment webhooks, and administration.
- Notification inbox and extension authentication through one-time exchange codes and revocable tokens.

Queries and mutations use TanStack React Query over authenticated Next.js API routes. Polling refreshes collaborative/query state; ProseMirror steps and document versions provide collaboration consistency. Every API handler checks its own session or extension bearer token and resource authorization.

## Local setup

Use Node.js 24 and pnpm 11.16.0. Install all workspace dependencies once with `pnpm install --frozen-lockfile` in the repository root. If `apps/website/.env.local` does not already exist, copy `apps/website/.env.example` there, then set the PostgreSQL connection, auth origin/secret, email delivery, and provider credentials needed for enabled integrations. Never commit credentials.

From `apps/website`:

```sh
pnpm run db:migrate
pnpm run db:migrate --apply
pnpm run dev
```

The first command prints the target without applying migrations. The second creates Better Auth tables and runs the ordered SQL migrations. Application schema changes use a checksum ledger and a transaction/advisory lock; modifying an already-applied migration fails rather than silently changing deployed state.

Embedded Next.js API routes remain available for local development. Cloudflare production uses a separate Hono API Worker and Hyperdrive; follow [CLOUDFLARE.md](CLOUDFLARE.md) for deployment configuration. No migration feature flag is needed. Compatibility routes `/postgres`, `/postgres/teams`, and `/dashboard/postgres-documents` remain available on the same PostgreSQL backend.

## Tests

From the repository root:

```sh
pnpm run test
pnpm run test:postgres
pnpm run e2e:postgres
```

Integration and browser setup use only disposable `127.0.0.1:55432/somverba_test`; integration suites create/drop their own databases. They refuse a remote production database. Browser tests run the production build on port 3200, leaving the developer server on port 3000 untouched. Chromium, Firefox, WebKit, Pixel emulation and iPhone emulation are configured. Emulation is not physical-device certification.

Browser fixture accounts have a dedicated generous document allowance because all browser projects accumulate documents. Resource limits and concurrency are separately tested using normal/restricted plans. API/provider mocks are used only where live credentials or paid generation would otherwise be required.

## Removal validation — 2026-10-25

The retired backend source, SDK packages, legacy browser harness, optional snapshot importer, local backend state/settings, and project-local backend skills have been removed. Repository checks now target the current stack without retaining retired dependency examples. Shared citation, research, proposal, import conversion, payment, and editor tests now run against the current modules.

- Unit tests: **194 passed** across 31 files.
- PostgreSQL integration tests: **83 passed** across 7 files, including Google Docs import persistence, ownership, reopening, and unauthorized access.
- Browser matrix: all **300 cases** have passing results across Chromium, Firefox, WebKit, Pixel emulation, and iPhone emulation. The full run had 296 passes and four failures caused by three test/setup issues: a mobile disclosure interaction, a reused fixture's extension mint quota, and a cursor label included in a document-content assertion. After fixing them, all 15 affected cases passed across all five profiles. This was a full run followed by focused reruns, not a second uninterrupted 300-case run.
- Website production build/type checking and full lint passed. Extension production build and type checking passed. Final diff whitespace check passed.

The unit count is lower because retired backend-only tests were removed; reusable domain regressions were preserved. Browser setup resets extension mint counters only for the three disposable fixture users; production limits remain unchanged.

## Production configuration and release checks

### PR review validation — 2026-10-26

Review fixes prevent inline active-content downloads, serialize billing authorization with revocation, preserve late invoices without reverting subscription state, anonymize retained assignment workspaces and remove invitations on account deletion, reject assignment invitations with inaccessible templates, and align extension exchange/revocation lock ordering. Each fix has PostgreSQL regression coverage. No SQL migrations changed.

Local checks passed: 194 unit tests, 88 PostgreSQL integration tests, 30 focused browser scenarios across all five configured profiles, website production build/type checking and lint, and extension frozen installation/type checking/build. The earlier 300-case matrix is documented above; this review reran the focused 30-case browser set, not all 300 cases.

The README-only conflict with `dev` was resolved, and CI now also builds and type-checks the extension. GitHub's prior CI jobs did not start because of an account payment/spending-limit block; local passes do not substitute for a successful hosted CI run. The account owner must resolve that GitHub billing restriction before hosted checks can run.

Production has NOT been deployed or certified. The user has not yet created a Neon project. Local tests cannot verify a nonexistent deployment or live integration credentials.

1. Create Neon development and production branches. Set `NEON_DATABASE_URL` with required TLS, `NEON_AUTH_URL` to the public HTTPS origin, and a strong unique `NEON_AUTH_SECRET`.
2. Configure `AUTH_RESEND_KEY` and `NEON_EMAIL_FROM`; verify actual signup, verification and password-reset delivery. Configure and test Google/GitHub OAuth callbacks under `/api/postgres/auth/callback/<provider>`.
3. Set AI provider keys for the configured plan models. Verify live generation and failure/refund behavior. Configure payment provider credentials, plan/seat/credit price IDs and the signed webhook; exercise checkout, renewal, cancellation and duplicate delivery in the provider sandbox before enabling real purchases.
4. Set `NEON_ADMIN_EMAILS` to explicitly authorized verified administrator emails. Configure `NEXT_PUBLIC_EXTENSION_IDS` and the extension website/API origin. Test an installed extension's connect, rewrite, sign-out and token revocation.
5. Run `pnpm run db:audit-migration` for static configuration checks. This command never prints credentials and does not certify live integrations.
6. Back up the target database, apply migrations once, run the complete regression suite against a separate staging database, and verify real-browser authentication, collaboration, exports, invitations and billing in staging.
7. Deploy the tested application revision with its matching migrations. Monitor server errors, database connection limits and external provider failures. Rehearse restoring a database backup to a separate Neon branch before launch.

Rollback: retain the previous application artifact and the pre-release database backup/branch. Stop writes before restoring or switching branches; reconcile any writes accepted after the backup. Do not run destructive schema downgrades against the live database. This release starts with a fresh PostgreSQL database.


Scheduled retention and abandoned-request cleanup are documented in [POSTGRES-MAINTENANCE.md](POSTGRES-MAINTENANCE.md). Configure the private scheduler credential and schedule before production launch.
