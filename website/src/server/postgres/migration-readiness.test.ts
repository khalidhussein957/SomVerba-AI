import { expect,test } from "vitest";
import { convexDependencies,productionConfigurationGaps } from "./migration-readiness";

test("migration audit distinguishes runtime imports from type-only references",()=>{
  expect(convexDependencies(`
    import type {Id} from '@convex/_generated/dataModel';
    import {type Doc} from '../../convex/_generated/dataModel';
    export {type Id} from 'convex/values';
    import {useQuery} from 'convex/react';
    import {api} from '@convex/_generated/api';
    import '@convex-dev/auth';
    const backend=import('convex/browser');
    const helper=require('../../convex/mentionRefs');
  `)).toEqual(['../../convex/mentionRefs','@convex-dev/auth','@convex/_generated/api','convex/browser','convex/react']);
});
test("migration audit catches mixed imports and runtime re-exports",()=>{
  expect(convexDependencies(`import {type Id, getFunctionName} from 'convex/server';export {api} from '@convex/_generated/api';export type {Doc} from '@convex/_generated/dataModel';`)).toEqual(['@convex/_generated/api','convex/server']);
});
test("migration audit ignores comments, strings and TanStack hooks",()=>{
  expect(convexDependencies(`// import {x} from 'convex/react'
    import {useQuery} from '@tanstack/react-query';const example="convex/react";`)).toEqual([]);
});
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
