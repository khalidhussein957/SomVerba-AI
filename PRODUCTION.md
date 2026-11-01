# Production release checklist

The requested deployment target is Cloudflare Workers with a Hono API and
OpenNext web app, using WaafiPay/Premier wallet payments. Domain and Cloudflare
account configuration are intentionally deferred by the owner. See
[CLOUDFLARE.md](CLOUDFLARE.md) for bindings, workspace commands and release gates.
Wallet term purchases require explicit manual renewal; do not advertise automatic
recurring billing unless a provider contract and implementation support it.

The application uses Neon PostgreSQL, Better Auth and TanStack React Query. Production has not been certified: a Neon project, public domain and live integration credentials must be configured first. Use NEON-MIGRATION.md for setup and POSTGRES-MAINTENANCE.md for scheduled cleanup.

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
