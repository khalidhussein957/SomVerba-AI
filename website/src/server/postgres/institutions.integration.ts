import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {institutionOperation} from './institutions';
import {workspaceAccess} from './workspaces';
import {institutionAnalytics,teamAnalytics} from './workspace-analytics';
import {documentService} from './documents';

const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),database=`sv_institutions_${crypto.randomUUID().replaceAll('-','')}`;
url.pathname=`/${database}`;
const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
const run=(user:string,operation:string,args:Record<string,unknown>)=>institutionOperation(db,user,operation,args);
beforeAll(async()=>{
  await admin.query(`CREATE DATABASE "${database}"`);
  await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);
  for(const user of ['admin','faculty','other-faculty','supervisor','student','outsider'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@school.example`]);
});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,database);await admin.end();});

async function organization(){return await run('admin','organizations.createOrganization',{name:'School'}) as string;}
async function member(org:string,user:string,role:string){
  const invite=await run('admin','organizations.inviteMember',{organizationId:org,email:`${user}@school.example`,role}) as {invitationId:string};
  await run(user,'organizations.acceptInvitation',{invitationId:invite.invitationId});
}
test('invitations require recipient consent and protect the final organization administrator',async()=>{
  const org=await organization();
  const invite=await run('admin','organizations.inviteMember',{organizationId:org,email:'student@school.example',role:'student'}) as {invitationId:string};
  expect((await db.query('SELECT * FROM sv_org_memberships WHERE organization_id=$1 AND user_id=$2',[org,'student'])).rowCount).toBe(0);
  await expect(run('outsider','organizations.acceptInvitation',{invitationId:invite.invitationId})).rejects.toMatchObject({status:404});
  await db.query("UPDATE sv_org_invitations SET expires_at=now()-interval '1 second' WHERE id=$1",[invite.invitationId]);
  await expect(run('student','organizations.acceptInvitation',{invitationId:invite.invitationId})).rejects.toMatchObject({status:404});
  await expect(run('admin','organizations.removeMember',{organizationId:org,userId:'admin'})).rejects.toMatchObject({status:409});
  await expect(run('admin','organizations.inviteMember',{organizationId:org,email:'admin@school.example',role:'student'})).rejects.toMatchObject({status:409});
  await member(org,'student','student');
  const roster=await run('student','organizations.listMembers',{organizationId:org}) as {email:string|null}[];
  expect(roster.every(row=>row.email===null)).toBe(true);
  await expect(institutionAnalytics(db,'student',org)).rejects.toMatchObject({status:403});
});

test('assignment permissions follow faculty ownership and revocation preserves direct student access',async()=>{
  const org=await organization();
  for(const [user,role] of [['faculty','faculty'],['other-faculty','faculty'],['supervisor','supervisor'],['student','student']])await member(org,user,role);
  const assignment=await run('faculty','assignments.createAssignment',{organizationId:org,title:'Research defence'}) as string;
  const enrollment=await run('faculty','assignments.addStudent',{assignmentId:assignment,email:'student@school.example'}) as {workspaceId:string;documentId:string;studentAssignmentId:string};
  expect((await workspaceAccess(db,'faculty',enrollment.workspaceId)).role).toBe('editor');
  expect((await workspaceAccess(db,'supervisor',enrollment.workspaceId)).role).toBe('viewer');
  expect((await workspaceAccess(db,'admin',enrollment.workspaceId)).role).toBe('admin');
  await expect(workspaceAccess(db,'other-faculty',enrollment.workspaceId)).rejects.toMatchObject({status:404});
  await expect(teamAnalytics(db,'student',enrollment.workspaceId)).rejects.toMatchObject({status:403});
  await expect(run('other-faculty','assignments.listStudentsForAssignment',{assignmentId:assignment})).rejects.toMatchObject({status:403});
  await expect(run('student','assignments.updateStatus',{studentAssignmentId:enrollment.studentAssignmentId,status:'graded'})).rejects.toMatchObject({status:403});
  await run('student','assignments.updateStatus',{studentAssignmentId:enrollment.studentAssignmentId,status:'submitted'});
  await run('faculty','assignments.updateStatus',{studentAssignmentId:enrollment.studentAssignmentId,status:'graded'});
  await expect(run('student','assignments.updateStatus',{studentAssignmentId:enrollment.studentAssignmentId,status:'in-progress'})).rejects.toMatchObject({status:403});
  await db.query('INSERT INTO sv_document_mentions(document_id,user_id,actor_id) VALUES($1,$2,$3)',[enrollment.documentId,'student','faculty']);
  const analytics=await institutionAnalytics(db,'admin',org);
  expect(analytics.totals.docsAuthored).toBe(1);
  expect(analytics.totals.mentionsReceived).toBe(1);
  expect(analytics.assignments[0]).toMatchObject({studentCount:1,gradedCount:1});
  await run('admin','organizations.removeMember',{organizationId:org,userId:'faculty'});
  await expect(workspaceAccess(db,'faculty',enrollment.workspaceId)).rejects.toMatchObject({status:404});
  expect((await workspaceAccess(db,'student',enrollment.workspaceId)).role).toBe('editor');
  await run('admin','assignments.removeStudent',{studentAssignmentId:enrollment.studentAssignmentId});
  expect((await workspaceAccess(db,'student',enrollment.workspaceId)).role).toBe('editor');
  expect((await db.query('SELECT id FROM sv_documents WHERE id=$1',[enrollment.documentId])).rowCount).toBe(1);
});

test('enrollment copies an authorized template and refuses copying after access revocation',async()=>{
  const org=await organization();await member(org,'faculty','faculty');await member(org,'student','student');await member(org,'outsider','student');
  const documents=documentService(db),doc=await documents.create('admin',{title:'Private template'});
  await documents.share('admin',doc.id,{email:'faculty@school.example',role:'viewer'});
  const content={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Template guidance'}]}]};
  await db.query('UPDATE sv_documents SET content=$2 WHERE id=$1',[doc.id,content]);
  const assignment=await run('faculty','assignments.createAssignment',{organizationId:org,title:'Template assignment',templateDocumentId:doc.id}) as string;
  const enrolled=await run('faculty','assignments.addStudent',{assignmentId:assignment,email:'student@school.example'}) as {documentId:string};
  expect((await db.query('SELECT content FROM sv_documents WHERE id=$1',[enrolled.documentId])).rows[0].content).toEqual(content);
  await documents.updateMember('admin',doc.id,{userId:'faculty',expectedRole:'viewer',role:null});
  await expect(run('faculty','assignments.addStudent',{assignmentId:assignment,email:'outsider@school.example'})).rejects.toMatchObject({status:409});
  expect((await db.query('SELECT id FROM sv_student_assignments WHERE assignment_id=$1',[assignment])).rowCount).toBe(1);
  await expect(run('faculty','assignments.addStudent',{assignmentId:assignment,email:'new-student@school.example'})).rejects.toMatchObject({status:404});
  expect((await db.query('SELECT id FROM sv_org_invitations WHERE assignment_id=$1',[assignment])).rowCount).toBe(0);
});
test('separate assignment invitations survive reinvites and return workspace navigation after acceptance',async()=>{
 const org=await organization();await member(org,'faculty','faculty');
 const first=await run('faculty','assignments.createAssignment',{organizationId:org,title:'First independent assignment'}) as string,second=await run('faculty','assignments.createAssignment',{organizationId:org,title:'Second independent assignment'}) as string;
 const inviteA=await run('faculty','assignments.addStudent',{assignmentId:first,email:'outsider@school.example'}) as {invitationId:string},inviteB=await run('faculty','assignments.addStudent',{assignmentId:second,email:'outsider@school.example'}) as {invitationId:string};expect(inviteA.invitationId).not.toBe(inviteB.invitationId);
 expect((await run('outsider','organizations.listMyInvitations',{}) as {_id:string}[]).map(i=>i._id)).toEqual(expect.arrayContaining([inviteA.invitationId,inviteB.invitationId]));
 const accepted=await run('outsider','organizations.acceptInvitation',{invitationId:inviteA.invitationId}) as {organizationId:string;workspaceId:string};expect(accepted.organizationId).toBe(org);expect((await workspaceAccess(db,'outsider',accepted.workspaceId)).role).toBe('editor');
 expect((await run('outsider','organizations.listMyInvitations',{}) as {_id:string}[]).map(i=>i._id)).toContain(inviteB.invitationId);const secondAccepted=await run('outsider','organizations.acceptInvitation',{invitationId:inviteB.invitationId}) as {organizationId:string;workspaceId:string};expect(secondAccepted.organizationId).toBe(org);expect(secondAccepted.workspaceId).not.toBe(accepted.workspaceId);
});
