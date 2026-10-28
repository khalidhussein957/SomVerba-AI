import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {editorFiles} from './editor-files';
import {workspaceService} from './workspaces';

const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_file_access_test_${crypto.randomUUID().replaceAll('-','')}`;
url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString(),statement_timeout:10000});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
beforeAll(async()=>{
 await admin.query(`CREATE DATABASE "${name}"`);
 await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);
 for(const id of ['owner','editor'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[id,`${id}@test.example`]);
});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,name);await admin.end();});

async function report() {
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Research'});
 await db.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,'editor','editor')",[workspace.id]);
 const file=crypto.randomUUID(),source=crypto.randomUUID();
 await db.query("INSERT INTO sv_editor_uploads(id,user_id,workspace_id,purpose,token_hash,state,bytes,name) VALUES($1,'owner',$2,'research',$1,'done',$3,'Report')",[file,workspace.id,Buffer.from('report')]);
 await db.query("INSERT INTO sv_sources(id,workspace_id,created_by,provider,metadata,file_id) VALUES($1,$2,'owner','upload','{}',$3)",[source,workspace.id,file]);
 return {workspace:workspace.id,file,source};
}
async function waitForLock(queryPrefix:string) {
 await vi.waitFor(async()=>{
  const result=await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1",[`${queryPrefix}%`]);
  expect(result.rows[0].n).toBeGreaterThan(0);
 },{timeout:5000});
}

test('report deletion retains authorization locks until the file and linked sources are deleted',async()=>{
 const {workspace,file,source}=await report(),blocker=await db.connect();
 let deletion:Promise<unknown>|undefined,demotion:Promise<unknown>|undefined;
 try {
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM sv_editor_uploads WHERE id=$1 FOR UPDATE',[file]);
  deletion=editorFiles(db).remove('editor',file);void deletion.catch(()=>{});
  await waitForLock('DELETE FROM sv_editor_uploads WHERE id=');
  demotion=workspaceService(db).member('owner',workspace,{userId:'editor',expectedRole:'editor',role:'viewer'});void demotion.catch(()=>{});
  // Observe actual PostgreSQL blocking, rather than relying on a timed delay.
  await waitForLock('SELECT organization_id FROM sv_workspaces WHERE id=');
  expect((await db.query("SELECT role FROM sv_memberships WHERE workspace_id=$1 AND user_id='editor'",[workspace])).rows[0].role).toBe('editor');
  await blocker.query('COMMIT');await deletion;await demotion;
  expect((await db.query('SELECT id FROM sv_editor_uploads WHERE id=$1',[file])).rowCount).toBe(0);
  expect((await db.query('SELECT id FROM sv_sources WHERE id=$1',[source])).rowCount).toBe(0);
 } finally {
  await blocker.query('ROLLBACK');blocker.release();await Promise.allSettled([deletion,demotion]);
 }
});

test.each(['viewer',null] as const)('a prior role change to %s prevents deletion and preserves linked research',async role=>{
 const {workspace,file,source}=await report();
 await workspaceService(db).member('owner',workspace,{userId:'editor',expectedRole:'editor',role});
 await expect(editorFiles(db).remove('editor',file)).rejects.toMatchObject({status:role?403:404});
 expect((await db.query('SELECT id FROM sv_editor_uploads WHERE id=$1',[file])).rowCount).toBe(1);
 expect((await db.query('SELECT id FROM sv_sources WHERE id=$1',[source])).rowCount).toBe(1);
});
