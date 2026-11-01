import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {editorFiles} from './editor-files';
import {workspaceService} from './workspaces';
import {migrateFilesToR2,cleanupFiles} from './file-maintenance';
import {testObjects} from '../../../test/r2-postgres-setup';
import {documentService} from './documents';
import {projectService} from './projects';
import {postgresEditorSchema} from '../../lib/postgres/editor-schema';
import {replaceDocument} from '../../lib/postgres/replace-document';
import {assertFileStorageQuota} from './entitlements';
import {transaction} from './db';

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
 await db.query("INSERT INTO sv_editor_uploads(id,user_id,workspace_id,purpose,token_hash,state,bytes,name) VALUES($1,'editor',$2,'research',$1,'done',$3,'Report')",[file,workspace.id,Buffer.from('report')]);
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

test('workspace admins cannot read another uploader original; application admins can',async()=>{
 const {workspace,file}=await report(),files=editorFiles(db);
 await expect(files.download('owner',file)).rejects.toMatchObject({status:404});
 await expect(files.remove('owner',file)).rejects.toMatchObject({status:404});
 expect(await files.list('owner',workspace)).toEqual([]);
 expect(await(await files.download('editor',file)).text()).toBe('report');
 await db.query("INSERT INTO sv_user_admins(user_id) VALUES('owner')");
 try {expect(await(await files.download('owner',file)).text()).toBe('report');expect(await files.list('owner',workspace)).toHaveLength(1);}
 finally {await db.query("DELETE FROM sv_user_admins WHERE user_id='owner'");}
});

test('verified migration clears database bytes and workspace cascades queue R2 cleanup',async()=>{
 const {workspace,file}=await report();
 await migrateFilesToR2(db,100);
 const row=(await db.query('SELECT bytes,object_key,byte_size FROM sv_editor_uploads WHERE id=$1',[file])).rows[0];
 expect(row.bytes).toBeNull();expect(Number(row.byte_size)).toBe(6);expect(testObjects.has(row.object_key)).toBe(true);
 expect(await(await editorFiles(db).download('editor',file)).text()).toBe('report');
 await db.query('DELETE FROM sv_workspaces WHERE id=$1',[workspace]);
 expect((await db.query('SELECT object_key FROM sv_file_deletions WHERE object_key=$1',[row.object_key])).rowCount).toBe(1);
 await db.query("UPDATE sv_file_deletions SET created_at=now()-interval '2 hours' WHERE object_key=$1",[row.object_key]);
 await cleanupFiles(db,100);expect(testObjects.has(row.object_key)).toBe(false);
});

test('collaborative imports bind images, enforce revocation and clean up with the document',async()=>{
 const {workspace}=await report(),doc=await documentService(db).create('editor',{workspaceId:workspace,title:'Imported document'}),image=crypto.randomUUID();
 const bytes=Buffer.from([137,80,78,71,13,10,26,10]);
 await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,state,content_type,bytes,import_expires_at)
  VALUES($1,'editor','image',$1,'done','image/png',$2,now()+interval '1 day')`,[image,bytes]);
 const before=postgresEditorSchema.node('doc',null,[postgresEditorSchema.node('paragraph')]);
 const after=postgresEditorSchema.nodeFromJSON({type:'doc',content:[{type:'image',attrs:{src:`/api/postgres/files/${image}`}}]});
 const steps=replaceDocument(before,after).steps.map(step=>step.toJSON());
 await projectService(db).submit('editor',doc.id,{version:0,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps});
 expect((await db.query('SELECT document_id,workspace_id,import_expires_at FROM sv_editor_uploads WHERE id=$1',[image])).rows[0]).toEqual({document_id:doc.id,workspace_id:workspace,import_expires_at:null});
 expect((await editorFiles(db).download('editor',image)).status).toBe(200);
 await workspaceService(db).member('owner',workspace,{userId:'editor',expectedRole:'editor',role:null});
 await expect(editorFiles(db).download('editor',image)).rejects.toMatchObject({status:404});
 await db.query('DELETE FROM sv_documents WHERE id=$1',[doc.id]);
 expect((await db.query('SELECT id FROM sv_editor_uploads WHERE id=$1',[image])).rowCount).toBe(0);
});

test('explicit unfinished imports expire while saved images survive upload-token expiry',async()=>{
 const abandoned=crypto.randomUUID(),saved=crypto.randomUUID();
 for(const [id,staged] of [[abandoned,true],[saved,false]] as const)await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,state,expires_at,import_expires_at)
  VALUES($1,'editor','image',$1,'done',now()-interval '2 days',CASE WHEN $2 THEN now()-interval '1 day' ELSE NULL END)`,[id,staged]);
 await cleanupFiles(db,100);
 expect((await db.query('SELECT id FROM sv_editor_uploads WHERE id=ANY($1::text[])',[ [abandoned,saved] ])).rows).toEqual([{id:saved}]);
});

test('real SQL reservation counts an original and its replacement images once',async()=>{
 const parent=crypto.randomUUID(),child=crypto.randomUUID();
 const baseline=Number((await db.query('SELECT coalesce(sum(coalesce(byte_size,octet_length(bytes))),0) AS n FROM sv_editor_uploads WHERE user_id=$1',['editor'])).rows[0].n);
 // Use an isolated plan for this test so earlier fixtures cannot affect its boundary.
 await db.query(`INSERT INTO sv_billing_accounts(id,user_id,plan_key) VALUES('user:editor','editor','file-test') ON CONFLICT(id) DO UPDATE SET plan_key='file-test',status=NULL,subscription_id=NULL`);
 const {SEED_PLANS}=await import('../../../../../shared/plans');
 await db.query('INSERT INTO sv_plans(key,config) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET config=EXCLUDED.config',['file-test',{...SEED_PLANS[0],key:'file-test',maxFileStorageMb:25}]);
 await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,state,byte_size) VALUES($1,'editor','research',$1,'done',$2)`,[crypto.randomUUID(),20*1024*1024-baseline]);
 await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,state,byte_size) VALUES($1,'editor','import',$1,'uploaded',$2)`,[parent,4*1024*1024]);
 await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,state,import_parent_id) VALUES($1,'editor','image',$1,'pending',$2)`,[child,parent]);
 await transaction(db,async tx=>{await assertFileStorageQuota(tx,'editor',3*1024*1024,parent);await tx.query('UPDATE sv_editor_uploads SET byte_size=$2 WHERE id=$1',[child,3*1024*1024]);});
 await expect(transaction(db,tx=>assertFileStorageQuota(tx,'editor',2*1024*1024))).rejects.toMatchObject({status:409});
});
