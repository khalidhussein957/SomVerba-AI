import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test} from 'vitest';
import {Pool,type PoolClient} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {editorOperations} from './editor-operations';
import {documentService} from './documents';
import {projectOperation} from './project-operations';
import {workspaceService} from './workspaces';
import {editorFiles} from './editor-files';
import {billingAccount,seedPlans} from './entitlements';

const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_document_locks_${crypto.randomUUID().replaceAll('-','')}`;
url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
beforeAll(async()=>{
 await admin.query(`CREATE DATABASE "${name}"`);
 const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
 await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);await seedPlans(db);
});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,name);await admin.end();});
async function fixture(){
 const user=crypto.randomUUID();
 await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@test.example`]);
 const workspace=await workspaceService(db).create(user,{name:'Concurrent workspace',requestId:crypto.randomUUID()});
 return {user,workspace:workspace.id};
}
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};}

for(const operation of ['academicProjects.create','documents.create','academicProjects.duplicate']){
 test(`${operation} cannot hold a workspace while account deletion holds the user lock`,async()=>{
  const {user,workspace}=await fixture();
  const projectId=await projectOperation(db,user,'academicProjects.create',{workspaceId:workspace,title:'Existing project'});
  const blocker=await db.connect(),application=`account-lock-${crypto.randomUUID()}`;
  const creationPool=new Pool({connectionString:url.toString(),application_name:application,statement_timeout:10000});
  let creation:Promise<unknown>|undefined;
  try{
   // This is account deletion's first lock. Its next workspace lock must be free.
   await blocker.query('BEGIN');await blocker.query('SELECT id FROM sv_auth_user WHERE id=$1 FOR UPDATE',[user]);
   const args=operation==='academicProjects.create'?{workspaceId:workspace,title:'New project'}:operation==='documents.create'?{projectId,title:'Companion'}:{projectId};
   creation=projectOperation(creationPool,user,operation,args);void creation.catch(()=>{});
   await expect.poll(async()=>Number((await db.query("SELECT count(*) FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[application])).rows[0].count),{timeout:5000}).toBe(1);
   await blocker.query('SELECT id FROM sv_workspaces WHERE id=$1 FOR UPDATE NOWAIT',[workspace]);
   await blocker.query('COMMIT');await creation;
  }finally{
   await blocker.query('ROLLBACK');blocker.release();await Promise.allSettled(creation?[creation]:[]);await creationPool.end();
  }
 });
 for(const entrant of ['document','upload']){
  test(`${entrant} and ${operation} serialize without a quota/workspace deadlock`,async()=>{
   const {user,workspace}=await fixture();
   const projectId=await projectOperation(db,user,'academicProjects.create',{workspaceId:workspace,title:'Original project'});
   await billingAccount(db,user);
   const uploadUrl=entrant==='upload'?await editorFiles(db).begin(user,'research',{workspaceId:workspace}):null;
   const held=deferred(),resume=deferred(),application=`lock-regression-${crypto.randomUUID()}`;
   const projectPool=new Pool({connectionString:url.toString(),max:1,statement_timeout:10000});
   const otherPool=new Pool({connectionString:url.toString(),max:1,application_name:application,statement_timeout:10000});
   // Pause at the workspace lock. With inconsistent ordering, the entrant can
   // hold the quota lock while waiting here, deadlocking the resumed project.
   const connect=projectPool.connect.bind(projectPool);
   projectPool.connect=(async()=>{
    const client=await connect(),query=client.query.bind(client);
    client.query=(async(sql:string,values?:unknown[])=>{
     const result=await query(sql,values);
     if(sql==='SELECT organization_id FROM sv_workspaces WHERE id=$1 FOR UPDATE'){held.resolve();await resume.promise;}
     return result;
    }) as PoolClient['query'];
    return client;
   }) as Pool['connect'];
   const args=operation==='academicProjects.create'?{workspaceId:workspace,title:'Concurrent project'}:operation==='documents.create'?{projectId,title:'Companion'}:{projectId};
   const first=projectOperation(projectPool,user,operation,args);
   const settledFirst=first.then(()=>null,error=>error);
   let second:Promise<unknown>|undefined;
   try{
    await Promise.race([held.promise,first.then(()=>{throw new Error('Project did not acquire its workspace lock');})]);
    second=entrant==='document'?documentService(otherPool).create(user,{workspaceId:workspace,title:'Concurrent document'}):editorFiles(otherPool).upload(user,new URL(uploadUrl!,'http://localhost').searchParams.get('token')!,new Request('http://localhost',{method:'POST',headers:{'content-type':'text/plain'},body:'Real report bytes'}));
    const settledSecond=second.then(()=>null,error=>error);
    await expect.poll(async()=>Number((await db.query("SELECT count(*) FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[application])).rows[0].count),{timeout:5000}).toBe(1);
    resume.resolve();
    expect(await Promise.all([settledFirst,settledSecond])).toEqual([null,null]);
   }finally{
    resume.resolve();await Promise.allSettled([first,...(second?[second]:[])]);await projectPool.end();await otherPool.end();
   }
  });
 }
}

test('document pages read only bounded metadata and preserve ordering, continuation and access isolation',async()=>{
 const {user,workspace}=await fixture(),other=await fixture();
 const content={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Private body '.repeat(10000)}]}]};
 const ids=Array.from({length:7},(_,i)=>`page-${i}`);
 for(const id of ids)await db.query("INSERT INTO sv_documents(id,workspace_id,title,created_by,content,updated_at) VALUES($1,$2,$1,$3,$4,'2026-01-01T00:00:00Z')",[id,workspace,user,content]);
 await db.query('INSERT INTO sv_documents(id,workspace_id,title,created_by,content) VALUES($1,$2,$1,$3,$4)',['private-document',other.workspace,other.user,content]);
 const reads:{count:number;fields:string[]}[]=[];
 const query=db.query.bind(db);
 const observed={query:async(sql:string,values?:unknown[])=>{
  const result=await query(sql,values);
  if(sql.includes('FROM sv_documents d'))reads.push({count:result.rows.length,fields:result.fields.map(field=>field.name)});
  return result;
 }} as Pool;
 const run=editorOperations(observed);
 type Page={page:{_id:string;title:string;workspaceId:string;updatedAt:number}[];isDone:boolean;continueCursor:string};
 let cursor:string|null=null;const seen:string[]=[];
 for(let i=0;i<3;i++){
  const page=await run(user,'documents.listForWorkspace',{workspaceId:workspace,paginationOpts:{cursor,numItems:3}}) as Page;
  seen.push(...page.page.map(row=>row._id));expect(page.isDone).toBe(i===2);
  for(const row of page.page){expect(row.workspaceId).toBe(workspace);expect(row.title).toBe(row._id);expect(row.updatedAt).toBe(Date.parse('2026-01-01T00:00:00Z'));expect(row).not.toHaveProperty('content');expect(row).not.toHaveProperty('contentJson');}
  cursor=page.continueCursor;
 }
 expect(seen).toEqual(ids);expect(reads.map(read=>read.count)).toEqual([4,4,1]);
 expect(reads.every(read=>!read.fields.includes('content'))).toBe(true);
 const empty=await run(user,'documents.listForWorkspace',{workspaceId:workspace,paginationOpts:{cursor,numItems:3}}) as Page;
 expect(empty.page).toEqual([]);expect(empty.isDone).toBe(true);
 await expect(run(other.user,'documents.listForWorkspace',{workspaceId:workspace,paginationOpts:{cursor:null,numItems:3}})).rejects.toMatchObject({status:404});
 const all=await run(user,'documents.list',{}) as Page['page'];expect(all.map(row=>row._id)).toEqual(ids);expect(all[0]).not.toHaveProperty('contentJson');
 const saved=await run(user,'documents.get',{id:ids[0]}) as {contentJson:string};expect(JSON.parse(saved.contentJson)).toEqual(content);
});
