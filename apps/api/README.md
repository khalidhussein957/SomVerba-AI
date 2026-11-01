# SomVerba API Worker

## Setup and environment

Use Node.js 24 and pnpm 11.16.0. Install dependencies from the repository root
only with `pnpm install --frozen-lockfile`.

| File | Purpose |
| --- | --- |
| `.env.example` | API configuration reference |
| `.dev.vars.example` | Copy to `.dev.vars` for local Wrangler, if absent |
| `.env.production.example` | Remote API variables and secret names |
| `wrangler.jsonc` | Worker environments and bindings |

Local `.dev.vars` files are private and ignored by Git. Configure their empty
credentials before use. Set
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` in your shell to a
local disposable PostgreSQL connection before starting Wrangler. This is a CLI
environment setting; a string in `.dev.vars` alone does not create the binding.
Remote Workers use a real `HYPERDRIVE`
binding instead. `FILES` must bind this environment's private R2 bucket, and the
website binds this Worker as `API`. Disable Hyperdrive query caching.

Set `NEON_AUTH_URL` to the public website origin. Authentication requires
`NEON_AUTH_SECRET` with at least 32 random characters. Email signup requires
`AUTH_RESEND_KEY` and `NEON_EMAIL_FROM`. Google login needs its credentials and
the website's `/api/postgres/auth/callback/google` callback registered with
Google. Add AI/payment keys only for enabled providers. Extension IDs must match
the website build allowlist. Remote credentials belong in Cloudflare Secrets;
local `.dev.vars` is not uploaded as production secrets.

Run from the repository root:

```sh
pnpm dev:api
pnpm --filter @somverba/api typecheck
pnpm --filter @somverba/api build
```

The local API normally listens on port 8787. Standard `next dev` runs its embedded
API routes. `SOMVERBA_API_ORIGIN` only changes the website's local server-side
session lookup; it does not forward all browser API requests. Use the isolated
Worker harness below to test the complete split website/API flow without loading
deployment credentials.

See [CLOUDFLARE.md](../../CLOUDFLARE.md) for staging/preview deployment,
[NEON-MIGRATION.md](../../NEON-MIGRATION.md) for manual migrations and
[R2-STORAGE.md](../../R2-STORAGE.md) for storage permissions. Production release
remains manual. CI provisioning secrets are separate from API runtime secrets.

## Request lifecycle and validation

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
