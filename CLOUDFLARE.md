# Cloudflare deployment preparation

## Staging only

The `staging` Wrangler environment deploys `somverba-api-staging` and
`somverba-web-staging` to account `aa4ddf134bcc0bb45df66a06a3e62afd`.
The web Worker is public on its workers.dev URL. Its `API` service binding
points only to the private staging API. Uploaded files use the separate private
`somverba-private-files-staging` R2 bucket. Staging has no scheduled cleanup jobs.

Run from the workspace root, deploying the API before the website:

```sh
pnpm --filter @somverba/api deploy:staging
pnpm --filter website deploy:staging
```

These commands preserve variables configured in the dashboard. Keep secrets in
Cloudflare, never in Wrangler config. Configure `NEON_AUTH_URL` on both Workers
to the staging website origin. Configure `NEON_AUTH_SECRET`, email, Google OAuth,
AI and payment provider secrets on the staging API as needed.

The initial staging shell deliberately has no `HYPERDRIVE` binding. Add a
Hyperdrive connection to a **separate staging Neon database** and record its ID
in `env.staging.hyperdrive` before a future config-based deployment. Apply the
existing migrations explicitly to that staging database. Until then, API calls
return 503 rather than connecting to any production database. Environment
variables alone do not create the Hyperdrive database binding.

Cloudflare may label the active release of each Worker **Production**. A release
of `somverba-web-staging` still serves staging; it does not deploy the production
Worker. Cloudflare Git builds connect only to the two staging Workers and track
`codex/staging-deployment`, which contains the current `apps/` layout. The real
production Workers remain a separate manual deployment. Browser extension
releases remain a separate marketplace process.

### Previews Base and Git builds

Both staging configs define `env.staging.previews`, matching the dashboard's
**Previews Base** settings. API previews use the separate private
`somverba-private-files-preview` bucket. Native web Previews Base has no `API`
binding and fails closed for backend requests. Use the isolated branch deployment
below for functional previews. Cloudflare service bindings target a Worker's
active deployment, so each branch needs a dedicated private API Worker.

Create feature branches from the current staging source until its `apps/` move
is merged into your normal development branch. Older branches using `website/`
instead of `apps/website/` need that change before their Git builds can succeed.

API build command: `pnpm --filter @somverba/api exec wrangler deploy --env staging --dry-run`

API deploy command: `pnpm --filter @somverba/api exec wrangler deploy --env staging --keep-vars`

API Preview command: `pnpm --filter @somverba/api exec wrangler preview --env staging`

Website build command: `pnpm --filter website exec opennextjs-cloudflare build --env staging`

Website deploy command: `pnpm --filter website exec wrangler deploy --env staging --keep-vars`

Website Preview command: `pnpm --filter website exec wrangler preview --env staging`

All Git build commands run from repository root `/`. Configure build-time
`NODE_OPTIONS=--max-old-space-size=6144` on the website build. Runtime secrets
for the active staging deployment and **Previews Base** are configured separately;
secrets are not copied automatically. Authentication currently uses the staging
origin; configure and test the intended callback origin and trusted origins
before using OAuth from branch preview URLs. Add database bindings explicitly
when the staging/preview Neon databases are ready; migrations remain manual.

### Isolated branch previews

`scripts/branch-preview.mjs` provisions one Neon branch, Hyperdrive connection,
private R2 bucket, private API Worker and public website Worker per feature branch.
Resource names contain a hash of the full branch name and remain stable across
commits. Both Workers use the exact website origin for `NEON_AUTH_URL`. Better
Auth retains its single-origin trust check and host-only cookies. Each branch
derives a separate signing secret. Owner/admin file permissions remain unchanged.

Create a sanitized, non-default Neon branch named `preview-template`, with the
application database and role. Apply the existing checked SQL migrations manually
before enabling deployment. Do not put real users, sessions or private file
metadata into this template. New branches clone it once; existing previews retain
their data. Schema changes require explicit migration of the template and affected
preview branches. Deployment never runs schema push or automatic migrations.

Create a GitHub environment named `preview` with these variables:

```dotenv
CLOUDFLARE_ACCOUNT_ID=aa4ddf134bcc0bb45df66a06a3e62afd
CLOUDFLARE_WORKERS_SUBDOMAIN=somalia
NEON_PROJECT_ID=<preview Neon project>
NEON_PREVIEW_PARENT_BRANCH_ID=<preview-template branch ID>
NEON_PREVIEW_DATABASE=<application database name>
NEON_PREVIEW_ROLE=<application role name>
```

Add environment secrets `CLOUDFLARE_API_TOKEN`, `NEON_API_KEY` and
`PREVIEW_API_SECRETS`. The Cloudflare token needs Workers Scripts edit, Workers
R2 Storage edit, Hyperdrive edit and the account/subdomain permissions required by
Wrangler. The Neon key needs access to the dedicated preview project.
`PREVIEW_API_SECRETS` is a JSON object containing API runtime settings:

```json
{
  "NEON_AUTH_SECRET": "<random preview master secret of at least 32 characters>",
  "AUTH_RESEND_KEY": "<Resend key>",
  "NEON_EMAIL_FROM": "SomVerba <verified-sender@example.com>",
  "OPENROUTER_API_KEY": "<optional AI key>",
  "NEON_GOOGLE_CLIENT_ID": "<optional Google OAuth client ID>",
  "NEON_GOOGLE_CLIENT_SECRET": "<optional Google OAuth secret>"
}
```

Omit unused optional entries. Other supported keys are `NEON_ADMIN_EMAILS`,
`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AI_DEFAULT_MODEL` and
`NEXT_PUBLIC_EXTENSION_IDS`. Payment credentials and database/R2 overrides are
rejected. Secrets go to Wrangler through stdin and never into generated configs.

Set repository variable `ISOLATED_PREVIEWS_ENABLED=true` after setup. The
`Deploy isolated branch preview` workflow runs on feature pushes under `codex/`
or by manual dispatch on other feature branches. It excludes the staging branch
and does not run for fork pull requests. It reports the stable website URL and
Google callback URL in its Actions summary. Use this URL for authenticated testing,
rather than Cloudflare's native Previews Base URL.

Register the exact reported `/api/postgres/auth/callback/google` URL in the
preview Google OAuth client before testing Google login. Google does not accept
wildcard callback URLs. Email/password verification uses the preview origin and
does not need Google callback registration. Live sign-in still requires the actual
database, email credentials and deployed Workers.

Run `node --test scripts/branch-preview.test.mjs` to check pairing and isolation
without credentials or network access. Provisioning runs on the workflow's Linux
runner. Existing staging Git builds may remain enabled; their native web previews
are frontend-only. Disable native preview builds if their URLs are confusing.

Resources persist until explicitly removed. Retiring a branch requires checking
and removing its two `somverba-*-pr-<hash>` Workers, `somverba-files-pr-<hash>`
bucket, `somverba-preview-<hash>` Hyperdrive config and matching Neon branch.
Do not delete staging or template resources.

Use Linux/WSL for repeatable OpenNext builds. The website build uses Webpack;
Linux packaging avoids Windows symlink restrictions and native Sharp resolution
issues. `Build staging artifacts` produces a downloadable Linux web artifact
and staging extension build without Cloudflare credentials or a deployment step.

Private uploaded files require the API Worker's `FILES` R2 binding. See
[R2-STORAGE.md](R2-STORAGE.md) for bucket privacy, migration, access rules and
local development credentials. Enable R2 and provision the private bucket
before deploying the updated API.

The pnpm/Turborepo workspace keeps applications under `apps/` and shared
packages under `packages/`. Package names and filter commands remain unchanged:

| Workspace | Responsibility |
| --- | --- |
| `apps/website` | Next.js web app and OpenNext web Worker |
| `apps/api` | Hono API Worker, Hyperdrive connections and scheduled maintenance |
| `packages/database` | Drizzle schema and adapter for the existing PostgreSQL transactions |
| `packages/ui` | Shared UI primitives |
| `shared` | Shared application code |
| `apps/extension` | Browser extension |

The web Worker forwards `/api/postgres/*` through its `API` service binding.
Cookies, Origin validation and streaming responses retain the public web origin.
Server-rendered auth/dashboard/admin pages also resolve sessions through that
binding. The browser keeps using TanStack React Query and same-origin URLs.

Standard Next.js development continues to support embedded API routes. To test
the separate API locally, set `SOMVERBA_API_ORIGIN=http://localhost:8787` for Next.js
and run the API Worker with local Hyperdrive PostgreSQL configuration. Keep
`NEON_AUTH_URL` equal to the browser's web origin in both services.

## Commands

Use Node.js 24 and pnpm 11.16.0. Run `pnpm install --frozen-lockfile` at the root.
`pnpm bootstrap:dev` creates an isolated disposable local Docker PostgreSQL database,
applies migrations and seeds a verified demo account; it does not install dependencies.
`pnpm dev:demo` serves that demo and removes its owned database on normal exit.
Use `pnpm demo:stop` after an interrupted process. See LOCAL-DEMO.md.

Build the OpenNext deployment artifact on Linux (as CI does) or WSL. Windows
can run the application and tests, but OpenNext packaging may fail with `EPERM`
when its traced-file copy needs symbolic-link privileges.

```sh
pnpm dev:web
pnpm dev:api
pnpm --filter @somverba/api build
pnpm --filter website build:worker
pnpm test
pnpm test:postgres
pnpm exec playwright test -c e2e/postgres-workers.config.ts
```

The Worker browser command runs the generated OpenNext frontend and private API
locally against disposable PostgreSQL. Rebuild the Worker artifact after frontend
changes. `pnpm e2e:postgres` remains the embedded Node fallback; CI runs its focused
authentication smoke test in addition to the full two-Worker browser matrix.

For browser coverage of the deployment runtime, start the disposable PostgreSQL
test database on port 55432 as described in NEON-MIGRATION.md, then run:

```sh
pnpm --filter website build:worker
pnpm run e2e:setup
pnpm --filter website exec node test/worker-preview.mjs
pnpm exec playwright test -c e2e/postgres-workers.config.ts --project=chromium --project=firefox --project=webkit
```

The Worker browser configuration runs the generated OpenNext frontend on port
3200 and Hono API on port 8787, with an actual service binding between them.
It uses only synthetic local configuration and an explicit empty secrets file.
The separate `e2e/postgres.config.ts` continues to check the Node fallback.

Windows can run this Worker suite using an artifact built from the same source
on Linux. Package `apps/website/.open-next` with `tar --dereference` on Linux, then
extract it into the Windows checkout's `apps/website/.open-next` directory. This
avoids Windows symbolic-link privileges while preserving generated JavaScript,
Wasm and assets. Do not copy Linux `node_modules` over the Windows installation.
Rebuild the artifact whenever application source changes; the browser launcher
does not rebuild it automatically.

Do not use schema push to bypass the established migration ledger. Review the
target using `pnpm --filter website db:migrate`, then explicitly apply using
`pnpm --filter website db:migrate --apply`. See packages/database/README.md.

## Release gates

The owner has deferred domain/account configuration. No Worker has been deployed
and no production database or payment credentials have been verified.

Before deployment:

1. Create the Neon environments and Hyperdrive binding. Replace the API's zero
   placeholder Hyperdrive ID with the actual ID in a reviewed deployment config.
2. Configure the public HTTPS origin and route for the web Worker. Both workers
   intentionally have `workers_dev: false`; choose the hostname explicitly.
3. Configure secrets in the API Worker: authentication, email, enabled OAuth and
   AI providers, maintenance authorization, and the chosen wallet providers.
   The web Worker needs `NEON_AUTH_URL` and its `API` service binding. Never put
   secrets in committed Wrangler configs or public Next.js variables.
4. Apply migrations explicitly, then deploy API before web. Verify the configured
   service name matches the web binding. Keep old artifacts for rollback.
5. Run full automated checks and staging acceptance, including real email,
   OAuth, wallet reconciliation, imports/exports and installed extension access.
   A bundle build alone does not prove Worker runtime compatibility.
6. Verify scheduled cleanup, monitoring and backup restoration before launch.
7. Verify Cloudflare Images is available for the deployment account and review
   its transformation pricing. The production web config binds `IMAGES` so
   Next's image endpoint can resize and optimize images. In staging, request
   `/_next/image?url=%2Flogo.png&w=64&q=75` and confirm a successful image response
   with width at most 64 pixels and a smaller payload than the original logo.
   Also verify normal page images render and repeated requests use expected
   caching. Adding the binding locally does not activate an account service,
   deploy a Worker or perform a billable transformation.

The isolated browser/preview config intentionally omits `IMAGES`. OpenNext then
serves the original image bytes, so those tests verify image delivery rather
than production optimization. See [OpenNext image optimization](https://opennext.js.org/cloudflare/howtos/image)
and [Cloudflare Images bindings](https://developers.cloudflare.com/images/optimization/binding/).

Earlier GitHub CI runs were blocked by the account's billing/spending restriction.
Verify that restriction is resolved and obtain successful hosted checks for the
release revision. Local test passes do not substitute for those checks.
Do not claim production readiness until these gates have evidence.

Authentication rate limiting trusts only Cloudflare's cf-connecting-ip header inside the private API Worker. Keep the API reachable through the web Worker's service binding (workers_dev is disabled); only trusted Workers in this account should receive that binding. Web SSR forwards this header alongside the session cookie. Do not enable the Remove visitor IP headers transform on the web hostname. Node development intentionally trusts no forwarded IP headers; it uses Better Auth's development fallback, or a shared fail-closed bucket in production-mode local tests. A separate Node production deployment would need its own verified proxy boundary before accepting client IP headers. Cloudflare header behavior: https://developers.cloudflare.com/fundamentals/reference/http-headers/

## Local validation — 2026-10-28

- Unit suite: 290 tests across 47 files passed.
- Disposable PostgreSQL integration suite: 116 tests passed, including schema parity and rollback.
- Actual OpenNext web Worker plus Hono API Worker: all 390 scenarios have passing results across Chromium, Firefox, WebKit, Pixel 7 emulation and iPhone 13 emulation. These are not physical-device tests.
- The initial full matrix passed 384 and failed six. Three failures involved WebKit reload-cancellation assertions, corrected with strict request/response matching and regression tests. Three were local timing/hydration failures that passed unchanged on rerun. The final 16-case focused run passed; the two desktop WebKit timing cases also passed separately. No per-test timeouts were increased and automatic retries remained disabled. Local host memory pressure was observed; hosted CI and staging still need validation.
- Node fallback authentication/sign-out browser smoke: one test passed.
- Website/API TypeScript, extension typecheck/build, Linux OpenNext build, actual Worker session/SSR smoke and Wrangler dry runs passed. Final scoped lint and Git whitespace checks passed.

Original failure traces and subsequent run logs are retained locally under the ignored `e2e/postgres-test-results/` directory. No remote database migration, real wallet charge, deployment, commit or push was performed. `NEON_DATABASE_URL` was not configured in `apps/website/.env.local` at validation time. Existing application SQL remains in place behind the new Drizzle schema/adapter; this is not a rewrite of every query into Drizzle.
