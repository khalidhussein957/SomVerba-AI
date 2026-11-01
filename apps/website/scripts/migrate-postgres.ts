import { migrateSchema } from "../src/server/postgres/schema";

import { getMigrations } from "better-auth/db/migration";
import { postgresAuth } from "../src/server/postgres/auth";
import { database } from "../src/server/postgres/db";

const target = new URL(process.env.NEON_DATABASE_URL ?? "");
console.log(`PostgreSQL migration target: ${target.hostname}${target.pathname}`);
if (!process.argv.includes("--apply")) {
  console.log("No changes made. Review apps/website/postgres/*.sql, then pass --apply.");
} else {
  const db = database();
  try {
    const migration = await getMigrations(postgresAuth().options);
    await migration.runMigrations();
    await migrateSchema(db);
    console.log("Authentication and migration workspace schema ready.");
  } finally { await db.end(); }
}
