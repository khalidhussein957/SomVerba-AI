# SomVerba AI

SomVerba AI is a writing and research workspace with an English/Soomaali website
and a browser extension. It includes document editing, research sources and
citations, AI chat and rewriting, academic project workflows, team workspaces,
subscriptions and prepaid usage credits.

## Repository layout

| Folder | Purpose |
| --- | --- |
| [apps/website](apps/website/README.md) | Next.js website, OpenNext web Worker and PostgreSQL domain services |
| [apps/api](apps/api/README.md) | Hono Cloudflare API Worker adapter |
| [apps/extension](apps/extension/README.md) | Plasmo browser extension |
| packages/database | Shared Drizzle schema and database package |
| packages/ui | Shared UI primitives |
| shared | Pure reusable application code |
| scripts | Local demo and isolated branch preview tooling |
| e2e | Disposable PostgreSQL and browser test harnesses |

The project uses a pnpm/Turborepo workspace, PostgreSQL/Neon, Better Auth and
TanStack React Query. Cloudflare serves the website and private API as separate
Workers. Hyperdrive connects the API to PostgreSQL; private R2 stores uploaded
files. Backend services stay in `apps/website/src/server/postgres`.

## Local development

Use Node.js 24 and pnpm 11.16.0. Install dependencies from the repository root:

```sh
pnpm install --frozen-lockfile
```

For an isolated demo, start Docker Desktop and run:

```sh
pnpm bootstrap:dev
pnpm dev:demo
```

The demo serves `http://localhost:3310` with a disposable local database. See
[LOCAL-DEMO.md](LOCAL-DEMO.md) for credentials, cleanup and provider limitations.

For regular development, copy `apps/website/.env.example` to
`apps/website/.env.local` only if it does not exist, then configure your development
database and auth/email settings. Review and explicitly apply migrations before
starting the app:

```sh
pnpm --filter website db:migrate
pnpm --filter website db:migrate --apply
pnpm dev:web
```

The website runs at `http://localhost:3000` and defaults to `/en`. See the app
READMEs for the separate Worker development flow and extension builds.

## Environment files

| Template | Used for |
| --- | --- |
| `.env.example` | Repository test configuration |
| `.env.production.example` | CI/deployment automation reference |
| `apps/website/.env.example` | Local Node website and embedded backend |
| `apps/website/.env.production.example` | Cloudflare website runtime and build variables |
| `apps/api/.env.example` | API local settings reference |
| `apps/api/.env.production.example` | API deployment variables and secret names |
| `apps/api/.dev.vars.example` | Local Wrangler API variables |
| `apps/website/.dev.vars.example` | Local OpenNext Worker variables |
| `apps/extension/.env.example` | Local extension build origin |
| `apps/extension/.env.production.example` | Release extension build origin |

Examples contain placeholders only. Real `.env*` and `.dev.vars*` files are
ignored by Git. Do not overwrite an existing local file when copying templates.
`NEXT_PUBLIC_*` and `PLASMO_PUBLIC_*` values are public build inputs. Store server
secrets in Cloudflare or CI secrets. Bindings are objects configured through
Wrangler, not database passwords pasted into dotenv files.

## Checks

Run commands from the repository root:

```sh
pnpm test
pnpm typecheck
pnpm lint
node --test scripts/local-dev.test.mjs scripts/branch-preview.test.mjs
```

Integration and browser tests require a disposable local PostgreSQL database.
Follow [e2e/README.md](e2e/README.md); never point test cleanup at Neon or another
remote database. SQL migrations use checksums and transaction locks. Preserve
existing migrations and do not substitute automatic schema push.

## Deployment and maintenance

Staging and production are separate. Production release remains manual. Each
isolated branch preview uses its own private API, Neon branch and R2 bucket once
the provisioning credentials and template are configured.

- [CLOUDFLARE.md](CLOUDFLARE.md): bindings, staging, isolated previews and CI setup.
- [NEON-MIGRATION.md](NEON-MIGRATION.md): database, authentication and migrations.
- [R2-STORAGE.md](R2-STORAGE.md): private uploads and file migration.
- [PRODUCTION.md](PRODUCTION.md): release checks.
- [POSTGRES-MAINTENANCE.md](POSTGRES-MAINTENANCE.md): retention and maintenance.
