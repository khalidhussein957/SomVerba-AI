# SomVerba API Worker

Hono dispatches `/api/postgres/*` to the existing Web Request/Response handlers.
Domain services stay in `apps/website/src/server/postgres`; this package does not
maintain another copy of authentication, permissions or billing logic.

Each request gets its own PostgreSQL pool via Hyperdrive, Better Auth instance
and immutable environment scope. Streaming AI work is registered before its
response returns. Pool shutdown waits for that work, including after response
cancellation. Workers' platform limits still apply to background execution;
expired AI reservations are recovered by scheduled maintenance.

Configure a real Hyperdrive binding and **disable Hyperdrive query caching**:
authorization, collaborative versions and quota accounting require fresh reads.
The all-zero binding ID in `wrangler.jsonc` is deliberately not deployable.
Use the same public origin for `NEON_AUTH_URL` as the frontend; the web Worker
forwards API requests through its service binding, preserving cookies and origin
checks. Do not expose a second cross-origin browser API to bypass these checks.

Set server secrets using Wrangler secrets/the hosting secret store, including
`NEON_AUTH_SECRET`, email delivery, selected AI/payment credentials and
`NEON_MAINTENANCE_SECRET`. No per-request assignment to `process.env` occurs.
The minute cron invokes the existing bounded maintenance handler with its
private credential. It fails closed when the credential is missing.

`pnpm --filter @somverba/api build` performs a real Wrangler bundle dry run.
`pnpm --filter @somverba/api typecheck` checks Worker imports. Existing regression
tests also cover route parity, scoped secrets/connections and stream cleanup.
Next route handlers remain available as the local Node fallback.

With disposable PostgreSQL running on port 55432, run
`pnpm --filter @somverba/api exec node test/runtime.mjs` for live workerd checks
of PostgreSQL, authentication, webhook bounds and PDF/DOCX extraction.
`pnpm exec playwright test --config=e2e/postgres-workers.config.ts --project=chromium --project=firefox --project=webkit`
runs the existing browser assertions through Hono/workerd. Build the frontend
first with `pnpm --filter website build:worker` on Linux or WSL. This isolated config
starts the Hono API on port 8787 and the generated OpenNext Worker on port 3200, uses an explicit empty secrets file and
never loads deployment provider credentials. The regular `postgres.config.ts`
continues testing the Node fallback.

PDF extraction uses the same pinned PDF.js engine as the Node parser, statically
bundled with its fake-worker handler. Font rendering and generated code are
disabled; extraction operates on uploaded bytes without filesystem paths.
