import { expect,test } from "vitest";
import { productionConfigurationGaps } from "./migration-readiness";

test("configuration audit reports missing values without returning credentials",()=>{
  const gaps=productionConfigurationGaps({NEON_DATABASE_URL:'postgresql://secret-user:secret-password@localhost:55432/test',NEON_AUTH_URL:'http://localhost:3000',NEON_AUTH_SECRET:'short-secret',NEON_GOOGLE_CLIENT_ID:'secret-client'});
  expect(gaps).toContain('Missing AUTH_RESEND_KEY');
  expect(gaps).toContain('Production database TLS must be required');
  expect(gaps).toContain('Configure both NEON_GOOGLE OAuth credentials');
  expect(JSON.stringify(gaps)).not.toContain('secret-user');expect(JSON.stringify(gaps)).not.toContain('short-secret');
});
test("complete static configuration does not claim live verification",()=>{
  expect(productionConfigurationGaps({NEON_DATABASE_URL:'postgresql://user:password@branch.neon.tech/db?sslmode=require',NEON_AUTH_URL:'https://example.com',NEON_AUTH_SECRET:'s'.repeat(32),AUTH_RESEND_KEY:'key',NEON_EMAIL_FROM:'test@example.com'})).toEqual([]);
});
