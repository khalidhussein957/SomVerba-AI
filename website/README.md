# SomVerba website

The Next.js application uses PostgreSQL (including Neon), Better Auth and TanStack React Query.

Install repository and website dependencies, copy `.env.example` to `.env.local`, and follow [the migration and deployment guide](../NEON-MIGRATION.md) for database/auth/email configuration.

```sh
bun install
bun run db:migrate
bun run db:migrate --apply
bun run dev
```

The developer server uses port 3000. Run unit, PostgreSQL integration and browser tests from the repository root; the isolated browser server uses port 3200.
