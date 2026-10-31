// @vitest-environment node
import {expect,test,vi} from 'vitest';
import type {Pool} from 'pg';
vi.mock('./file-maintenance',()=>({cleanupFiles:vi.fn(async()=>{throw Error('R2 unavailable');})}));
vi.mock('./ai',()=>({expirePending:vi.fn(async()=>1)}));
import {expirePending} from './ai';
import {cleanupFiles} from './file-maintenance';
import {runMaintenance} from './maintenance';

test('R2 failure is reported while expiry, AI refunds and claim jobs continue',async()=>{
 const query=vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT user_id,count')?[{user_id:'writer',n:1}]:sql.includes('pg_try_advisory_xact_lock')?[{locked:false}]:[],rowCount:0}));
 const db={query,connect:async()=>({query,release:vi.fn()})} as unknown as Pool;
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 try {
  const result=await runMaintenance(db);
  expect(result.errors.files).toContain('retried');expect(result.morePossible).toBe(true);
  expect(expirePending).toHaveBeenCalledWith(db,'writer',1);expect(result.counts.aiRefunds).toBe(1);
  expect(query.mock.calls.some(([sql])=>sql.includes('DELETE FROM sv_extension_tokens'))).toBe(true);
  expect(result.counts.claims).toBe(0);
  expect(vi.mocked(cleanupFiles).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(expirePending).mock.invocationCallOrder[0]);
 } finally {log.mockRestore();}
});
