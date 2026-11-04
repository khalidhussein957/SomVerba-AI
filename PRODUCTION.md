# Production release checklist

The requested deployment target is Cloudflare Workers with a Hono API and
OpenNext web app, using WaafiPay/Premier wallet payments. A Cloudflare staging
shell is configured; the production hostname and database binding remain release gates. See
[CLOUDFLARE.md](CLOUDFLARE.md) for bindings, workspace commands and release gates.
Wallet term purchases require explicit manual renewal; do not advertise automatic
recurring billing unless a provider contract and implementation support it.

The application uses Neon PostgreSQL, Better Auth and TanStack React Query. Production has not been certified: configure the intended Neon database binding, public domain and live integration credentials, then verify them. Use NEON-MIGRATION.md for setup and POSTGRES-MAINTENANCE.md for scheduled cleanup.

1. Create separate development, staging and production database branches. Store `NEON_DATABASE_URL`, `NEON_AUTH_URL` and `NEON_AUTH_SECRET` in the hosting secret store. Use TLS and the exact public HTTPS origin.
2. Configure email sender/provider credentials and verify real signup verification and password-reset delivery. Configure and exercise enabled Google/GitHub callbacks.
3. Configure AI provider keys for the plan models; verify successful generation and failed-request refunds. Configure payment credentials, price identifiers and signed webhooks; verify purchases, renewals, cancellation and repeated webhook delivery in the payment sandbox.
4. Configure authorized administrator emails, extension IDs/origins and the private maintenance scheduler credential. Verify installed-extension connect/revoke behavior.
5. Apply ordered migrations using `pnpm run db:migrate --apply` from `apps/website` after inspecting the target with `pnpm run db:migrate`. Back up the production database and rehearse restoring it to an isolated branch.
6. Run root unit tests, PostgreSQL integration tests, the full browser matrix, website build/lint and extension build. Test only synthetic data in disposable local or staging environments.
7. Smoke-test authentication, collaboration, recovery, proposal/chapter approval, research, exports, invitations, notifications and billing on the public HTTPS staging site before release.
8. Deploy the tested application and matching schema. Monitor server errors, connection usage and provider failures. Keep the prior artifact and database backup for rollback; stop writes before any database restoration and reconcile writes accepted since the backup.
9. Have the service owner review and approve `/privacy` and `/terms` before public release. Confirm the operator/contact details, actual deployed providers, retention and backup practices, applicable rights and billing terms. These initial product notices do not certify legal compliance. Verify the support mailbox receives messages.

Local automated tests do not verify production credentials, email delivery, paid provider connectivity or physical phones. Physical Android/iPhone testing requires a separately configured service; see e2e/REAL-DEVICES.md. Test counts and failures must be reported from the current run rather than historical snapshots.

Public contact opens a populated draft in the visitor's email application; the visitor must send it there. Verify that `hello@somverba.ai` and the advertised partnerships address receive mail before launch. The website does not claim to submit or deliver these messages itself.

Set `NEXT_PUBLIC_CHROME_STORE_URL` to the published extension's HTTPS Chrome Web Store detail URL and rebuild the website when the listing is available. Until then, installation entry points show an unavailable notice. URL validation checks the store domain and detail-path format; release checks must still confirm the listing exists and belongs to SomVerba.

## Release verification — 2026-11-04

- Final local unit suite after the editor/export fixes: **385 tests passed, zero failures**. Website TypeScript passed; lint completed with zero errors and seven warnings. Export-specific PostgreSQL checks passed all 11 tests. DOCX content/structure is tested, but visual fidelity in Microsoft Word remains unverified.
- The refreshed Cloudflare build compiled and passed TypeScript, but its final packaging result and the current browser matrix could not be collected after Docker stopped. Restarting Docker failed while initializing its Secrets Engine: the local `docker-secrets-engine/engine.sock` could not be accessed/renamed. Restore the local Docker engine, rebuild the current tree, then run `node node_modules/@playwright/test/cli.js test -c e2e/postgres-workers.config.ts`. The new editor/export and custom-comment-dialog browser tests are not yet certified. Do not treat earlier CI or build results as coverage of this final tree.
- Recovery attempt: preserved the stale `docker-secrets-engine` and `Docker/run` directories as timestamped sibling backups without resetting volumes. Docker then refused startup because Windows still enumerated terminated Desktop processes; normal restart, process-tree termination and backend-only startup did not restore the engine. A Windows restart is pending. Browser discovery succeeds with **400 tests in seven files**, across Chromium, Firefox, WebKit and the two mobile profiles; discovery is not a test pass.
- Full PostgreSQL integration suite: **125 tests passed across 14 files**, using only the verified disposable local PostgreSQL 17 server at `127.0.0.1:55432`. Each suite created and removed its own isolated test database. Real R2 storage was mocked; these passes do not certify a deployed bucket or provider credentials.
- Hosted CI passed all nine jobs for committed `dev` revision `ba81166`: unit, typecheck/lint, extension, Workers, and the five browser profiles. [CI run](https://github.com/khalidhussein957/SomVerba-AI/actions/runs/41409631966). This run does **not** cover the subsequent uncommitted editor/dialog changes; those need their own full release checks.
- A read-only request to the configured staging session endpoint returned **503: Database binding is not configured**. Staging is therefore not ready for authentication or saved-work acceptance testing. Set the separate staging Hyperdrive binding and explicitly apply migrations before repeating those checks.
- Production Wrangler configuration still contains the zero placeholder Hyperdrive ID and no public production hostname. Staging has no scheduled cleanup jobs. Verify the production schedule, private R2 access, backup restoration and actual integration delivery before launch.
- Local `apps/website/.env.local`, `apps/api/.dev.vars` and `apps/api/.dev.vars.staging` were absent at verification time. This is not evidence that Cloudflare secrets are absent; deployed secret values were not read. GitHub preview environment metadata returned 404, so isolated-preview provisioning remains unverified.

The production launch is deferred at the owner's request while a Microsoft Word add-in development preview is built. See WORD-ADDIN.md for its selected-text scope, local HTTPS setup and actual-Word acceptance gates. The preview is not published or certified for production; it does not replace reliable saving, research, defence preparation or the existing document import/export workflow.
