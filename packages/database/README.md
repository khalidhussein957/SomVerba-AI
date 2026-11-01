# PostgreSQL schema and typed queries

This package describes the deployed PostgreSQL schema in Drizzle and provides a typed query adapter. It shares the existing `pg` pool or an already locked transaction client; it does not replace authorization checks or transaction boundaries.

```ts
import {createDrizzleDatabase, schema} from '@somverba/database';
import {eq} from 'drizzle-orm';

const orm = createDrizzleDatabase(pool);
const user = await orm.select({id: schema.svAuthUser.id})
  .from(schema.svAuthUser).where(eq(schema.svAuthUser.id, userId));
```

Pass the `PoolClient` supplied by the existing `transaction()` helper when mixing typed queries with existing SQL. All statements then share the same connection, locks, commit, and rollback.

Typed timestamps return `Date`, PostgreSQL `bigint`/`bigserial` return JavaScript `bigint` without precision loss, and `bytea` returns `Buffer`. Convert bigint values deliberately before returning JSON. JSONB values remain `unknown` until validated by the feature's existing schema.

## Migration ownership

Existing installations continue using Better Auth's migration API followed by `apps/website/src/server/postgres/schema.ts`. The numbered SQL files under `apps/website/postgres` and their `sv_schema_migrations` checksums remain authoritative. Do not run Drizzle `push` or `migrate` against these installations: that would introduce a second migration history and can alter authorization constraints.

For each future schema change, add a new ordered SQL migration, update the Drizzle declarations, and run the PostgreSQL integration suite. Its parity regression builds both the authoritative migrations and the Drizzle declarations into separate disposable local databases, then compares their catalogs. Never rewrite previously applied SQL.

The Drizzle layer enables incremental typed-query adoption. Existing service SQL remains in place where its locking and permission behavior is already established; this package does not claim those queries have been rewritten.
