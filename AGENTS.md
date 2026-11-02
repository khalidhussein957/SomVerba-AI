# Project instructions

The website and browser extension use PostgreSQL (Neon), Better Auth and TanStack React Query. Keep backend services in apps/website/src/server/postgres and pure reusable code in shared. Read apps/website/AGENTS.md before modifying the Next.js application.

The repository is a pnpm/Turborepo workspace. apps/api hosts the Hono Cloudflare
Worker adapter; website hosts the OpenNext web adapter. packages/database owns
the Drizzle schema and packages/ui the shared UI primitives. Preserve existing
SQL migration checksums and transaction locks; do not replace the ledger with
an automatic schema push. Install dependencies from the root only. See
CLOUDFLARE.md and LOCAL-DEMO.md for deployment and isolated local development.

See NEON-MIGRATION.md for setup and validation, PRODUCTION.md for release checks, and POSTGRES-MAINTENANCE.md for scheduled retention. Use disposable local PostgreSQL for integration/browser tests; never point test cleanup at a remote database. Preserve all existing features and permissions when making changes.
