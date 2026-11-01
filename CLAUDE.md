# Project instructions

The website and browser extension use PostgreSQL (Neon), Better Auth and TanStack React Query. Keep backend services in apps/website/src/server/postgres and pure reusable code in shared. Read apps/website/AGENTS.md before modifying the Next.js application.

See NEON-MIGRATION.md for setup and validation, PRODUCTION.md for release checks, and POSTGRES-MAINTENANCE.md for scheduled retention. Use disposable local PostgreSQL for integration/browser tests; never point test cleanup at a remote database. Preserve all existing features and permissions when making changes.
