// @vitest-environment node
import {afterEach,expect,test,vi} from 'vitest';
afterEach(()=>vi.unstubAllEnvs());
test('Node browser tests cannot inherit a remote split-service API target',async()=>{
 vi.stubEnv('SOMVERBA_API_ORIGIN','https://production.invalid');
 const {default:config}=await import('./postgres.config');
 expect(config.webServer).toMatchObject({reuseExistingServer:false,env:{SOMVERBA_API_ORIGIN:'',NEON_DATABASE_URL:'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test'}});
});
test('Worker browser tests explicitly use the isolated local API and database',async()=>{
 vi.stubEnv('SOMVERBA_API_ORIGIN','https://production.invalid');
 const {default:config}=await import('./postgres-workers.config');
 // The launcher starts both Workers; never concatenate the base Node server.
 expect(config.webServer).toEqual([
   expect.objectContaining({command:'node test/browser.mjs',cwd:'../apps/website',url:'http://localhost:3200/api/postgres/auth/get-session',reuseExistingServer:false,env:expect.objectContaining({CLOUDFLARE_INCLUDE_PROCESS_ENV:'false',CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test'})}),
 ]);
});
