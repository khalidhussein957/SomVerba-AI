import {dropTestDatabase} from "./test-database";
import {beforeAll,afterAll,expect,test} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {authorizeMaintenance,runMaintenance} from './maintenance';
import {documentService} from './documents';
import {workspaceService} from './workspaces';
import {aiService} from './ai';
import {billingService} from './billing';
import {runAiTool} from './ai-tools';
const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_maintenance_test_${crypto.randomUUID().replaceAll('-','')}`;url.pathname=`/${name}`;const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
beforeAll(async()=>{await admin.query(`CREATE DATABASE "${name}"`);await(await getMigrations(auth.options)).runMigrations();await migrateSchema(db);for(const user of ['owner','other'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@test.example`]);});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,name);await admin.end();});
test('maintenance requires a configured long bearer secret and compares exact credentials',()=>{
 const secret='maintenance-secret-longer-than-thirty-two-characters';expect(()=>authorizeMaintenance(null,secret)).toThrow();expect(()=>authorizeMaintenance(`Bearer ${secret}wrong`,secret)).toThrow();expect(()=>authorizeMaintenance(`Basic ${secret}`,secret)).toThrow();expect(()=>authorizeMaintenance(`Bearer ${secret}`,'')).toThrow();expect(()=>authorizeMaintenance(`Bearer ${secret}`,secret)).not.toThrow();
});
test('bounded cleanup preserves live invitations, tokens, notifications, cursors and completed orders',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Cleanup'}),doc=await documentService(db).create('owner',{title:'Cleanup document'}),org=crypto.randomUUID(),thread=crypto.randomUUID();
 await db.query("INSERT INTO sv_document_mentions(document_id,user_id,actor_id,created_at) VALUES($1,'other','owner','2000-01-01')",[doc.id]);
 await db.query('INSERT INTO sv_organizations(id,name,created_by) VALUES($1,$2,$3)',[org,'Cleanup university','owner']);await db.query('INSERT INTO sv_comment_threads(id,document_id,author_id) VALUES($1,$2,$3)',[thread,doc.id,'owner']);await billingService(db).accountSummary('owner');
 for(let i=0;i<3;i++){
  const old=i<2,expires=old?'2000-01-01':'2099-01-01',created=old?'2000-01-01':new Date().toISOString();
  await db.query("INSERT INTO sv_workspace_invitations(id,workspace_id,email,role,invited_by,expires_at) VALUES($1,$2,$3,'viewer','owner',$4)",[`wi${i}`,workspace.id,`${i}@test.example`,expires]);
  await db.query("INSERT INTO sv_org_invitations(id,organization_id,email,role,invited_by,expires_at) VALUES($1,$2,$3,'student','owner',$4)",[`oi${i}`,org,`${i}@test.example`,expires]);
  await db.query("INSERT INTO sv_extension_codes(code_hash,user_id,expires_at) VALUES($1,'owner',$2)",[`code${i}`,expires]);await db.query("INSERT INTO sv_extension_tokens(token_hash,user_id,expires_at) VALUES($1,'owner',$2)",[`token${i}`,expires]);
  await db.query("INSERT INTO sv_notifications(id,user_id,document_id,thread_id,actor_id,kind,preview,created_at) VALUES($1,'owner',$2,$3,'owner','comment','Preview',$4)",[`notification${i}`,doc.id,thread,created]);
  await db.query("INSERT INTO sv_document_cursors(document_id,user_id,session_id,anchor,head,version,updated_at) VALUES($1,'owner',$2,0,0,0,$3)",[doc.id,`session${i}`,created]);
  await db.query("INSERT INTO sv_credit_orders(id,account_id,user_id,pack_key,credits,amount_cents,status,created_at) VALUES($1,'user:owner','owner','credits_100',100,200,$2,'2000-01-01')",[`order${i}`,old?'pending':'paid']);
 }
 const first=await runMaintenance(db,1);expect(first.counts.documentMentions).toBe(1);for(const key of ['workspaceInvitations','organizationInvitations','extensionCodes','extensionTokens','notifications','cursors','creditOrders'])expect(first.counts[key]).toBe(1);
 await runMaintenance(db,1);const third=await runMaintenance(db,1);for(const key of ['workspaceInvitations','organizationInvitations','extensionCodes','extensionTokens','notifications','cursors','creditOrders'])expect(third.counts[key]).toBe(0);
 expect((await db.query("SELECT status FROM sv_credit_orders WHERE id='order2'")).rows[0].status).toBe('paid');expect((await db.query('SELECT count(*)::int n FROM sv_notifications')).rows[0].n).toBe(1);
});
test('orphan claims require a full grace period and current document marks protect them',async()=>{
 const doc=await documentService(db).create('owner',{title:'Claim cleanup'});for(const id of ['claim-kept','claim-missing'])await db.query("INSERT INTO sv_claims(id,document_id,author_id,text,created_at) VALUES($1,$2,'owner','Claim','2000-01-01')",[id,doc.id]);
 const marked={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Claim',marks:[{type:'claim',attrs:{claimId:'claim-kept'}}]}]}]};await db.query('UPDATE sv_documents SET content=$2 WHERE id=$1',[doc.id,marked]);
 await runMaintenance(db);expect((await db.query('SELECT count(*)::int n FROM sv_claims')).rows[0].n).toBe(2);
 await db.query("UPDATE sv_claims SET orphaned_at='2000-01-01'");await runMaintenance(db);expect((await db.query('SELECT id,orphaned_at FROM sv_claims')).rows).toEqual([{id:'claim-kept',orphaned_at:null}]);
});
test('scheduled expiry refunds abandoned AI exactly once and prevents late completion',async()=>{
 let release!:(value:{text:string;model:string;provider:'openai';inputTokens:number;outputTokens:number;attempts:[]})=>void;const deferred=new Promise<Parameters<typeof release>[0]>(resolve=>{release=resolve;});let started!:()=>void;const ready=new Promise<void>(resolve=>{started=resolve;});const requestId=crypto.randomUUID();
 const running=aiService(db,async()=>{started();return deferred;}).generate('owner',{requestId,feature:'fix',text:'Text'});const rejected=expect(running).rejects.toMatchObject({status:409});await ready;await db.query("UPDATE sv_ai_requests SET expires_at='2000-01-01' WHERE id=$1",[requestId]);
 expect((await runMaintenance(db)).counts.aiRefunds).toBe(1);expect((await runMaintenance(db)).counts.aiRefunds).toBe(0);release({text:'Done',model:'gpt-4o-mini',provider:'openai',inputTokens:1,outputTokens:1,attempts:[]});await rejected;expect((await billingService(db).usage('owner')).smallCount).toBe(0);
});
test('source tools find later report chunks without leaking another workspace',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Sources'}),source=crypto.randomUUID();await db.query("INSERT INTO sv_sources(id,workspace_id,created_by,provider,metadata) VALUES($1,$2,'owner','upload',$3)",[source,workspace.id,{title:'Full report',content:'Preview only'}]);await db.query('INSERT INTO sv_source_chunks(source_id,position,content) VALUES($1,20,$2)',[source,'Later section with distinctive evidence.']);
 expect(await runAiTool(db,'owner',{tool:'search_sources',args:{query:'distinctive'}})).toEqual([expect.objectContaining({id:source,excerpt:expect.stringContaining('distinctive evidence')})]);expect(await runAiTool(db,'other',{tool:'search_sources',args:{query:'distinctive'}})).toEqual([]);
});
