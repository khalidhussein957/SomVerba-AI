import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {aiService} from './ai';
import {workspaceService} from './workspaces';
import {documentService} from './documents';
const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_context_test_${crypto.randomUUID().replaceAll('-','')}`;url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
const result={text:'A useful answer',model:'gpt-4o-mini',provider:'openai' as const,inputTokens:20,outputTokens:10,attempts:[]};
beforeAll(async()=>{await admin.query(`CREATE DATABASE "${name}"`);await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);for(const id of ['owner','outsider','failed','credit'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[id,`${id}@test.example`]);});
afterAll(async()=>{vi.unstubAllEnvs();await db.end();await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();});

test('editor AI includes the linked project for main and companion documents without crossing permissions',async()=>{
 const workspace=await workspaceService(db).personal('owner');
 const projectId=crypto.randomUUID(),companionId=crypto.randomUUID();
 await db.query("INSERT INTO sv_projects(id,workspace_id,title,rules,chapters,guided,config,confirmed_plan) VALUES($1,$2,'Distinct project','University requires APA 7',5,true,$3,$4)",[projectId,workspace.id,{methodology:'Longitudinal interviews',researchObjectives:['Measure access']},{studyType:'literature',methodology:'Confirmed synthesis',pairs:[{objective:'Review inclusion',question:'Who is excluded?'}]}]);
 for(const id of [projectId,companionId])await db.query('INSERT INTO sv_documents(id,project_id,title) VALUES($1,$2,$3)',[id,projectId,'Project writing']);
 const generate=vi.fn(async(_input:Parameters<NonNullable<Parameters<typeof aiService>[1]>>[0])=>{void _input;return result});
 const ai=aiService(db,generate);
 for(const documentId of [projectId,companionId])await ai.rewrite('owner',{requestId:crypto.randomUUID(),documentId,text:'Rewrite my paragraph',intent:'improve'});
 for(const [input] of generate.mock.calls)for(const expected of ['Academic project requirements','Distinct project','APA 7','Longitudinal interviews','Measure access','Confirmed synthesis','Who is excluded?'])expect(input.system).toContain(expected);
 await expect(ai.rewrite('outsider',{requestId:crypto.randomUUID(),documentId:companionId,text:'Read project requirements',intent:'improve'})).rejects.toMatchObject({status:404});expect(generate).toHaveBeenCalledTimes(2);
 const standalone=await documentService(db).create('owner',{title:'Unlinked document'});await ai.rewrite('owner',{requestId:crypto.randomUUID(),documentId:standalone.id,text:'Standalone text',intent:'improve'});expect(generate.mock.calls[2][0].system).not.toContain('Distinct project');
});
