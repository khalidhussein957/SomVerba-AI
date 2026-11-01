# SomVerba website

The Next.js application uses PostgreSQL (including Neon), Better Auth and TanStack React Query.

Use Node.js 24 and pnpm 11.16.0. Install all workspace dependencies once from the repository root with `pnpm install --frozen-lockfile`, copy `apps/website/.env.example` to `apps/website/.env.local` if the latter does not exist, and follow [the migration and deployment guide](../../NEON-MIGRATION.md) for database/auth/email configuration. From the repository root:

```sh
pnpm --filter website db:migrate
pnpm --filter website db:migrate --apply
pnpm dev:web
```

The developer server uses port 3000. Run unit, PostgreSQL integration and browser tests from the repository root; the isolated browser server uses port 3200.

## Application structure

| Location | Responsibility |
| --- | --- |
| `src/app/[locale]` | Marketing, authentication and application routes |
| `src/components` | Forms, dashboard, editor and research interface |
| `src/server/postgres` | Database-backed services, auth and permissions |
| `src/lib/postgres` | API clients and React Query integration |
| `src/i18n` | English/Soomaali routing and translations |
| `cloudflare-worker.ts` | OpenNext entry and same-origin API forwarding |

English is the default at `/en`; Soomaali uses `/so`. The app includes signup
personalization, document editing, AI chat, research, teams, billing and
administration. External integrations require their corresponding API credentials.

## Environment files

- `.env.example` is the complete local Node/embedded backend template. Copy it to
  `.env.local` if absent, then configure the database, auth/email and providers.
- `.dev.vars.example` is for local OpenNext/Wrangler. Copy it to `.dev.vars` if
  absent. Standard `next dev` uses `.env.local` instead.
- `.env.production.example` lists Cloudflare website settings. The deployed web
  Worker needs an `API` service binding and `NEON_AUTH_URL`. `ASSETS` comes from
  the build. Database, file and provider credentials belong on the API Worker.

Standard `next dev` uses embedded API routes. The optional `SOMVERBA_API_ORIGIN`
setting changes only the server-side session lookup. For the complete split
website/API Worker flow, use the harness in the [API README](../api/README.md).
Both Workers must use the same website origin for `NEON_AUTH_URL`.

`SITE_URL`, `NEXT_PUBLIC_EXTENSION_IDS` and `NEXT_PUBLIC_CHROME_STORE_URL` are
website build settings. Rebuild when public settings change. Set the same
extension allowlist on the API runtime. Never put secrets in `NEXT_PUBLIC_*`.

## Build and checks

Run from the repository root:

```sh
pnpm --filter website build
pnpm --filter website typecheck
pnpm --filter website lint
pnpm test
```

Use Linux/WSL for repeatable OpenNext packaging:

```sh
pnpm --filter website exec opennextjs-cloudflare build --env staging
```

Production release remains manual. See [CLOUDFLARE.md](../../CLOUDFLARE.md) for
bindings and isolated previews. Each functional branch preview uses a dedicated
backend, database and files; native web previews have no staging API fallback.
Apply migrations explicitly and retain their checksums and locks. Use only
disposable local databases for integration/browser tests. Read
[e2e/README.md](../../e2e/README.md) and [LOCAL-DEMO.md](../../LOCAL-DEMO.md).
