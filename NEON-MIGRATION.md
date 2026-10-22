# Neon migration: first stage

This branch adds an opt-in `/postgres` workspace. The existing Convex application
continues to serve `/dashboard`. This is not a production cutover or a data import.

## Included

- Better Auth with PostgreSQL sessions, verified email/password accounts, hashed
  email codes, password reset, session revocation, and database rate limits.
  Google/GitHub providers are configurable but require their own credentials.
- TanStack React Query for session, project, draft, document, presence, and mutation
  requests. Project/draft changes poll every 1.5 seconds; editor steps every second.
- Five/seven chapter proposal drafts, including context, paired objectives/questions,
  methodology, chapter titles and stored suggestions. The existing recovery-copy,
  quota-warning and conflict handling hook is shared with the Convex UI.
- Transactional draft version checks and idempotent retries. Server-side workspace
  membership checks determine permissions; client user IDs never authorize requests.
- Collaborative shared notes with ProseMirror step rebasing, idempotent batches,
  remote carets, and browser recovery for pending steps. Web Locks isolate duplicated
  tabs while preserving the client identity needed to recover lost acknowledgements.
- Shared-note recovery chooser and JSON exports, including current in-memory notes
  when browser storage is full. Active copies cannot be replayed in another tab;
  unsaved notes must finish saving before switching copies. HTTPS (or localhost)
  and Web Locks support are required for collaborative editing.
- Long offline recovery retains all persisted steps. Storage capacity still depends
  on the browser; quota warnings mean the tab must remain open until saved or exported.
  Explicit invalid/oversized-note rejections pause automatic retries: correct the
  notes and choose **Retry corrected notes**. Network failures retain the original
  idempotent batch so a lost acknowledgement cannot duplicate text.

## Create your Neon development project

1. Create a project in the Neon console, choosing a region near your application
   server. Use a development branch for this migration.
2. In **Connect**, copy the pooled PostgreSQL connection string. Keep its TLS
   settings and put it in `website/.env.local`; never commit or paste credentials.
3. Add the variables below. Generate a random authentication secret with your
   password manager. Configure Resend and a verified sender for actual signup.

```dotenv
NEON_MIGRATION_ENABLED=true
NEON_DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
NEON_AUTH_URL=http://localhost:3000
NEON_AUTH_SECRET=REPLACE_WITH_A_RANDOM_SECRET_AT_LEAST_32_CHARACTERS
AUTH_RESEND_KEY=REPLACE_WITH_RESEND_KEY
NEON_EMAIL_FROM=SomVerba <verified-sender@example.com>
# Optional OAuth providers:
# NEON_GOOGLE_CLIENT_ID=
# NEON_GOOGLE_CLIENT_SECRET=
# NEON_GITHUB_CLIENT_ID=
# NEON_GITHUB_CLIENT_SECRET=
```

4. From `website`, run `bun run db:migrate` to display the target without changing
   it. Review `postgres/001-initial.sql`, then run `bun run db:migrate --apply`
   against the development branch. This creates Better Auth and application tables.
5. Run `bun run dev` and open `/postgres`. Create a new account and verify its email.
   Existing Convex passwords/sessions do not authenticate this separate workspace.

The implementation uses self-hosted Better Auth and the standard `pg` driver with
Neon PostgreSQL. It does not depend on Neon's managed authentication service.
OAuth callbacks use `/api/postgres/auth/callback/google` or `/github` on the configured
origin. Production requires HTTPS, real email delivery and a hosting configuration
that sanitizes forwarded client-IP headers used by the authentication rate limiter.

## Local tests

Tests deliberately use a disposable database on port 55432. They cannot select a
remote production target. Docker Desktop must be running:

```powershell
docker run --name somverba-pg-migration-test -e POSTGRES_PASSWORD=local-test-only -e POSTGRES_DB=somverba_test -p 127.0.0.1:55432:5432 -d postgres:17
bun run test
bun run test:postgres
bun run e2e:postgres
```

If the container already exists, use `docker start somverba-pg-migration-test`.
Integration tests create and drop their own temporary database. Browser tests seed
synthetic verified accounts in the fixed local database and build/start an isolated
production Next server on port 3200. Synthetic browser clients have distinct test IPs
so fixtures do not share a login-rate bucket; integration tests separately verify
throttling. Test code captures email codes; the application has no OTP bypass.
Browser projects include Chromium, Firefox, WebKit, and Android/iPhone emulation.
Emulation does not certify physical devices. Stop the container when finished.
The CI `postgres` job runs the integration suite and browser matrix with a temporary
PostgreSQL service and no cloud credentials.

## Review follow-up validation (2026-10-22)

The five reviewed defects are fixed: duplicated-tab client identity reuse, recovery
reader limits that rejected valid writer output, permanently rejected editor batches,
inaccessible closed-tab notes, and review confirmation returning after a local revert.
Recovery ownership waits safely for a closing tab, and synchronization starts only
after pending recovery steps have been replayed. Permission failures stop writes;
quota failures still allow exporting the current in-memory notes.

- Full unit suite: **487 passed**. PostgreSQL integration suite: **13 passed**.
- Migration browser coverage: **51 desktop scenarios passed** across Chromium,
  Firefox and WebKit; a final mobile rerun passed **34/34** across Android/iPhone
  emulation. Fixtures explicitly clone duplicated-tab storage and wait for editor
  readiness; the 5,001-step recovery case has a separate replay timeout.
- Production builds, TypeScript, targeted ESLint and whitespace checks passed.
- Existing application suite: **123 passed, 2 flaky, 2 failed** in the full 127-case
  run. The two failed WebKit cases (cursor selection and workspace credits) both
  passed an isolated rerun without application changes. The flaky recovery-copy and
  offline-navigation cases passed their configured retries. During the long run,
  free system RAM fell to about 300 MB and local Convex authentication logged its
  one-second execution timeout. This was not a clean full-suite pass; obtain a clean
  CI run before production sign-off.

No further defect was identified in these five fixes. These local results do not
verify live Neon connectivity, real email/OAuth delivery, or production data cutover.

## Second review follow-up (2026-10-22)

The three subsequent review findings are fixed:

- Corrected editor retries compact only the ranges touched by pending edits,
  preserving unchanged content when remote steps arrive. If compaction cannot
  reproduce formatting or structure exactly, the original steps are retained.
- Any observed proposal content change clears review confirmation, including a
  remote change followed by a remote reversion to previously reviewed content.
- PostgreSQL pools handle idle-connection errors without logging credentials;
  a regression test terminates an idle connection and verifies a replacement query.

Validation: **490 unit tests**, **14 PostgreSQL integration tests**, and **90/90
migration browser scenarios** passed. The browser matrix completed in one run
without retries across Chromium, Firefox, WebKit, Android emulation and iPhone
emulation. Production build/type checking and targeted ESLint also passed.
The new browser retry test forces a version conflict with another collaborator's
committed edit and verifies that both edits survive saving and refreshing.
The complete legacy browser suite also passed **127/127 without retries**, across
all three desktop browsers and both mobile emulations. This clean run supersedes
the earlier legacy-suite failures above. Final review found no further defect in
these three fixes; live Neon, real email/OAuth and production cutover remain unverified.

## Oversized formatting retry follow-up (2026-10-22)

Retry compaction now reconciles marks and node attributes after compacting content
changes. Correcting an oversized paste while changing formatting no longer falls
back to resending the oversized history. Formatting uses mark/attribute operations,
preserving unchanged text during concurrent-edit rebasing.

Regression coverage includes oversized edits combined with bold marks, heading
attributes, removal of partial marks, and concurrent text. A browser regression
triggers the real API's HTTP 413 limit and verifies successful retry, persisted
bold formatting, and refresh recovery.

Validation: **493 unit tests**, **14 PostgreSQL integration tests**, and **95/95
migration browser scenarios** passed. The complete migration matrix ran without
retries across Chromium, Firefox, WebKit and both mobile emulations. Production
build/type checking and targeted ESLint passed.

The latest full legacy browser run finished with **123 passed, 2 flaky, 2 failed**
(44.5 minutes). Chromium research and WebKit AI-check passed their configured
retries. WebKit cursors and seven-chapter refresh failed the full run. An isolated
rerun with identical build, assertions and timeouts passed seven-chapter refresh.
The cursor rerun passed caret/selection assertions but failed its no-console-errors
assertion due to a Convex auth execution timeout and a WebKit access-control message.
Failure traces remain under `e2e/test-results/`, including `isolated/`.
This is not a clean legacy-suite pass. Final review found no further defect in the
oversized-formatting retry fix; the legacy console/auth failure remains unresolved.

## Before replacing Convex

- Build and rehearse an audited data exporter/importer with stable identity mappings,
  row counts, content hashes, backups, and rollback. No existing data is imported yet.
- Choose account migration/reset policy; test real email and configured OAuth flows.
- Port AI proposal generation and suggestion application, chapter approvals, evidence,
  sources, attachments, exports, invitations and remaining application features.
- Map every existing editor extension before importing rich documents. Shared notes
  currently use StarterKit; tables, images, math and other custom content are not imported.
- Add revisioned schema migrations beyond this initial idempotent bootstrap, step-log
  retention/compaction, operational monitoring and load tests. Polling is a first-stage
  transport; budget its database/hosting load before broad rollout.
- Rehearse production migrations and full feature-parity tests on a Neon branch,
  then explicitly approve a cutover. Disable `NEON_MIGRATION_ENABLED` to hide this preview.

Do not deploy this preview as a replacement for the complete defence-book workflow yet.
