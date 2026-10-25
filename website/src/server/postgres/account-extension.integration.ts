import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {extensionService} from './extension';
import {accountService} from './account';
import {documentService} from './documents';
import {discussionService} from './discussions';
import {notificationService} from './notifications';
const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_account_test_${crypto.randomUUID().replaceAll('-','')}`;url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
const users=['owner','viewer','outsider'];
beforeAll(async()=>{
  await admin.query(`CREATE DATABASE "${name}"`);await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);
  for(const id of users)await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[id,`${id}@test.example`]);
});
afterAll(async()=>{vi.unstubAllEnvs();await db.end();await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();});
test('one-time extension codes bind an allowlisted extension and tokens expire and revoke',async()=>{
  vi.stubEnv('NEXT_PUBLIC_EXTENSION_IDS','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');const service=extensionService(db);
  await expect(service.mint('owner',{extensionId:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'})).rejects.toMatchObject({status:403});
  const code=await service.mint('owner',{extensionId:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'});
  await expect(service.exchange({code:code.code,extensionId:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'})).rejects.toMatchObject({status:401});
  const outcomes=await Promise.allSettled([service.exchange({code:code.code,extensionId:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}),service.exchange({code:code.code,extensionId:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'})]);
  expect(outcomes.filter(outcome=>outcome.status==='fulfilled')).toHaveLength(1);
  const token=outcomes.find(outcome=>outcome.status==='fulfilled')!.value.token;
  expect((await service.authenticate(token))?.id).toBe('owner');
  expect((await db.query('SELECT token_hash FROM sv_extension_tokens WHERE user_id=$1',['owner'])).rows[0].token_hash).not.toBe(token);
  await service.revoke(token);expect(await service.authenticate(token)).toBeNull();
  const next=await service.mint('owner',{});const issued=await service.exchange({code:next.code,extensionId:null});
  await db.query("UPDATE sv_extension_tokens SET expires_at=now()-interval '1 second' WHERE user_id='owner'");expect(await service.authenticate(issued.token)).toBeNull();
  const pending=await service.mint('owner',{});await service.revokeAll('owner');await expect(service.exchange({code:pending.code,extensionId:null})).rejects.toMatchObject({status:401});
});
test('mint limit survives exchanging and revoking tokens',async()=>{
  const service=extensionService(db);
  for(let i=0;i<10;i++){const code=await service.mint('viewer',{});const token=await service.exchange({code:code.code,extensionId:null});await service.revoke(token.token);}
  await expect(service.mint('viewer',{})).rejects.toMatchObject({status:429});
});
test('account profile and writing preferences preserve explicit clearing and isolate identities',async()=>{
  const service=accountService(db);
  await service.update('owner',{name:'Updated owner',phone:'+12345678901'});
  await expect(service.update('viewer',{phone:'+12345678901'})).rejects.toMatchObject({status:409});
  await service.saveWriting('owner',{role:'Student',customInstructions:'Use concise prose',academicLevel:'masters'});
  await service.saveWriting('owner',{role:null});
  expect(await service.writing('owner')).toEqual({customInstructions:'Use concise prose',academicLevel:'masters'});
  expect(await service.writing('viewer')).toBeNull();
  expect(await service.preamble('owner')).toContain('Use concise prose');
  await expect(service.saveWriting('owner',{customInstructions:'x'.repeat(2001)})).rejects.toThrow();
  expect((await service.profile('owner')).name).toBe('Updated owner');
});
test('notification filters include document mentions and never expose revoked documents',async()=>{
  const documents=documentService(db),discussions=discussionService(db),inbox=notificationService(db);
  const doc=await documents.create('owner',{title:'Inbox access'});
  await documents.share('owner',doc.id,{email:'viewer@test.example',role:'viewer'});
  await discussions.write('owner',doc.id,{kind:'create',requestId:crypto.randomUUID(),body:'Hello @[Viewer](viewer)',quote:''});
  await db.query('INSERT INTO sv_document_mentions(document_id,user_id,actor_id) VALUES($1,$2,$3)',[doc.id,'viewer','owner']);
  const page=await inbox.list('viewer',{kind:'mention',readState:'unread'});expect(page.items).toHaveLength(2);expect(page.unreadCount).toBe(2);
  expect((await inbox.list('outsider')).items).toEqual([]);
  await inbox.read('outsider',{ids:page.items.map(item=>item._id)});expect((await inbox.list('viewer')).unreadCount).toBe(2);
  await inbox.read('viewer',{ids:[page.items[0]._id]});expect((await inbox.list('viewer',{readState:'read'})).items).toHaveLength(1);
  await documents.updateMember('owner',doc.id,{userId:'viewer',expectedRole:'viewer',role:null});expect((await inbox.list('viewer')).items).toEqual([]);
});
test('privacy deletion blocks paid accounts and removes identity, credentials and tokens',async()=>{
  const service=accountService(db);await service.profile('outsider');
  await db.query("UPDATE sv_billing_accounts SET subscription_id='paid-test',status='active' WHERE user_id='outsider'");
  await expect(service.remove('outsider',{emailConfirmation:'outsider@test.example'})).rejects.toMatchObject({status:409});
  await db.query("UPDATE sv_billing_accounts SET status='canceled' WHERE user_id='outsider'");
  await expect(service.remove('outsider',{emailConfirmation:'owner@test.example'})).rejects.toMatchObject({status:400});
  const code=await extensionService(db).mint('outsider',{});const token=await extensionService(db).exchange({code:code.code,extensionId:null});
  await service.remove('outsider',{emailConfirmation:'outsider@test.example'});
  expect(await extensionService(db).authenticate(token.token)).toBeNull();
  await expect(service.profile('outsider')).rejects.toMatchObject({status:401});
  expect((await db.query('SELECT name,email FROM sv_auth_user WHERE id=$1',['outsider'])).rows[0]).toMatchObject({name:'Deleted user'});
});
test('account deletion requires transferring organization administration and owned assignments',async()=>{
 await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$2,$3,true,now(),now())',["guarduser","Guard","guarduser@test.example"]);
 const organizationId=crypto.randomUUID(),assignmentId=crypto.randomUUID();await db.query('INSERT INTO sv_organizations(id,name,created_by) VALUES($1,$2,$3)',[organizationId,'School','guarduser']);await db.query("INSERT INTO sv_org_memberships(organization_id,user_id,role) VALUES($1,'guarduser','orgAdmin')",[organizationId]);
 await expect(accountService(db).remove('guarduser',{emailConfirmation:'guarduser@test.example'})).rejects.toThrow('Transfer organization administration');
 await db.query("INSERT INTO sv_org_memberships(organization_id,user_id,role) VALUES($1,'viewer','orgAdmin')",[organizationId]);await db.query('INSERT INTO sv_assignments(id,organization_id,owner_user_id,title) VALUES($1,$2,$3,$4)',[assignmentId,organizationId,'guarduser','Research assignment']);
 await expect(accountService(db).remove('guarduser',{emailConfirmation:'guarduser@test.example'})).rejects.toThrow('Transfer or remove your assignments');expect((await db.query('SELECT "emailVerified" FROM sv_auth_user WHERE id=$1',['guarduser'])).rows[0].emailVerified).toBe(true);
});
