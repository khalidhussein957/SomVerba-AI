import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { transaction } from "./db";

/** Serialize schema upgrades and refuse changes to migrations already applied. */
export async function migrateSchema(db: Pool) {
  const directory = new URL("../../../postgres/", import.meta.url);
  const names = (await readdir(directory)).filter(name => /^\d{3}-[\w-]+\.sql$/.test(name)).sort();
  await transaction(db, async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(70192401)");
    await tx.query(`CREATE TABLE IF NOT EXISTS sv_schema_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const name of names) {
      const sql = await readFile(new URL(name, directory), "utf8");
      const hash = createHash("sha256").update(sql.replaceAll("\r\n", "\n")).digest("hex");
      const prior = (await tx.query("SELECT sha256 FROM sv_schema_migrations WHERE name=$1", [name])).rows[0];
      if (prior) {
        if (prior.sha256 !== hash) throw new Error(`Applied migration changed: ${name}`);
        continue;
      }
      await tx.query(sql);
      await tx.query("INSERT INTO sv_schema_migrations(name,sha256) VALUES($1,$2)", [name, hash]);
    }
  });
}
