import {afterAll,beforeAll,expect,test} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {Transform} from '@tiptap/pm/transform';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {dropTestDatabase} from './test-database';
import {seedPlans} from './entitlements';
import {workspaceService} from './workspaces';
import {projectOperation} from './project-operations';
import {projectService} from './projects';
import {documentService} from './documents';
import {documentHistory} from './document-history';
import {editorOperations} from './editor-operations';
import {aiService} from './ai';
import {postgresEditorSchema as schema} from '../../lib/postgres/editor-schema';

const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_review_${crypto.randomUUID().replaceAll('-','')}`;
url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
beforeAll(async()=>{
  await admin.query(`CREATE DATABASE "${name}"`);
  const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'review-test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
  await(await getMigrations(auth.options)).runMigrations();await migrateSchema(db);await seedPlans(db);
  await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{maxDocuments}','100'::jsonb) WHERE key='free'");
  for(const id of ['owner','other-admin','viewer','outsider','unverified'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,$3,now(),now())',[id,`${id}@test.example`,id!=='unverified']);
});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,name);await admin.end();});
const projects=projectService(db),documents=documentService(db);
const createProject=(workspaceId:string)=>projectOperation(db,'owner','academicProjects.create',{workspaceId,title:'Review project'}) as Promise<string>;

test('project sharing cannot bypass team seats, demote administrators or expose a personal workspace',async()=>{
  const team=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Full team'});
  await db.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,'other-admin','admin'),($1,'viewer','viewer')",[team.id]);
  const id=await createProject(team.id);
  for(const email of ['outsider@test.example','other-admin@test.example'])await expect(projects.share('owner',id,{email,role:'viewer'})).rejects.toMatchObject({status:403});
  expect((await db.query('SELECT user_id,role FROM sv_memberships WHERE workspace_id=$1 ORDER BY user_id',[team.id])).rows).toEqual([{user_id:'other-admin',role:'admin'},{user_id:'owner',role:'admin'},{user_id:'viewer',role:'viewer'}]);
  const personal=await workspaceService(db).personal('owner'),personalProject=await createProject(personal.id);
  await expect(projects.share('owner',personalProject,{email:'outsider@test.example',role:'viewer'})).rejects.toMatchObject({status:403});
  const resource=await projects.create('owner',{title:'Shareable project',rules:'University rules',chapters:5});
  await expect(projects.share('owner',resource.id,{email:'unverified@test.example',role:'viewer'})).rejects.toMatchObject({status:400});
  await projects.share('owner',resource.id,{email:'viewer@test.example',role:'viewer'});
  expect((await projects.get('viewer',resource.id)).role).toBe('viewer');
  await db.query("UPDATE sv_memberships SET role='admin' WHERE workspace_id=(SELECT workspace_id FROM sv_projects WHERE id=$1) AND user_id='viewer'",[resource.id]);
  await expect(projects.share('owner',resource.id,{email:'viewer@test.example',role:'editor'})).rejects.toMatchObject({status:403});
});

test('both document lists include project notes with the correct workspace, archive state and access',async()=>{
  const team=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Document lists'});
  const id=await createProject(team.id);
  const note=await projectOperation(db,'owner','documents.create',{projectId:id,title:'Project note'}) as string;
  const standalone=await documents.create('owner',{workspaceId:team.id,title:'Standalone'});
  await projectOperation(db,'owner','academicProjects.archive',{projectId:id,archived:true});
  const run=editorOperations(db);
  const page=await run('owner','documents.listForWorkspace',{workspaceId:team.id,paginationOpts:{cursor:null,numItems:40}}) as {page:unknown[]};
  expect(page.page).toEqual(expect.arrayContaining([expect.objectContaining({_id:note,workspaceId:team.id,archived:true}),expect.objectContaining({_id:standalone.id,archived:false})]));
  expect(await run('owner','documents.list',{})).toEqual(expect.arrayContaining([expect.objectContaining({_id:note,workspaceId:team.id})]));
  expect((await documents.list('owner')).items).toEqual(expect.arrayContaining([expect.objectContaining({id:note,archived:true})]));
  expect((await documents.list('outsider')).items).not.toEqual(expect.arrayContaining([expect.objectContaining({id:note})]));
  await expect(run('outsider','documents.listForWorkspace',{workspaceId:team.id,paginationOpts:{cursor:null,numItems:40}})).rejects.toMatchObject({status:404});
});

test('project document edits create restorable automatic history and throttle retries',async()=>{
  const p=await projects.create('owner',{title:'History',rules:'University rules',chapters:5});
  const history=documentHistory(db);
  async function edit(text:string){
    const snapshot=await projects.snapshot('owner',p.id);
    const tr=new Transform(schema.nodeFromJSON(snapshot.content)).insert(1,schema.text(text));
    const input={requestId:crypto.randomUUID(),clientId:crypto.randomUUID(),version:snapshot.version,steps:tr.steps.map(step=>step.toJSON())};
    await projects.submit('owner',p.id,input);return input;
  }
  await edit('Original');expect((await history.list('owner',p.id)).items).toHaveLength(0);
  const second=await edit('Changed ');await projects.submit('owner',p.id,second);
  const versions=(await history.list('owner',p.id)).items;expect(versions).toHaveLength(1);expect(versions[0].source).toBe('auto');
  expect(schema.nodeFromJSON((await history.get('owner',p.id,versions[0].id)).content).textContent).toBe('Original');
  await edit('Again ');expect((await history.list('owner',p.id)).items).toHaveLength(1);
  const current=await projects.snapshot('owner',p.id);
  await history.restore('owner',p.id,versions[0].id,{requestId:crypto.randomUUID(),expectedVersion:current.version,expectedRevision:0});
  expect(schema.nodeFromJSON((await projects.snapshot('owner',p.id)).content).textContent).toBe('Original');
});

test('acceptance and ratings merge independently and only the requester can record feedback',async()=>{
  const ai=aiService(db,async()=>({text:'Corrected text',model:'gpt-4o-mini',provider:'openai' as const,inputTokens:1,outputTokens:1,attempts:[]}));
  const requestId=crypto.randomUUID();await ai.generate('owner',{requestId,feature:'fix',text:'Draft'});
  await ai.feedback('owner',{requestId,outcome:'accepted'});
  expect((await db.query('SELECT rating,outcome FROM sv_ai_feedback WHERE request_id=$1',[requestId])).rows[0]).toEqual({rating:null,outcome:'accepted'});
  await ai.feedback('owner',{requestId,rating:'up'});await ai.feedback('owner',{requestId,outcome:'rejected'});
  expect((await db.query('SELECT rating,outcome FROM sv_ai_feedback WHERE request_id=$1',[requestId])).rows[0]).toEqual({rating:'up',outcome:'rejected'});
  await expect(ai.feedback('outsider',{requestId,rating:'down'})).rejects.toMatchObject({status:404});
  await expect(ai.feedback('owner',{requestId})).rejects.toThrow();
  await expect(ai.feedback('owner',{requestId,outcome:'invalid'})).rejects.toThrow();
  expect((await db.query('SELECT rating FROM sv_ai_feedback WHERE request_id=$1',[requestId])).rows[0].rating).toBe('up');
});
