// @vitest-environment node
import {describe,expect,test,vi} from 'vitest';
import {dispatch,selectRoute} from '../../../../apps/api/src/routes';
import {serveRequest} from '../../../../apps/api/src/lifetime';
import {database,createDatabasePool} from './db';
import {trackRequestWork,withPostgresRequest,type PostgresRequestContext} from './request-context';
import {serverEnvironment,withServerEnvironment} from '../../../../shared/server-environment';
import {scheduledMaintenance} from '../../../../apps/api/src/scheduled';
import {requestFileBucket} from '../../../../shared/file-bucket';

test.each([
 ['account','account',{}],['account/writing','account',{path:['writing']}],['admin/access','admin',{path:['access']}],
 ['ai/conversations','ai',{path:['conversations']}],['auth/sign-in/email','auth',{all:['sign-in','email']}],
 ['billing/webhook','billing',{path:['webhook']}],['editor/comments.createThread','editor',{operation:'comments.createThread'}],
 ['extension/chat/stream','extension',{path:['chat','stream']}],['files/upload','upload',{}],['files/report','file',{id:'report'}],
 ['inbox','inbox',{}],['maintenance','maintenance',{}],['project-ops','projectOps',{}],['workspace-ops','workspaceOps',{}],
 ['documents/doc/versions/version/restore','core',{path:['documents','doc','versions','version','restore']}],
 ['projects/book/draft','core',{path:['projects','book','draft']}],
])('Worker dispatch preserves %s route parameters', (path,name,params)=>{
 expect(selectRoute(`/api/postgres/${path}`)).toMatchObject({name,params});
});
test('Worker preserves method restrictions and extension preflight headers',async()=>{
 expect((await dispatch(new Request('https://app.test/api/postgres/files/upload'))).status).toBe(405);
 const response=await dispatch(new Request('https://app.test/api/postgres/extension/user',{method:'OPTIONS'}));
 expect(response.status).toBe(204);expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
 const options=await dispatch(new Request('https://app.test/api/postgres/account',{method:'OPTIONS'}));expect(options.status).toBe(204);expect(options.headers.get('Allow')).toContain('HEAD');
 expect((await dispatch(new Request('https://app.test/api/postgres/%E0%A4'))).status).toBe(400);
});
describe('Worker authentication parity',()=>{
 test.each(['projects','documents','documents/d/versions','documents/d/comments','account','admin/access','ai/conversations','billing/status','inbox','editor/documents.get','project-ops','workspace-ops'])('%s still denies an unverified session',async path=>{
  const context={pool:{},pending:new Set(),auth:{api:{getSession:async()=>null}}} as unknown as PostgresRequestContext;
  const post=['editor/documents.get','project-ops','workspace-ops'].includes(path);
  const response=await withServerEnvironment({NEON_AUTH_URL:'https://app.test'},()=>withPostgresRequest(context,()=>dispatch(new Request(`https://app.test/api/postgres/${path}`,{method:post?'POST':'GET'}))));
  expect(response.status).toBe(401);
 });
});
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};}
test('pool teardown ignores expected closed sockets but reports unexpected idle failures',async()=>{
 const log=vi.spyOn(console,'error').mockImplementation(()=>{}),pool=createDatabasePool('postgresql://unused@localhost/unused');
 try{pool.emit('error',new Error('unexpected idle failure'));expect(log).toHaveBeenCalledOnce();await pool.end();pool.emit('error',new Error('socket closed during teardown'));expect(log).toHaveBeenCalledOnce();}
 finally{log.mockRestore();if(!pool.ending)await pool.end();}
});
test('Worker pools and secrets stay isolated across concurrent requests and are closed after work',async()=>{
 const gate=deferred(),background:Promise<unknown>[]=[];
 const pools=[{end:vi.fn(async()=>{})},{end:vi.fn(async()=>{})}];
 const buckets=[{put:vi.fn(),get:vi.fn(),delete:vi.fn()},{put:vi.fn(),get:vi.fn(),delete:vi.fn()}];
 const results=await Promise.all(pools.map(async(pool,index)=>{
  const result=serveRequest(new Request('https://app.test/api/postgres/projects'),{HYPERDRIVE:{connectionString:`connection-${index}`},SECRET:`secret-${index}`,FILES:buckets[index]},{waitUntil:p=>{background.push(p);}},async()=>{
   expect(database()).toBe(pool);expect(requestFileBucket()).toBe(buckets[index]);await gate.promise;expect(database()).toBe(pool);expect(requestFileBucket()).toBe(buckets[index]);return Response.json({secret:serverEnvironment().SECRET});
  },(()=>pool) as unknown as typeof createDatabasePool);
  if(index===1)gate.resolve();return (await result).json();
 }));
 expect(results).toEqual([{secret:'secret-0'},{secret:'secret-1'}]);await Promise.all(background);
 pools.forEach(pool=>expect(pool.end).toHaveBeenCalledOnce());
});
test('disconnected streams retain their pool until persistence settles',async()=>{
 const gate=deferred(),end=vi.fn(async()=>{}),background:Promise<unknown>[]=[];
 const response=await serveRequest(new Request('https://app.test/api/postgres/ai/stream'),{HYPERDRIVE:{connectionString:'local'}},{waitUntil:p=>{background.push(p);}},async()=>{
  void trackRequestWork(gate.promise);return new Response(new ReadableStream());
 },(()=>({end})) as unknown as typeof createDatabasePool);
 await response.body!.cancel();expect(end).not.toHaveBeenCalled();gate.resolve();await Promise.all(background);expect(end).toHaveBeenCalledOnce();
});
test('failed requests release their pool and return a sanitized error',async()=>{
 const end=vi.fn(async()=>{}),background:Promise<unknown>[]=[];
 const response=await serveRequest(new Request('https://app.test'),{HYPERDRIVE:{connectionString:'local'}},{waitUntil:p=>{background.push(p);}},async()=>{throw new Error('secret details');},(()=>({end})) as unknown as typeof createDatabasePool);
 expect(response.status).toBe(500);expect(await response.text()).not.toContain('secret details');await Promise.all(background);expect(end).toHaveBeenCalledOnce();
});
test('scheduled maintenance fails closed without a credential',async()=>{
 const handle=vi.fn(async()=>Response.json({ok:true}));
 await expect(scheduledMaintenance({HYPERDRIVE:{connectionString:'unused'}},{waitUntil:()=>{}},handle)).rejects.toThrow('Maintenance credential is not configured');
 expect(handle).not.toHaveBeenCalled();
});
test('scheduled maintenance uses its private credential and the same scoped handler',async()=>{
 const background:Promise<unknown>[]=[];
 const handle=vi.fn(async(request:Request)=>{
  expect(new URL(request.url).pathname).toBe('/api/postgres/maintenance');expect(request.method).toBe('POST');
  expect(request.headers.get('authorization')).toBe('Bearer private-maintenance');expect(serverEnvironment().NEON_MAINTENANCE_SECRET).toBe('private-maintenance');
  return Response.json({done:true});
 });
 await scheduledMaintenance({HYPERDRIVE:{connectionString:'postgresql://unused@localhost/unused'},NEON_MAINTENANCE_SECRET:'private-maintenance'},{waitUntil:p=>{background.push(p);}},handle);
 expect(handle).toHaveBeenCalledOnce();await Promise.all(background);
});
