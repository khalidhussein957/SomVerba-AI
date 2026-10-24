# Neon migration: first stage

This branch adds an opt-in `/postgres` workspace. The existing Convex application
continues to serve `/dashboard`. This is not a production cutover. Snapshot staging
and a restricted proposal import are now available; no live data has been imported.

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

- Rehearse snapshot staging and expand application mapping beyond unconfirmed
  proposals. Preserve workspace relationships, rich documents, chapters, evidence,
  billing and component data before considering a cutover.
- Choose account migration/reset policy; test real email and configured OAuth flows.
- Port AI proposal generation and suggestion application, source/evidence graphs,
  general attachments, DOCX/PDF export, invitations and remaining application features.
  The preview now supports manual chapters, approvals, text research reports and
  plain-text book export; these do not replace all existing application features.
- Map every existing editor extension before importing rich documents. Shared notes
  currently use StarterKit; tables, images, math and other custom content are not imported.
- Add step-log retention/compaction, operational monitoring and load tests. Versioned
  application schema migrations now use a checksum ledger and a transaction lock.
  Polling is a first-stage
  transport; budget its database/hosting load before broad rollout.
- Rehearse production migrations and full feature-parity tests on a Neon branch,
  then explicitly approve a cutover. Disable `NEON_MIGRATION_ENABLED` to hide this preview.

Do not deploy this preview as a replacement for the complete defence-book workflow yet.

## Defence workflow and snapshot staging (2026-10-24)

The PostgreSQL workspace now confirms a reviewed, saved proposal against both its
draft version and book revision. Students can manually write five or seven chapters,
approve them in order, upload an actual UTF-8 text research report, attest to its
provenance, record analysis and download the approved book as plain text. Reports are
immutable and hashed; changing evidence invalidates results/discussion approvals.
Editing a chapter invalidates that chapter and every following approval. Concurrent
writes, archived projects and viewers cannot bypass these checks. Uploading a report
does not prove its contents are genuine. AI generation and general PDF/DOCX processing
have not yet been ported.

Unsaved chapter edits now survive refresh and project navigation in the same tab,
using session storage scoped to the signed-in user, project and chapter. The original
book revision is retained so recovery cannot bypass conflict checks. Save or explicitly
discard clears that recovery; failed saves keep it. Storage failures show a warning and
allow cancelling project navigation or sign-out. Closing a tab still requires saving
the chapter first; session recovery is not a cross-device or closed-tab backup.
Recorded evidence is displayed separately from the editable report/analysis fields,
which resume saved values without polling overwriting active edits. Export regressions
compare the complete downloaded title and every chapter in order for both book sizes.

Chapter and evidence drafts now share conditional recovery cleanup: a completed
request clears only the exact value it submitted, preserving newer edits made after
navigation. Evidence drafts retain the selected report, analysis and starting book
revision across navigation/refresh and failed saves; attestation must be renewed.
Storage failures warn before leaving, and explicit discard loads recorded evidence.
Uploaded reports can be viewed as literal text and downloaded through an authenticated
project-scoped read. Owners, editors and viewers can inspect reports; outsiders,
revoked members and cross-project report IDs are rejected. Report bodies are fetched
on demand instead of included in every defence polling response.

Run `bun run db:migrate` to inspect the target, then `bun run db:migrate --apply`
against the development database. Application SQL files run in order, under an
advisory transaction lock. Already-applied migration checksums must match; add new
files instead of editing applied SQL. Better Auth still runs its own schema migrator.

The operator-only import tool accepts an **extracted Convex snapshot**, including
component exports and file storage. Obtain the export from the confirmed source with
file storage included; see the [official backup/export format](https://docs.convex.dev/database/backup-restore).
Keep exports and identity mappings in the ignored
`private-migration/` directory or secure storage outside the repository. Snapshots can
contain personal data, auth records and private attachments: restrict access to both
the snapshot directory and staging database. There are no HTTP endpoints for staging.

From `website`, inspect without a database connection or writes:

```powershell
bun run db:import-convex --directory ../private-migration/snapshot --source dev:CONFIRMED_SOURCE
```

Review the file paths, byte counts, JSONL row counts and digest. Stage with that exact
digest and a configured development `NEON_DATABASE_URL`:

```powershell
bun run db:import-convex --directory ../private-migration/snapshot --source dev:CONFIRMED_SOURCE --apply --digest REVIEWED_DIGEST
```

Every exported file is stored byte-for-byte, read back and SHA-256 checked inside a
transaction. Replays verify stored bytes. Unknown tables, fields, component records,
auth records and binary files are retained **only in staging**, not automatically
activated in the application. Invalid JSONL, duplicate IDs and individual files over
64 MiB fail explicitly; larger snapshots need a streaming importer. Counts/hashes
prove fidelity to the supplied snapshot, not completeness relative to the live source.
Take and validate a complete export at a defined cutover point before any live switch.

Restricted proposal activation adds `--project LEGACY_PROJECT_ID --identities PATH`
to the staging command. The identity JSON maps each legacy workspace member ID to
an existing Better Auth user ID. Both source and target emails must be verified and
match; no legacy password, session or access token is activated. Register/verify the
destination accounts first. Every member is required, and roles are preserved in an
isolated imported workspace. The import ledger maps the source project to its new ID;
replaying cannot overwrite later edits. Browser-only recovery keys are not migrated.

Activation currently supports **unconfirmed defence proposals only**, with saved
drafts and losslessly representable shared notes. Confirmed books, chapter content,
research evidence and unsupported rich-editor content are refused until their
application mappings are implemented. All original data remains staged. Related
source libraries, extra documents, billing, organizations and invitations are not
activated by proposal import. This restriction is not full feature/data migration.

Shared-note activation requires the `prosemirrorSync` component's snapshot and
delta tables in the export. It reconstructs steps newer than the snapshot, refusing
missing step ranges and unsupported schema conversions. Reading only the root
`documents.contentJson` would risk dropping the most recent collaborative edits.

Rollback during this phase means keep `/dashboard` on Convex and disable the preview.
There is no automatic reverse-sync of new PostgreSQL edits into Convex. Do not remove
either data store or the original exports. A production rollback needs a separate
reconciliation plan after feature parity and a successful live-data rehearsal.

Remaining main-application ports include document/version history, comments and
claims, source libraries and citation import, AI chat/rewrite/research/generation,
file processing and editor images, billing/credits/webhooks and quota enforcement,
workspace/organization invitations, assignments, notifications, administration,
analytics, privacy/account deletion and the browser-extension API. These still run
on Convex; the preview must not replace `/dashboard` until their parity tests and
data mappings are implemented. A Neon development branch and the confirmed source
deployment are also required before a real-data transfer can be rehearsed.

Validation for this stage: **498 unit tests**, **20 PostgreSQL integration tests**
and **105/105 migration browser tests** passed. The final browser invocation ran
without retries across Chromium, Firefox, WebKit, iPhone-sized WebKit and Pixel-sized
Chromium (15.3 minutes, including the production build). Production build, TypeScript,
targeted ESLint and whitespace checks passed. Regression tests cover stale review
confirmations, ordered approvals, invalidation, evidence ownership, concurrent writes,
snapshot corruption/replay, verified identity mapping, pending collaborative steps,
and missing collaborative base/step ranges. Earlier browser attempts exposed test
label-selector problems; accessible-role selectors fixed these before the final run.
The legacy Convex browser suite was not rerun in this stage; the previously documented
legacy failures are not claimed fixed. No physical devices or live Neon data transfer
were tested. Local test services were stopped after validation.

### Defence review fixes validation (2026-10-24)

All three review findings were addressed: chapter session recovery and navigation
warnings, visible/resumed evidence, and complete five/seven-chapter export assertions.
The 498 unit tests and 20 PostgreSQL integration tests passed, as did production
build, TypeScript, targeted ESLint and whitespace checks. All new defence browser
regressions passed in Chromium, Firefox, WebKit and both mobile emulations.

The full 110-case PostgreSQL browser run finished with 109 passes and one Firefox
test-harness failure: the lost-acknowledgement test removed interception before its
response abort completed. After adding an explicit completion barrier, that case
passed three repetitions in each of the five browser configurations (15/15). This
was a targeted rerun, not a second clean invocation of the entire matrix.

The separate 127-case legacy Convex run was attempted against a local anonymous
backend. Chromium and Firefox passed all 35 cases each, and 20 WebKit cases passed.
WebKit subscription authentication then failed, including its retry, with repeated
one-second Convex auth timeouts. The host had about 0.8 GB free RAM; memory pressure
was observed but is not proven to be the sole cause. The remaining legacy run was
stopped, so it is not a full pass and legacy mobile coverage remains unfinished.
No further defect was found in the scoped defence fixes. Local test services were
stopped; no live Neon migration or physical-device validation was performed.

### Delayed-save, evidence recovery and report access fixes (2026-10-24)

Validation: 498 unit tests and 21 PostgreSQL integration tests passed. Production
build/type checking, targeted ESLint and whitespace checks passed. The full
130-case PostgreSQL browser matrix ran across Chromium, Firefox, WebKit, mobile
WebKit and mobile Chromium: 127 passed and three existing WebKit recovery cases
timed out during the 36.1-minute run. Every newly added regression passed in all
five configurations. The timed-out scenarios were then rerun in fresh desktop and
mobile WebKit processes, with the same assertions and time limits: all four cases
passed in 1.8 minutes. This is not a clean single-invocation matrix result.

Regression coverage includes late chapter/evidence acknowledgements after navigation,
newer recovery surviving refresh, evidence selection/analysis recovery after failed
saves, quota warnings with cancelled navigation, and exact UTF-8 report viewing and
downloads. Integration tests cover owner/editor/viewer report reads and reject
outsiders, cross-project IDs, missing reports and revoked memberships. Final scoped
review found no additional defect. Session recovery still requires saving before
closing the tab. The separate legacy Convex suite was not rerun in this pass; its
previous incomplete result remains unresolved. No live data or physical devices were
used. Temporary test configuration was removed and the test database stopped.

### Stale recovery after quota failure (2026-10-24)

The shared defence recovery hook now remembers the last value it successfully
stored. After a successful chapter/evidence save, it removes that older recovery
if a quota failure prevented storing the submitted edit. Cleanup still compares
the current storage value so a delayed save cannot remove a newer recovery.

New browser regressions seed an older local draft, fail subsequent storage writes,
save newer chapter/evidence content to PostgreSQL, verify recovery cleanup, and
refresh to verify the newer server content. All 140 PostgreSQL browser cases passed
in one invocation without retries across Chromium, Firefox, WebKit and both mobile
emulations (31.1 minutes including build). The 498 unit tests, 21 PostgreSQL
integration tests, production build/type checking and targeted ESLint passed.
Two generic PostgreSQL request-error logs appeared during passing mobile Chromium
cases; their cause was not established from the redacted logs.

The separate 127-case main-app Convex browser suite also completed on an empty
local database: 125 passed on the first attempt and two passed on retry (19.5
minutes, reusing the successful main-app build). Chromium's native-quota case
timed out during signup after a Convex one-second auth timeout; Firefox's refused
assistant-message case briefly matched two identical replies. These remain flaky
checks, not a clean first-attempt result. Desktop Chromium/Firefox/WebKit and both
mobile proposal configurations all completed. An initial attempt against the
reused local database was stopped after discovering a stale zero Free-plan quota;
the clean database resolved that writing-test failure. The previous local database
was preserved and restored, along with the development environment settings. All
test services were stopped and temporary configuration removed. Final review found
no additional issue in the scoped recovery fix. No live Neon transfer or physical
device testing was performed.

### Main-app signup and streaming reply regressions (2026-10-24)

Proposal browser setup now uses the shared signup helper, which retries recognized
server failures at most three times. Deterministic browser tests inject two auth
timeouts before success and verify that persistent failures stop after three
attempts. Production authentication behavior is unchanged.

Chat stream chunks now carry the server-generated request ID; saved assistant
messages optionally retain it. The UI suppresses only the pending bubble for that
same saved request, avoiding duplicate replies when the database subscription wins
the race against stream completion. Existing messages without IDs remain readable.
A browser regression holds a real completed stream open and checks two successive
identical answers remain distinct, while unit coverage checks legacy/new message
round trips and request IDs on streamed chunks.

Validation: 499 unit tests, 21 PostgreSQL integration tests, production builds/type
checking and targeted frontend ESLint passed. The three focused Chromium browser
regressions passed, then all 140 main-app browser cases passed in one invocation
with test retries disabled (28.8 minutes, reusing the successful build). Coverage
includes desktop Chromium/Firefox/WebKit and both mobile proposal configurations.
The main-app run used an empty local Convex database; the original local database
and exact environment file were backed up and restored afterward.

The full PostgreSQL browser matrix also passed 140/140 in one invocation without
retries (20.7 minutes including its build), across the same three desktop engines
and two mobile emulations. Combined browser coverage is 280 passing cases. Final
review found no additional defect in the signup setup or streaming-reply changes.
Temporary configuration and CLI-generated files were removed and test services
stopped. No cloud deployment, live Neon transfer or physical-device test was run.

### Conversation-scoped streams and partial reply coverage (2026-10-24)

The assistant now keeps stream status, partial text, request IDs and activity per
conversation. Switching chats leaves replies running in their original conversation
and allows another conversation to send independently. Completion updates only its
own conversation; superseded callbacks cannot overwrite a newer stream, and leaving
the assistant page aborts outstanding client streams.

A deterministic browser regression delays the saved-message subscription update
until a shorter partial reply is visible, then verifies that the full saved reply
replaces it exactly once while the stream remains open. It switches to another
populated conversation, checks that neither the old partial nor its saved answer
appears there, sends a separate reply, and returns to confirm the original stream
is still pending until its own completion frame arrives.

Validation: 499 unit tests and 21 PostgreSQL integration tests passed, as did both
production builds/type checks and targeted frontend ESLint. The main-app matrix
ran all 143 cases with retries disabled: 142 passed and one existing WebKit cursor
test failed its console-error assertion on an RSC fetch access-control message;
its cursor/selection assertions passed. Three focused reruns of that unchanged
test passed. This remains an intermittent test-stability concern, not a clean
full-matrix result. The new regression passed in Chromium, Firefox and WebKit.
The PostgreSQL matrix passed all 140 cases without retries, including both mobile
emulations. Final scoped code review found no additional defect in these changes.

The original local Convex database and environment were restored, with environment
and generated API hashes verified. Temporary test configuration was removed.
The cursor failure evidence is retained locally under
`.convex/conversation-review-evidence/`. No cloud deployment or physical-device
testing was performed.

### Cursor test prefetch and snapshot initialization fixes (2026-10-24)

The saved WebKit trace showed the cursor test hard-navigating while the dashboard
prefetched the newly shared document. The test now clicks the actual document link
instead. A second variant holds that prefetch until the click and verifies that
the page context survives navigation. A negative-control run using the old
`page.goto()` failed the new regression when its page context was destroyed.

Repeated Firefox runs also exposed premature snapshot initialization: the editor
called the sync library's `create()` while its snapshot query was still loading,
attempting to seed version 1 from newer document content. Creation now waits for
the query to finish. Cursor tests ensure edits are persisted before the second
editor joins, exercise both new-document creation and existing-snapshot loading,
and retain all cursor, remote-highlight and editor-error assertions.

The remote-selection check now uses a native DOM Range to avoid dropped keyboard
shortcuts between browser windows. Error collection starts after authenticated
setup, before editor creation; dedicated signup tests cover handled auth retries.
No editor, invitation or prefetch errors are filtered out.

Validation: 499 unit tests passed, the production build/type check and editor lint
passed, and both cursor variants passed three consecutive runs per engine in
Chromium, Firefox and WebKit (18/18, retries disabled). The full application and
PostgreSQL browser matrices were not repeated for this focused fix. Final review
found no further issue in the changed paths.

### Deterministic snapshot initialization coverage (2026-10-24)

The editor effect now calls `initializeEditorSnapshot`, which owns the loading
guard and snapshot creation operation. Six unit regressions explicitly supply the
sync states instead of depending on browser response timing: loading never seeds,
loading-to-existing never reseeds, and loading-to-missing seeds the saved document
once before the library removes its creation callback. Additional cases cover
unavailable/read-only seed content, the existing invalid-JSON fallback, and
propagation of asynchronous creation failures to the editor's error handler.

Removing the loading check temporarily made all three loading/state-transition
regressions fail; the guard was restored before final validation. All 505 unit
tests passed, as did TypeScript checking and targeted lint. No browser matrix or
database deployment was needed or run for this focused extraction and coverage.
