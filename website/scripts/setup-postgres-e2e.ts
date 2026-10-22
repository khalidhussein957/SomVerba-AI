import { Pool } from "pg";
import { getMigrations } from "better-auth/db/migration";
import { readFile } from "node:fs/promises";
import { createPostgresAuth } from "../src/server/postgres/auth";
export default async function setup() {
  // Fixed disposable local target; never use application environment credentials.
  const db = new Pool({ connectionString: "postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test" });
  const codes = new Map<string, string>();
  const auth = createPostgresAuth(db, { url: "http://localhost:3200", secret: "local-e2e-only-secret-at-least-thirty-two-characters",
    sendOtp: async value => { codes.set(value.email, value.otp); } });
  try {
    await (await getMigrations(auth.options)).runMigrations();
    await db.query(await readFile(new URL("../postgres/001-initial.sql", import.meta.url), "utf8"));
    for (let index = 0; index < 3; index++) {
      const email = `postgres-e2e-${index}@example.test`;
      const existing = (await db.query("SELECT id FROM sv_auth_user WHERE email=$1", [email])).rows[0];
      if (existing) continue;
      const headers = { origin: "http://localhost:3200", "content-type": "application/json", "x-forwarded-for": `192.0.2.${index + 1}` };
      const signup = await auth.handler(new Request("http://localhost:3200/api/postgres/auth/sign-up/email", { method: "POST", headers,
        body: JSON.stringify({ email, password: "Postgres-e2e-password-123!", name: `Student ${index}` }) }));
      if (!signup.ok) throw new Error(`Test signup failed: ${signup.status}`);
      const verify = await auth.handler(new Request("http://localhost:3200/api/postgres/auth/email-otp/verify-email", { method: "POST", headers,
        body: JSON.stringify({ email, otp: codes.get(email) }) }));
      if (!verify.ok) throw new Error(`Test verification failed: ${verify.status}`);
    }
  } finally { await db.end(); }
}
await setup();
