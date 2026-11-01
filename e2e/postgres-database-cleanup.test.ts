// @vitest-environment node
import {afterEach,expect,test,vi} from 'vitest';
import type {Pool} from 'pg';
import {dropTestDatabase} from '../apps/website/src/server/postgres/test-database';
const url='postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test';
afterEach(()=>vi.useRealTimers());
test('cleanup waits for a closing client absent from the pool before dropping without FORCE',async()=>{
 vi.useFakeTimers();
 const query=vi.fn().mockResolvedValueOnce({rowCount:1}).mockResolvedValueOnce({rowCount:0}).mockResolvedValue({});
 const pending=dropTestDatabase({options:{connectionString:url},query} as unknown as Pool,'sv_test_owned');
 await Promise.resolve();expect(query).toHaveBeenCalledTimes(1);
 await vi.advanceTimersByTimeAsync(25);await pending;
 expect(query).toHaveBeenLastCalledWith('DROP DATABASE IF EXISTS "sv_test_owned"');
 expect(query.mock.calls.every(([sql])=>!sql.includes('FORCE'))).toBe(true);
});
test('cleanup refuses a remote database or an unrelated local database',async()=>{
 for(const [connectionString,name] of [[url.replace('127.0.0.1','example.org'),'sv_test_owned'],[url,'somverba_test'],[url,'production'],[url,'sv_test";DROP']]){
  const query=vi.fn();await expect(dropTestDatabase({options:{connectionString},query} as unknown as Pool,name)).rejects.toThrow('Only isolated');expect(query).not.toHaveBeenCalled();
 }
});
test('a leaked connection fails cleanup instead of killing clients and hiding the leak',async()=>{
 vi.useFakeTimers();const query=vi.fn().mockResolvedValue({rowCount:1});
 const result=expect(dropTestDatabase({options:{connectionString:url},query} as unknown as Pool,'sv_test_leaked')).rejects.toThrow('did not close');
 await vi.advanceTimersByTimeAsync(10000);await result;
 expect(query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
});
