# Production release checklist

## Target and configuration

The project default production backend is `qualified-gnu-579` (confirmed by the
owner on 2026-10-22). Read-only inspection that day found no tables and no
configured environment variables. This is an empty target, not evidence that an
existing application has been migrated. Confirm the public website URL before
configuring authentication or deploying the frontend.

Configure secrets through the hosting/Convex dashboard; never commit or paste
them into chat. Do not copy test-backend settings into production.

- Convex Auth: a production `JWT_PRIVATE_KEY` and matching `JWKS`, plus
  `SITE_URL` set to the exact public HTTPS website origin.
- Email verification/reset: `AUTH_RESEND_KEY`; verify the sender domain
  `updates.impetik.com` is authorized in that Resend account.
- OAuth: configure credentials and callback URLs for Google/GitHub if those
  sign-in methods are offered.
- AI: configure the provider key required by the selected model
  (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, or
  `OPENROUTER_API_KEY`) and verify the model is available to that account.
  The code default is `openrouter/google/gemini-2.5-flash-lite`, requiring
  `OPENROUTER_API_KEY`, unless `AI_DEFAULT_MODEL` or a request selects another model.
- Administration: set `ADMIN_EMAILS` to the intended administrator accounts.
- Billing, if enabled: configure `SNAP_API_BASE_URL`, `SNAP_SECRET_KEY`,
  `SNAP_WEBHOOK_SECRET`, hosted URL settings where needed, and live plan/price
  mappings. Verify webhook delivery before offering purchases.
- Frontend build environment: `NEXT_PUBLIC_CONVEX_URL` and
  `NEXT_PUBLIC_CONVEX_SITE_URL` must refer to the production backend. Rebuild
  after changing these values.
- `E2E_TEST` and `AI_FAKE` must be absent, not the string `false` or `0`:
  the code treats any nonempty value as enabled.

Read-only configuration check (prints names, not secrets):

```sh
node node_modules/convex/bin/main.js env list --prod --names-only
node node_modules/convex/bin/main.js data --prod
```

## Source migration

An empty backend has no legacy source records to backfill. If existing data is
imported or a different populated target is selected, back up that target first
and deploy the compatible schema/functions before migration. After explicit
approval for the identified production target, run:

```sh
node node_modules/convex/bin/main.js run --prod researchSources:backfillIdentifiers '{}'
```

The internal mutation processes bounded pages and schedules subsequent pages.
The initial command returning does **not** prove completion. Check scheduled
function completion/failures and verify all source records have
`identityVersion: 1` before reopening source writes. The operation is idempotent
and retains source IDs and evidence references. Scopes with over 100 legacy
records deliberately reject saving/importing until migration completes.

Regression coverage in `convex/researchSources.test.ts` checks multiple pages,
repeated execution, retained evidence, and public save/import deduplication
after migration.

## Release gates

1. Resolve the GitHub Actions billing/spending-limit blocker and rerun CI.
2. Run all unit tests and the complete 127-test browser matrix. Follow
   `e2e/README.md`; test only against a disposable local backend.
3. Configure and approve the intended production changes, deploy the backend,
   complete any required migration, then build/deploy the frontend.
4. Smoke-test email signup/verification, password reset, enabled OAuth methods,
   real AI proposal generation, refresh/resume, source save/import, chapter
   approvals, and export on the public HTTPS site. Test billing if enabled.
5. Keep the previous release available for frontend rollback; do not restore a
   database backup over new user writes without a separate recovery decision.

Mobile browser profiles are emulations. Physical Android/iPhone testing remains
separate; see `e2e/REAL-DEVICES.md`. Local tests use fake AI and skip email delivery,
so passing them does not verify production provider credentials or email delivery.

## Verification on 2026-10-22

- 484 unit/backend/component tests passed, including strengthened migration
  assertions that public save/import operations deduplicate migrated records.
- The complete browser matrix ran with retries disabled: 125 passed, two failed.
  The caret test now restores the second editor's focus and asserts its actual
  selection. The long recovery-copy test now has a 120-second overall budget;
  individual assertion limits remain unchanged. Its failure trace had reached
  the final reload after successful recovery and server-save assertions.
- Both corrected tests passed twice on every applicable profile: 16/16 passes,
  retries disabled. The entire 127-test matrix has not been repeated after
  those test-only changes.
- Browser execution used a disposable checkout and local anonymous backend.
  Its temporary build used webpack because Turbopack rejected dependency
  junctions pointing outside the checkout. The normal workspace Turbopack
  production build passed in the preceding readiness review.
- GitHub workflow 39736272248 was retried and again rejected before job startup
  due to account billing/spending limits. No cloud deployment was modified.

### Subsequent complete browser rerun (2026-10-22)

With the latest test fixes, all 127 tests ran again with retries disabled:
126 passed and one failed in 21.5 minutes. Chromium and Firefox each passed
35/35; desktop WebKit passed 34/35; Pixel 7 and iPhone 13 emulations each passed
11/11. Both previously corrected tests passed.

The remaining failure was desktop WebKit's generated-suggestion/server-resume
test at `proposal-drafts.spec.ts:255`: after reload, the guide remained at
"Loading defence guide…" and the apply-suggestion button was absent for the
15-second assertion window. Two immediate, unchanged isolated repeats passed
(16.9s and 17.7s total test time). This is an intermittent loading failure with
an unconfirmed cause; the complete run must not be reported as green.

The original failure trace is retained in the isolated checkout under
`e2e/test-results/proposal-drafts-generated--67349--survive-server-only-resume-webkit/trace.zip`.
