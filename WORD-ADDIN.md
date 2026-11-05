# SomVerba for Word — development preview

This first version brings selected-text writing assistance into Word. It reuses SomVerba's PostgreSQL authentication tokens, AI permissions and credit accounting. It does not sync whole Word documents to SomVerba, import a defence book, or provide the research/citation sidebar yet. Word remains responsible for saving the document. The production launch remains a separate, deferred task.

The website hosts `/en/word/taskpane`. `apps/word-addin/manifest.xml` is the Word-only XML manifest; there is no second API or database. The manifest requests `ReadWriteDocument` so the user can read a selection and explicitly apply a suggestion. It requires WordApi 1.1. Open the add-in from **My Add-ins**; this preview has no custom ribbon button.

The manifest version is `1.0.0.0` because Microsoft's validator requires a version of at least 1.0; this does not change the development-preview status. Dedicated 32×32 and 64×64 PNG icons are derived from the existing SomVerba logo and checked by the manifest regression tests.

## Local HTTPS setup

1. Prepare the existing local application/database using [LOCAL-DEMO.md](LOCAL-DEMO.md) and [NEON-MIGRATION.md](NEON-MIGRATION.md). Integration tests must still use disposable local PostgreSQL. Docker being unavailable blocks database-backed acceptance checks; do not substitute production data.
2. Configure `apps/website/.env.local` for your local database and AI provider, with `NEON_AUTH_URL=https://localhost:3000` and the existing development `NEON_AUTH_SECRET`. Do not commit credentials. Use a verified development account with AI entitlement/credits. If the API is hosted separately, follow its existing configuration rather than copying production secrets.
3. Install dependencies only from the repository root (`pnpm install --frozen-lockfile`) if needed. Stop only a development server you own on port 3000 before starting:

   ```powershell
   pnpm --filter website exec next dev --experimental-https --hostname localhost --port 3000
   ```

   The installed Next.js CLI supports this development-only flag and creates a locally trusted certificate using mkcert. Certificate installation may request local approval. If your machine already has trusted localhost certificates, supply `--experimental-https-key <path>` and `--experimental-https-cert <path>`. Never disable TLS validation to make Office load the pane. Keep private keys out of git.
4. Visit `https://localhost:3000/en/word/taskpane` in a browser to verify the certificate and page load. Outside Word, document actions should explain that Word is required. Use the same HTTPS origin for the website sign-in and connection-code page. An HTTP demo server on port 3310 does not satisfy this manifest.
5. Generate the manifest from the root:

   ```powershell
   node scripts/word-addin-manifest.mjs https://localhost:3000
   node --test scripts/word-addin-manifest.test.mjs
   pnpm dlx office-addin-manifest@3.0.1 validate apps/word-addin/manifest.xml
   ```

### Windows: mkcert fails while updating Java

If Next.js falls back to HTTP and running mkcert directly reports access denied for Java's `cacerts`, restrict mkcert to the Windows trust store. Word does not require the Java store. Run from the repository root in PowerShell:

```powershell
$env:TRUST_STORES = 'system'
pnpm --filter website exec next dev --experimental-https --hostname localhost --port 3000
```

Stop the previous HTTP development server first. Verify that Next.js prints `https://localhost:3000`, then open the task pane without a certificate warning. Do not change Java permissions or disable certificate validation. The environment setting applies only to this PowerShell session.

For an already generated certificate, bypass automatic generation explicitly (paths are relative to `apps/website`):

```powershell
pnpm --filter website exec next dev --experimental-https --experimental-https-key certificates/localhost-key.pem --experimental-https-cert certificates/localhost.pem --hostname localhost --port 3000
```

### Hosted preview

For a later hosted preview, generate a separate file with the actual HTTPS origin:

```powershell
node scripts/word-addin-manifest.mjs https://your-preview.example apps/word-addin/manifest.preview.xml
```

This only changes manifest URLs. It does not deploy a site, configure authentication origins, add a database binding, publish to Marketplace, or establish certificate trust. Do not distribute a localhost manifest to other people. Localhost refers to each user's own computer.

## Sideload for testing

**Word on the web:** open a disposable document, open **Add-ins / More Add-ins → My Add-ins → Upload My Add-in**, and upload `apps/word-addin/manifest.xml`. Depending on the current Word UI these controls are under Home or Insert. Your organization may disable sideloading. Microsoft documents the upload flow in [Sideload Office Add-ins to Office on the web](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-office-add-ins-for-testing). The browser must trust the HTTPS development certificate and permit access to the local development server.

**Word on Windows:** use the upload option if your Word build exposes it. Otherwise follow Microsoft's [trusted shared-folder catalog instructions](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins): place only the manifest in a dedicated shared folder, add that UNC folder under **File → Options → Trust Center → Trust Center Settings → Trusted Add-in Catalogs**, enable **Show in Menu**, restart Word and select the manifest under **My Add-ins → Shared Folder**. Do not share the repository or secret files. This is a development testing mechanism, not production distribution.

See Microsoft's [add-in-only XML manifest overview](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/xml-manifest-overview) for schema ordering and host/permission requirements. The included generator tests verify our configuration, icon dimensions and references. The pinned Microsoft validator above checks the schema and development manifest; it uses Microsoft's external validation service. A successful result does not certify the running add-in or publish it to Marketplace.

## Connect and use

Open the connection page from the pane, sign in to SomVerba in your browser, and generate a one-time connection code. Paste it into the pane. This avoids relying on third-party authentication cookies in Office. The pane holds its bearer credential in memory; reopening or refreshing requires connecting again. Disconnect revokes the credential. Use the existing account connection-revocation control to revoke all connected clients if needed; this preview shares that token family with the browser extension.

Select text in Word and click **Improve clarity**, **Fix grammar**, **Rewrite**, or **Shorten**. The action captures the current selection and generates a suggestion in one step. **Preview selection without AI** remains available when you want to inspect the captured text first. Only the captured selection is sent for AI processing when you request a suggestion; normal SomVerba usage limits apply. Review the returned text before applying it. Applying plain text can remove formatting inside the replaced selection, so start with a disposable copy and use Word Undo if necessary. Do not expect tracked changes, rich-format preservation or automatic document synchronization in this preview.

## Acceptance checklist

- Sideload the manifest in actual Word on Windows and Word on the web; confirm HTTPS and Office.js loading.
- Verify a real account can connect, disconnect and reconnect. Confirm expired/reused codes and revoked credentials fail clearly.
- Read a selection and request a suggestion; confirm credit accounting and errors with the configured AI provider.
- Move the cursor before applying; confirm the result targets the originally captured passage, not the new selection. Edit the original passage before applying; confirm the add-in refuses to overwrite changed content.
- Apply a reviewed result to an unchanged selection; verify surrounding text, Word Undo and document saving.
- Exercise empty selections, document protection, Office host/API unavailability, network failures and pane refresh.
- Confirm no token is persisted and no document content is sent before the explicit generation action.

Automated bridge tests mock Office APIs and cannot certify actual Word behavior. Real Office sideloading, provider connectivity and complete browser/Worker acceptance remain release gates until executed and recorded. The earlier Docker startup issue does not need to be solved to inspect the manifest, but does need to be resolved for the existing disposable local database test environment.

Run `pnpm run e2e:word` for the isolated browser task-pane checks across Chromium, Firefox and WebKit. Those checks use mocked Office and backend responses on a separate development port and do not need Docker; they verify the interface flow, not real Office runtime behavior or PostgreSQL/AI integration.

## Local validation — 2026-11-04

- Full unit suite after review fixes: **437 tests passed across 78 files**, exit code 0.
- Word task-pane browser suite: **30 checks passed** across Chromium, Firefox and WebKit, including hydration, Office history restoration, rewrite/apply, insertion, refresh, source changes during generation, uncertain writes, malformed successful response retries and failed selection-tracking cleanup. Office and API responses were mocked.
- Manifest generator: **4 tests passed**; Microsoft's pinned validator also passed XML schema and development-manifest validation. Run `pnpm run word:validate` to repeat it (requires network access).
- CI now runs the pinned Microsoft validator in addition to the deterministic manifest tests.
- Website TypeScript passed. Scoped lint passed with three hook warnings and no errors.
- Agent review prompted fixes for long-lived token timers, failed connection cleanup, stale selection reads, Office.js history compatibility and hydration input loss. The final review found no further blocking issue in inspected paths. The actual Word acceptance checklist above remains pending; this preview is not production-certified.

Subsequent manifest review corrected the oversized icon asset and added exact PNG dimension checks. Microsoft's `office-addin-manifest@3.0.1` initially rejected version `0.1.0.0`; after changing it to `1.0.0.0`, its XML schema and full development-manifest validation passed (exit 0). All four manifest regression tests also passed. These results do not validate live HTTPS loading, actual Word behavior or Marketplace publication.

Confirmed failed AI requests now permit a fresh request ID; uncertain network responses retain the ID to avoid duplicate charging. Expiry, late connection completion, failed disconnect and revoked credentials have regression coverage. The PostgreSQL regression for terminal failure/refund/retry accounting was added but could not run because the disposable Docker engine remains unavailable.

When Word cannot acknowledge a submitted write, the pane clears the capture and requires the user to inspect Word before reading a new selection. It does not blindly repeat an insertion. Text checking and writing remain separate Word batches, not an atomic lock against simultaneous coauthor edits; real Word concurrency, protected-document and Undo acceptance checks remain pending.

The latest review fixes validate successful rewrite response bodies before discarding retry identity and attempt explicit range cleanup when selection tracking fails. The lost-COMMIT-acknowledgement unit regression exercises the real AI service and transaction helper against a transactional SQL double: a completed result remains charged once, receives no refund or terminal-failure marker, and is recovered by the same-ID retry. An equivalent real-PostgreSQL regression was added but remains unexecuted locally while Docker is unavailable. Independent agents reviewed the final changes and found no additional blocking issue in the inspected paths.

## One-click editing review — 2026-11-04

Firefox completed the UI assertions but stalled during context disposal with the Next.js development page still active. The browser harness now navigates to about:blank before Firefox context disposal, retaining the existing timeout, assertions, and failure traces. The full matrix passed 39 tests (13 each in Chromium, Firefox, and WebKit), with Office and API responses mocked.

Review fixed a failed-read edge case: choosing another action no longer changes the task associated with an existing capture unless the new capture succeeds. Tests verify preservation of both the task and ambiguous request ID, all four actions capturing fresh selections without writing, and session expiry during capture. The focused Word/authentication/retry suite passed 63 tests; all four manifest generator tests and website TypeScript checks passed. This was not a full repository test run.

Resolved in the subsequent timeout fix: wordApi now applies a 60-second deadline across both fetch and response-body reading, aborts stalled transport, and clears the timer on every settled path. A timeout is non-terminal: the pane retains the request ID for retries of the same rewrite. Late responses cannot replace the timeout or populate the suggestion. Real Word host, Undo, protected-document and live-provider acceptance checks remain separate from these mocked browser tests.

Timeout validation — 2026-11-04: all 42 Word browser cases passed (14 each in Chromium, Firefox and WebKit), along with 69 focused unit tests, four manifest tests, website TypeScript, and scoped API lint. Regressions cover stalled headers and response bodies, aborting transport, timer cleanup, ignoring late responses, re-enabling pane controls, and preserving request identity through both one-click and captured-passage retries. The final code review found no additional issues in the timeout changes. Browser tests mock Office and AI; live Word/provider acceptance remains pending.

Retry identity follow-up — 2026-11-04: manually reading the same passage after an ambiguous timeout now preserves the unresolved request ID, just like the one-click retry. Generation still creates a new ID when the text or task changes. Four new React regression cases cover manual preview followed by both retry paths and changed text/task.

The browser suite now uses a loopback HTTP server that sends JSON headers and a partial body, then stalls. It verifies the native body reader rejects with AbortError at the deadline, controls unlock, manual preview/retry keeps the full payload and request ID, and no Word write occurs. The fixture observes body cancellation rather than immediate socket closure and avoids mocked redirects unsupported by WebKit. Office and AI accounting remain mocked; no remote database is used.

Final validation: 45 browser tests passed (15 each in Chromium, Firefox and WebKit), 73 focused unit tests passed, four manifest tests passed, and website TypeScript passed. Scoped lint reported zero errors and three existing hook warnings. Review found no further issue in these changes. Real Word host and live-provider acceptance remain pending.

## Actual-host and PostgreSQL follow-up — 2026-11-04

Inspected the existing Word on Windows task pane at https://localhost:3000: the pane loaded, displayed the connected account and its captured passage, and correctly reported that AI writing was not configured. No provider keys were configured in apps/website/.env.local. Live generation, replacement/insertion, Undo and protected-document acceptance therefore remain pending; the existing captured state is not a fresh end-to-end pass.

Ran ai-billing.integration.ts against a new temporary PostgreSQL 18 cluster bound only to 127.0.0.1:55432. All 26 integration tests passed, including confirmed failure/refund/retry and real COMMIT followed by simulated lost acknowledgement, then same-ID replay without another charge. AI responses/payment events were controlled test fixtures. No Neon data was changed by these tests.

The Word support-link review exposed public navigation that always advertised sign-in and signup. The shared header and footer now use the browser session to offer Dashboard to signed-in visitors. Word bearer connections remain separate from browser-cookie sessions; no token is transferred through the support URL.

Support navigation validation: all six signed-in/guest browser cases passed across Chromium, Firefox and WebKit, covering desktop navigation, mobile navigation and footer actions. This was a targeted run, not a rerun of the complete Word suite.

The dashboard language selector now lives in the account menu. Three React integration cases passed, and all 12 responsive browser scenarios passed across runs (320px phone, 768px tablet, 1440px desktop and short landscape in each engine). One initial Chromium cold-start loading timeout passed on rerun. Tests verify menu bounds, locale selection and preservation of the current path, query and hash. Development-server logs included aborted-request errors during full-page navigation. Website TypeScript, scoped component lint and diff whitespace checks passed. Physical devices and unrelated application pages were not certified by these checks. The temporary local PostgreSQL server was stopped after validation.
