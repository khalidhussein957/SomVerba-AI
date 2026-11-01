# SomVerba website

The Next.js application uses PostgreSQL (including Neon), Better Auth and TanStack React Query.

Use Node.js 24 and pnpm 11.16.0. Install all workspace dependencies once from the repository root with `pnpm install --frozen-lockfile`, copy `apps/website/.env.example` to `apps/website/.env.local` if the latter does not exist, and follow [the migration and deployment guide](../../NEON-MIGRATION.md) for database/auth/email configuration. From the repository root:

```sh
pnpm --filter website db:migrate
pnpm --filter website db:migrate --apply
pnpm dev:web
```

The developer server uses port 3000. Run unit, PostgreSQL integration and browser tests from the repository root; the isolated browser server uses port 3200.
