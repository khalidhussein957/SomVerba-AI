import { migrateSchema } from "../src/server/postgres/schema";
import { Pool } from "pg";
import { getMigrations } from "better-auth/db/migration";

import { createPostgresAuth } from "../src/server/postgres/auth";
import {seedPlans} from '../src/server/postgres/entitlements';
export default async function setup() {
  // Fixed disposable local target; never use application environment credentials.
  const db = new Pool({ connectionString: "postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test" });
  const codes = new Map<string, string>();
  const auth = createPostgresAuth(db, { url: "http://localhost:3200", secret: "local-e2e-only-secret-at-least-thirty-two-characters",
    sendOtp: async value => { codes.set(value.email, value.otp); } });
  try {
    await (await getMigrations(auth.options)).runMigrations();
    await migrateSchema(db);
    await seedPlans(db);
    // Shared browser accounts accumulate documents across five browser projects.
    // Production quotas are tested with isolated accounts in integration tests.
    await db.query(`INSERT INTO sv_plans(key,config) SELECT 'browser-regression',config || '{"key":"browser-regression","displayName":"Browser regression","maxDocuments":10000}'::jsonb FROM sv_plans WHERE key='free' ON CONFLICT(key) DO UPDATE SET config=EXCLUDED.config`);
    for (let index = 0; index < 3; index++) {
      const email = `postgres-e2e-${index}@example.test`;
      const existing = (await db.query("SELECT id FROM sv_auth_user WHERE email=$1", [email])).rows[0];
      if (existing) {
        // Each matrix gets an independent mint budget; never weaken the service limit.
        await db.query('DELETE FROM sv_extension_limits WHERE user_id=$1',[existing.id]);
        await db.query("INSERT INTO sv_billing_accounts(id,user_id,plan_key) VALUES($1,$2,'browser-regression') ON CONFLICT(id) DO UPDATE SET plan_key=EXCLUDED.plan_key",[`user:${existing.id}`,existing.id]);
        continue;
      }
      const headers = { origin: "http://localhost:3200", "content-type": "application/json", "x-forwarded-for": `192.0.2.${index + 1}` };
      const signup = await auth.handler(new Request("http://localhost:3200/api/postgres/auth/sign-up/email", { method: "POST", headers,
        body: JSON.stringify({ email, password: "Postgres-e2e-password-123!", name: `Student ${index}` }) }));
      if (!signup.ok) throw new Error(`Test signup failed: ${signup.status}`);
      const verify = await auth.handler(new Request("http://localhost:3200/api/postgres/auth/email-otp/verify-email", { method: "POST", headers,
        body: JSON.stringify({ email, otp: codes.get(email) }) }));
      if (!verify.ok) throw new Error(`Test verification failed: ${verify.status}`);
      await db.query("INSERT INTO sv_billing_accounts(id,user_id,plan_key) SELECT 'user:'||id,id,'browser-regression' FROM sv_auth_user WHERE email=$1 ON CONFLICT(id) DO UPDATE SET plan_key=EXCLUDED.plan_key",[email]);
    }
    // These shared fixtures represent returning users. New-account onboarding is tested separately.
    await db.query(`INSERT INTO sv_writing_profiles(user_id,value)
      SELECT id,'{"onboardingStatus":"skipped"}'::jsonb FROM sv_auth_user
      WHERE email=ANY($1::text[]) AND "emailVerified"=true
      ON CONFLICT(user_id) DO UPDATE SET value=sv_writing_profiles.value || EXCLUDED.value`,
      [Array.from({length:3},(_,index)=>`postgres-e2e-${index}@example.test`)]);
  } finally { await db.end(); }
}
await setup();
