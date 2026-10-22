import { readFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { postgresAuth } from "../src/server/postgres/auth";
import { database, transaction } from "../src/server/postgres/db";

const target = new URL(process.env.NEON_DATABASE_URL ?? "");
console.log(`PostgreSQL migration target: ${target.hostname}${target.pathname}`);
if (!process.argv.includes("--apply")) {
  console.log("No changes made. Review website/postgres/001-initial.sql, then pass --apply.");
} else {
  const db = database();
  try {
    const migration = await getMigrations(postgresAuth().options);
    await migration.runMigrations();
    const sql = await readFile(new URL("../postgres/001-initial.sql", import.meta.url), "utf8");
    await transaction(db, async client => { await client.query(sql); });
    console.log("Authentication and migration workspace schema ready.");
  } finally { await db.end(); }
}
