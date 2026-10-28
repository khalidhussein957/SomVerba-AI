import {dropTestDatabase} from "./test-database";
import { migrateSchema } from "./schema";
import {seedPlans} from './entitlements';
import { defenceService } from "./defence";
import { documentService } from "./documents";
import { discussionService } from "./discussions";
import { workspaceService } from './workspaces';
import { researchService } from './research';
import { readdir } from "node:fs/promises";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createDatabasePool } from "./db";
import { Pool } from "pg";

import { getMigrations } from "better-auth/db/migration";
import { EditorState } from "@tiptap/pm/state";
import { Step } from "@tiptap/pm/transform";
import { collab, getVersion, receiveTransaction, sendableSteps } from "prosemirror-collab";
import { createPostgresAuth } from "./auth";
import { projectService } from "./projects";
import { postgresEditorSchema as schema } from "../../lib/postgres/editor-schema";
import { richEditorFixture } from "../../lib/postgres/rich-editor-fixture";
import { readEditorRecovery } from "../../lib/postgres/editor-recovery";
import { jsonBody, response } from "./http";

// Never run destructive test setup on a remote or user-selected production DB.
const url = new URL(process.env.POSTGRES_TEST_URL ?? "postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test");
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55432" || url.pathname !== "/somverba_test") throw new Error("Integration tests require the disposable localhost:55432/somverba_test database");
const admin = new Pool({ connectionString: url.toString() });
const name = `sv_test_${crypto.randomUUID().replaceAll("-", "")}`;
url.pathname = `/${name}`;
const db = new Pool({ connectionString: url.toString() });
const codes = new Map<string, string>();
const origin = "http://localhost:3200";
const auth = createPostgresAuth(db, { url: origin, secret: "integration-only-secret-at-least-thirty-two-characters", cloudflare: true,
  sendOtp: async value => { codes.set(`${value.email}:${value.type}`, value.otp); } });
const service = projectService(db);
const documents = documentService(db);
const defence = defenceService(db);
const password = "Testing-password-123!";
test('PostgreSQL research preserves provenance, stable identifiers and workspace isolation',async()=>{
  const teams=workspaceService(db),research=researchService(db);
  const team=await teams.create(owner.id,{name:'Research sources',requestId:crypto.randomUUID()});
  const invitation=await teams.invite(owner.id,team.id,{email:viewer.email,role:'viewer'});
  await teams.respond(viewer.id,invitation.id,{accept:true});
  const source={title:'Original title',authors:['Jane Smith'],provider:'crossref',externalId:'A',doi:'https://doi.org/10.1234/TEST',content:'Original abstract',year:2024};
  await expect(research.save(viewer.id,team.id,source)).rejects.toMatchObject({status:403});
  await expect(research.list(outsider.id,team.id)).rejects.toMatchObject({status:404});
  const [first,duplicate]=await Promise.all([research.save(owner.id,team.id,source),research.save(owner.id,team.id,source)]);
  expect(first.id).toBe(duplicate.id);
  const provenance=[{provider:'openalex',externalId:'W1',retrievedAt:123,title:'Alternate',authors:['Jane Smith']}];
  const merged=await research.save(owner.id,team.id,{...source,title:'Alternate title',provider:'openalex',externalId:'W1',doi:'10.1234/test',provenance,openAccess:{url:'https://example.org/open',license:'CC-BY'}});
  expect(merged.id).toBe(first.id);expect(merged.metadata.title).toBe('Original title');expect(merged.metadata.provenance).toEqual(provenance);
  expect((await research.save(owner.id,team.id,{...source,doi:undefined,provider:'openalex',externalId:'W1'})).id).toBe(first.id);
  await expect(research.save(owner.id,team.id,{...source,doi:'10.1234/conflict',provider:'openalex',externalId:'W1'})).rejects.toMatchObject({status:409});
  const sameTitle=await research.save(owner.id,team.id,{title:'Original title',provider:'manual'});
  expect(sameTitle.id).not.toBe(first.id);
  await expect(research.save(owner.id,team.id,{...source,openAccess:{url:'javascript:alert(1)'}})).rejects.toThrow();
  const page=await research.list(viewer.id,team.id);expect(page.items).toHaveLength(2);
  for(const style of ['apa','mla','ieee','chicago'])expect((await research.citations(viewer.id,team.id,style)).items.find(s=>s.id===first.id)?.bibliography).toContain('Original title');
  await teams.member(owner.id,team.id,{userId:viewer.id,expectedRole:'viewer',role:null});
  await expect(research.list(viewer.id,team.id)).rejects.toMatchObject({status:404});
  await research.remove(owner.id,team.id,first.id);
  expect((await db.query('SELECT * FROM sv_source_identifiers WHERE source_id=$1',[first.id])).rows).toEqual([]);
});
test('PostgreSQL teams preserve permissions, invitations and inherited document access',async()=>{
  const teams=workspaceService(db);
  const [personal1,personal2]=await Promise.all([teams.personal(owner.id),teams.personal(owner.id)]);
  expect(personal1.id).toBe(personal2.id);
  await expect(teams.invite(owner.id,personal1.id,{email:editor.email,role:'editor'})).rejects.toMatchObject({status:403});
  const input={name:'Research team',requestId:crypto.randomUUID()};
  const team=await teams.create(owner.id,input);
  expect(await teams.create(owner.id,input)).toEqual(team);
  await expect(teams.create(outsider.id,input)).rejects.toMatchObject({status:409});
  await expect(teams.create(owner.id,{...input,name:'Different'})).rejects.toMatchObject({status:409});
  const doc=await documents.create(owner.id,{title:'Team document',workspaceId:team.id});
  await expect(documents.get(editor.id,doc.id)).rejects.toMatchObject({status:404});
  const invite=await teams.invite(owner.id,team.id,{email:editor.email.toUpperCase(),role:'editor'});
  expect((await teams.invitations(editor.id)).some(i=>i.id===invite.id)).toBe(true);
  await expect(teams.respond(outsider.id,invite.id,{accept:true})).rejects.toMatchObject({status:404});
  await teams.respond(editor.id,invite.id,{accept:true});
  expect((await documents.get(editor.id,doc.id)).role).toBe('editor');
  await expect(teams.rename(editor.id,team.id,{name:'Hijacked',expectedRevision:0})).rejects.toMatchObject({status:403});
  await expect(teams.invite(editor.id,team.id,{email:viewer.email,role:'admin'})).rejects.toMatchObject({status:403});
  await expect(documents.share(owner.id,doc.id,{email:viewer.email,role:'editor'})).rejects.toMatchObject({status:403});
  await teams.member(owner.id,team.id,{userId:editor.id,expectedRole:'editor',role:'viewer'});
  await expect(documents.create(editor.id,{title:'Forbidden',workspaceId:team.id})).rejects.toMatchObject({status:403});
  await expect(documents.rename(editor.id,doc.id,{title:'Forbidden',expectedRevision:0})).rejects.toMatchObject({status:403});
  await expect(teams.member(owner.id,team.id,{userId:owner.id,expectedRole:'admin',role:null})).rejects.toMatchObject({status:409});
  await teams.member(owner.id,team.id,{userId:editor.id,expectedRole:'viewer',role:null});
  await expect(documents.get(editor.id,doc.id)).rejects.toMatchObject({status:404});
  await teams.rename(owner.id,team.id,{name:'Renamed',expectedRevision:0});
  await expect(teams.rename(owner.id,team.id,{name:'Stale',expectedRevision:0})).rejects.toMatchObject({status:409});
  const expired=await teams.invite(owner.id,team.id,{email:viewer.email,role:'viewer'});
  await db.query("UPDATE sv_workspace_invitations SET expires_at=now()-interval '1 second' WHERE id=$1",[expired.id]);
  await expect(teams.respond(viewer.id,expired.id,{accept:true})).rejects.toMatchObject({status:404});
});
test("PostgreSQL discussions preserve retries, enforce roles, and deliver only authorized notifications",async()=>{
  const discussions=discussionService(db);
  const doc=await documents.create(owner.id,{title:"Discussion authorization"});
  await documents.share(owner.id,doc.id,{email:editor.email,role:"editor"});
  await documents.share(owner.id,doc.id,{email:viewer.email,role:"viewer"});
  const input={kind:"create",requestId:crypto.randomUUID(),body:`Review @[Viewer](${viewer.id}) @[Outsider](${outsider.id})`,quote:"Selected text"};
  await expect(discussions.write(viewer.id,doc.id,input)).rejects.toMatchObject({status:403});
  await expect(discussions.write(outsider.id,doc.id,input)).rejects.toMatchObject({status:404});
  const result=await discussions.write(editor.id,doc.id,input);
  expect(await discussions.write(editor.id,doc.id,input)).toEqual(result);
  expect((await discussions.list(viewer.id,doc.id)).items).toHaveLength(1);
  expect((await discussions.messages(owner.id,doc.id,result.id)).items).toHaveLength(1);
  expect((await discussions.inbox(owner.id)).items.filter(n=>n.document_id===doc.id)).toHaveLength(1);
  const mentioned=(await discussions.inbox(viewer.id)).items.filter(n=>n.document_id===doc.id);
  expect(mentioned).toHaveLength(1);expect(mentioned[0].kind).toBe("mention");
  expect((await discussions.inbox(outsider.id)).items.filter(n=>n.document_id===doc.id)).toEqual([]);
  await expect(discussions.write(editor.id,doc.id,{...input,body:"Changed request"})).rejects.toMatchObject({status:409});
  const reply={kind:"reply",threadId:result.id,requestId:crypto.randomUUID(),body:"First reply"};
  await discussions.write(owner.id,doc.id,reply);await discussions.write(owner.id,doc.id,reply);
  expect((await discussions.messages(viewer.id,doc.id,result.id)).items.map(m=>m.body)).toEqual([input.body,"First reply"]);
  await expect(discussions.write(owner.id,doc.id,{kind:"resolve",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:1,resolved:true})).rejects.toMatchObject({status:409});
  await expect(discussions.write(owner.id,doc.id,{kind:"assign",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:2,assigneeId:outsider.id})).rejects.toMatchObject({status:404});
  await discussions.write(owner.id,doc.id,{kind:"assign",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:2,assigneeId:viewer.id});
  await discussions.write(editor.id,doc.id,{kind:"resolve",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:3,resolved:true});
  expect((await discussions.messages(owner.id,doc.id,result.id)).thread.resolved_at).not.toBeNull();
  await discussions.write(editor.id,doc.id,{kind:"resolve",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:4,resolved:false});
  await discussions.markRead(outsider.id,{id:mentioned[0].id});
  expect((await discussions.inbox(viewer.id)).items.find(n=>n.id===mentioned[0].id)?.read_at).toBeNull();
  await discussions.markRead(viewer.id,{id:mentioned[0].id});
  expect((await discussions.inbox(viewer.id)).items.find(n=>n.id===mentioned[0].id)?.read_at).not.toBeNull();
  const another=await documents.create(owner.id,{title:"Other document"});
  await expect(discussions.messages(owner.id,another.id,result.id)).rejects.toMatchObject({status:404});
  await expect(discussions.write(owner.id,another.id,reply)).rejects.toMatchObject({status:404});
  await documents.updateMember(owner.id,doc.id,{userId:viewer.id,expectedRole:"viewer",role:null});
  expect((await discussions.inbox(viewer.id)).items.filter(n=>n.document_id===doc.id)).toEqual([]);
  await expect(discussions.messages(viewer.id,doc.id,result.id)).rejects.toMatchObject({status:404});
  const removal={kind:"delete",threadId:result.id,requestId:crypto.randomUUID(),expectedRevision:5};
  await discussions.write(owner.id,doc.id,removal);await discussions.write(owner.id,doc.id,removal);
  expect((await discussions.list(owner.id,doc.id)).items).toEqual([]);
  expect((await discussions.inbox(editor.id)).items.filter(n=>n.document_id===doc.id)).toEqual([]);
});

test("PostgreSQL discussion pagination retains older threads and every reply",async()=>{
  const doc=await documents.create(owner.id,{title:"Discussion pages"});const discussions=discussionService(db);
  let first="";
  for(let n=0;n<52;n++) {
    const saved=await discussions.write(owner.id,doc.id,{kind:"create",requestId:crypto.randomUUID(),body:`Message ${n}`,quote:""});
    if(!n)first=saved.id;
  }
  const page=await discussions.list(owner.id,doc.id);
  expect(page.items).toHaveLength(50);
  expect((await discussions.list(owner.id,doc.id,page.nextCursor)).items).toHaveLength(2);
  for(let n=0;n<51;n++)await discussions.write(owner.id,doc.id,{kind:"reply",threadId:first,requestId:crypto.randomUUID(),body:`Reply ${n}`});
  const messages=await discussions.messages(owner.id,doc.id,first);
  const rest=await discussions.messages(owner.id,doc.id,first,messages.nextCursor);
  expect(messages.items).toHaveLength(50);expect(rest.items).toHaveLength(2);
  expect(rest.items[1].body).toBe("Reply 50");expect(rest.nextCursor).toBeNull();
});

test("notification pagination and mark-all-read stay scoped to the recipient",async()=>{
  const recipient=await account('notification-pages');
  const other=await account('notification-other');
  const doc=await documents.create(owner.id,{title:'Notification pages'});
  for(const person of [recipient,other])await documents.share(owner.id,doc.id,{email:person.email,role:'viewer'});
  const discussions=discussionService(db);
  for(let n=0;n<53;n++)await discussions.write(owner.id,doc.id,{kind:'create',requestId:crypto.randomUUID(),body:`Notice ${n} @[Recipient](${recipient.id}) @[Other](${other.id})`,quote:''});
  const first=await discussions.inbox(recipient.id);
  const last=await discussions.inbox(recipient.id,first.nextCursor);
  expect(first.items).toHaveLength(50);expect(last.items).toHaveLength(3);expect(last.nextCursor).toBeNull();
  const all=[...first.items,...last.items];
  expect(new Set(all.map(row=>row.id)).size).toBe(53);
  expect(all.map(row=>row.preview.split(' @')[0])).toEqual(Array.from({length:53},(_,n)=>`Notice ${52-n}`));
  await discussions.markRead(recipient.id,{id:null});
  expect((await discussions.inbox(recipient.id)).items.every(row=>row.read_at!==null)).toBe(true);
  expect((await discussions.inbox(recipient.id,first.nextCursor)).items.every(row=>row.read_at!==null)).toBe(true);
  expect((await discussions.inbox(other.id)).items.every(row=>row.read_at===null)).toBe(true);
  expect((await discussions.inbox(other.id,(await discussions.inbox(other.id)).nextCursor)).items.every(row=>row.read_at===null)).toBe(true);
});

test('unsafe table saves and restores are rejected atomically',async()=>{
  const doc=await documents.create(owner.id,{title:'Bounded tables'});
  const initial=await service.snapshot(owner.id,doc.id);
  const bad=schema.node('doc',null,[schema.node('table',null,[schema.node('tableRow',null,[schema.node('tableCell',{colspan:10000000},[schema.node('paragraph')])])])]);
  const steps=EditorState.create({schema,doc:schema.nodeFromJSON(initial.content)}).tr.replaceWith(0,schema.nodeFromJSON(initial.content).content.size,bad.content).steps.map(step=>step.toJSON());
  const requestId=crypto.randomUUID();
  await expect(service.submit(owner.id,doc.id,{version:0,clientId:crypto.randomUUID(),requestId,steps})).rejects.toMatchObject({status:400});
  expect(await service.snapshot(owner.id,doc.id)).toEqual(initial);
  expect((await db.query('SELECT count(*)::int AS n FROM sv_document_steps WHERE document_id=$1',[doc.id])).rows[0].n).toBe(0);
  expect((await db.query('SELECT count(*)::int AS n FROM sv_document_batches WHERE request_id=$1',[requestId])).rows[0].n).toBe(0);
  const {documentHistory}=await import('./document-history');const history=documentHistory(db);
  const version=await history.save(owner.id,doc.id,{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0,label:'Unsafe old data'});
  await db.query('UPDATE sv_document_versions SET content=$2::jsonb WHERE id=$1',[version.id,JSON.stringify(bad.toJSON())]);
  await expect(history.get(owner.id,doc.id,version.id)).rejects.toThrow('Invalid or oversized table');
  await expect(history.restore(owner.id,doc.id,version.id,{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0})).rejects.toMatchObject({status:400});
  expect(await service.snapshot(owner.id,doc.id)).toEqual(initial);
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(1);
});

test("document access changes protect administrators, reject stale roles, and revoke every document endpoint",async()=>{
  const doc=await documents.create(owner.id,{title:"Access management"});
  await documents.share(owner.id,doc.id,{email:editor.email,role:"editor"});
  await documents.share(owner.id,doc.id,{email:viewer.email,role:"viewer"});
  expect((await documents.members(owner.id,doc.id)).items.map(m=>m.userId).sort()).toEqual([owner.id,editor.id,viewer.id].sort());
  await expect(documents.members(editor.id,doc.id)).rejects.toMatchObject({status:403});
  await expect(documents.members(viewer.id,doc.id)).rejects.toMatchObject({status:403});
  await expect(documents.members(outsider.id,doc.id)).rejects.toMatchObject({status:404});
  const change={userId:editor.id,expectedRole:"editor",role:"viewer"};
  await expect(documents.updateMember(viewer.id,doc.id,change)).rejects.toMatchObject({status:403});
  await expect(documents.updateMember(editor.id,doc.id,change)).rejects.toMatchObject({status:403});
  await expect(documents.updateMember(outsider.id,doc.id,change)).rejects.toMatchObject({status:404});
  await documents.updateMember(owner.id,doc.id,change);
  expect((await documents.get(editor.id,doc.id)).role).toBe("viewer");
  await expect(documents.updateMember(owner.id,doc.id,{...change,role:null})).rejects.toMatchObject({status:409});
  await expect(documents.rename(editor.id,doc.id,{title:"Blocked",expectedRevision:0})).rejects.toMatchObject({status:403});
  await documents.updateMember(owner.id,doc.id,{userId:editor.id,expectedRole:"viewer",role:"editor"});
  await service.cursor(editor.id,doc.id,{sessionId:crypto.randomUUID(),anchor:1,head:1,version:0});
  const {documentHistory}=await import('./document-history');
  const history=documentHistory(db);
  const saved=await history.save(owner.id,doc.id,{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0,label:"Private"});
  const empty=schema.node("doc",null,[schema.node("paragraph")]);
  const batch={version:0,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:EditorState.create({schema,doc:empty}).tr.insertText("Not allowed",1).steps.map(s=>s.toJSON())};
  await documents.updateMember(owner.id,doc.id,{userId:editor.id,expectedRole:"editor",role:null});
  await documents.updateMember(owner.id,doc.id,{userId:editor.id,expectedRole:"editor",role:null});
  for(const read of [()=>documents.get(editor.id,doc.id),()=>service.snapshot(editor.id,doc.id),()=>service.changes(editor.id,doc.id,0),()=>service.cursors(editor.id,doc.id),()=>history.list(editor.id,doc.id),()=>history.get(editor.id,doc.id,saved.id)])
    await expect(read()).rejects.toMatchObject({status:404});
  await expect(service.submit(editor.id,doc.id,batch)).rejects.toMatchObject({status:404});
  await expect(history.restore(editor.id,doc.id,saved.id,{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0})).rejects.toMatchObject({status:404});
  expect((await documents.list(editor.id)).items.some(d=>d.id===doc.id)).toBe(false);
  expect(await service.cursors(owner.id,doc.id)).toEqual([]);
  expect((await documents.get(viewer.id,doc.id)).role).toBe("viewer");
  expect((await service.snapshot(owner.id,doc.id)).version).toBe(0);
  await expect(documents.updateMember(owner.id,doc.id,{userId:owner.id,expectedRole:"editor",role:null})).rejects.toMatchObject({status:403});
  await db.query("UPDATE sv_memberships SET role='admin' WHERE workspace_id=$1 AND user_id=$2",[doc.workspace_id,viewer.id]);
  await expect(documents.share(owner.id,doc.id,{email:viewer.email,role:"viewer"})).rejects.toMatchObject({status:403});
  await expect(documents.updateMember(owner.id,doc.id,{userId:viewer.id,expectedRole:"viewer",role:null})).rejects.toMatchObject({status:403});
  expect((await documents.get(viewer.id,doc.id)).role).toBe("admin");
  await expect(documents.updateMember(owner.id,doc.id,{userId:outsider.id,expectedRole:"viewer",role:"editor"})).rejects.toMatchObject({status:409});
});

test("document collaborator pagination returns every member without exposing another workspace",async()=>{
  const doc=await documents.create(owner.id,{title:"Many collaborators"});
  for(let n=0;n<51;n++) {
    const id=crypto.randomUUID();
    await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$2,$3,true,now(),now())',[id,`Member ${n}`,`${id}@example.test`]);
    await db.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'viewer')",[doc.workspace_id,id]);
  }
  const first=await documents.members(owner.id,doc.id);
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).not.toBeNull();
  const last=await documents.members(owner.id,doc.id,first.nextCursor);
  expect(last.items).toHaveLength(2);
  expect(last.nextCursor).toBeNull();
  expect(new Set([...first.items,...last.items].map(m=>m.userId)).size).toBe(52);
  expect([...first.items,...last.items].some(m=>m.userId===outsider.id)).toBe(false);
});

test("standalone documents enforce membership, rename conflicts, and collaborative retries", async () => {
  const doc = await documents.create(owner.id,{title:"Standalone defence notes"});
  expect((await documents.list(owner.id)).items.some(d => d.id === doc.id)).toBe(true);
  expect((await service.list(owner.id)).some(p => p.id === doc.id)).toBe(false);
  await expect(documents.get(outsider.id,doc.id)).rejects.toMatchObject({status:404});
  await documents.share(owner.id,doc.id,{email:editor.email,role:"editor"});
  await documents.share(owner.id,doc.id,{email:viewer.email,role:"viewer"});
  await expect(documents.rename(viewer.id,doc.id,{title:"Forbidden",expectedRevision:0})).rejects.toMatchObject({status:403});
  await expect(documents.share(editor.id,doc.id,{email:outsider.email,role:"editor"})).rejects.toMatchObject({status:403});
  await documents.rename(editor.id,doc.id,{title:"Renamed",expectedRevision:0});
  await expect(documents.rename(owner.id,doc.id,{title:"Stale",expectedRevision:0})).rejects.toMatchObject({status:409});
  expect((await documents.rename(owner.id,doc.id,{title:"Renamed",expectedRevision:0})).revision).toBe(1);
  const initial = await service.snapshot(owner.id,doc.id);
  const state = EditorState.create({schema,doc:schema.nodeFromJSON(initial.content)});
  const batch = {version:0,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:state.tr.insertText("Saved independently",1).steps.map(s => s.toJSON())};
  await expect(service.submit(viewer.id,doc.id,batch)).rejects.toMatchObject({status:403});
  await expect(service.snapshot(outsider.id,doc.id)).rejects.toMatchObject({status:404});
  await service.submit(editor.id,doc.id,batch);
  await service.submit(editor.id,doc.id,batch);
  expect(schema.nodeFromJSON((await service.snapshot(viewer.id,doc.id)).content).textContent).toBe("Saved independently");
  expect((await service.snapshot(owner.id,doc.id)).version).toBe(1);
  const p = await project();
  await db.query("DELETE FROM sv_projects WHERE id=$1",[p.id]);
  expect((await db.query("SELECT id FROM sv_documents WHERE id=$1",[p.id])).rowCount).toBe(0);
  expect((await documents.get(owner.id,doc.id)).title).toBe("Renamed");
});
test("pool handles terminated idle connections and reconnects without exposing credentials", async () => {
  const pool = createDatabasePool(url.toString());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = await pool.query("SELECT pg_backend_pid() AS pid");
    const disconnected = new Promise<void>(resolve => pool.once("error", () => resolve()));
    await admin.query("SELECT pg_terminate_backend($1)", [result.rows[0].pid]);
    await disconnected;
    expect(log).toHaveBeenCalledWith("PostgreSQL idle connection failed; the pool will reconnect.");
    expect((await pool.query("SELECT 42 AS value")).rows[0].value).toBe(42);
  } finally { await pool.end(); log.mockRestore(); }
});
let requestIp = 0;
async function authCall(path: string, body?: unknown, cookie = "", ip = `192.0.2.${++requestIp}`) {
  return auth.handler(new Request(`${origin}/api/postgres/auth/${path}`, { method: body ? "POST" : "GET",
    // Model the private Worker ingress; arbitrary XFF is not an authenticated client IP.
    headers: { origin, "Content-Type": "application/json", cookie, "cf-connecting-ip": ip }, body: body ? JSON.stringify(body) : undefined }));
}
async function account(prefix: string) {
  const email = `${prefix}-${crypto.randomUUID()}@example.test`;
  const signup = await authCall("sign-up/email", { email, password, name: prefix });
  expect(signup.status).toBe(200);
  const value = await signup.json();
  const verify = await authCall("email-otp/verify-email", { email, otp: codes.get(`${email}:email-verification`) });
  expect(verify.status).toBe(200);
  return { id: value.user.id as string, email };
}
let owner: Awaited<ReturnType<typeof account>>, editor: typeof owner, viewer: typeof owner, outsider: typeof owner;
beforeAll(async () => {
  await admin.query(`CREATE DATABASE "${name}"`);
  await (await getMigrations(auth.options)).runMigrations();
  await migrateSchema(db);
  owner = await account("owner"); editor = await account("editor"); viewer = await account("viewer"); outsider = await account("outsider");
  await seedPlans(db);
  await db.query(`INSERT INTO sv_plans(key,config) SELECT 'migration-regression',config || '{"key":"migration-regression","displayName":"Migration regression","maxDocuments":10000}'::jsonb FROM sv_plans WHERE key='free'`);
  for(const user of [owner,editor,viewer,outsider])await db.query("INSERT INTO sv_billing_accounts(id,user_id,plan_key) VALUES($1,$2,'migration-regression')",[`user:${user.id}`,user.id]);
});
afterAll(async () => { await db.end(); await dropTestDatabase(admin,name); await admin.end(); });
const draft = { baseRevision: 0, context: "Original context", studyType: "empirical" as const,
  pairs: [{ objective: "First objective", question: "First question?" }, { objective: "Second objective", question: "Second question?" }],
  methodology: "Real methodology", chapterTitles: ["One", "Two", "Three", "Four", "Five"] };
async function project() {
  const project = await service.create(owner.id, { title: "Research", rules: "University rules", chapters: 5 });
  await service.share(owner.id, project.id, { email: editor.email, role: "editor" });
  await service.share(owner.id, project.id, { email: viewer.email, role: "viewer" });
  return project;
}
test("password auth requires email verification and sessions are revocable", async () => {
  const email = `unverified-${crypto.randomUUID()}@example.test`;
  expect((await authCall("sign-up/email", { email, name: "Student", password })).status).toBe(200);
  expect((await authCall("sign-in/email", { email, password })).status).toBe(403);
  expect((await authCall("email-otp/verify-email", { email, otp: "bad-code" })).ok).toBe(false);
  expect((await authCall("email-otp/verify-email", { email, otp: codes.get(`${email}:email-verification`) })).ok).toBe(true);
  const login = await authCall("sign-in/email", { email, password });
  expect(login.ok).toBe(true);
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  expect((await (await authCall("get-session", undefined, cookie)).json()).user.email).toBe(email);
  expect((await authCall("sign-out", {}, cookie)).ok).toBe(true);
  expect(await (await authCall("get-session", undefined, cookie)).json()).toBeNull();
});

test('signup preserves a validated phone and email verification establishes the dashboard session',async()=>{
  const email=`phone-${crypto.randomUUID()}@example.test`,phone='+254712345678';
  expect((await authCall('sign-up/email',{email,password,name:'Student',phone:'not-a-phone'})).ok).toBe(false);
  const signup=await authCall('sign-up/email',{email,password,name:'Student',phone});
  expect(signup.ok).toBe(true);
  const signupCookie=signup.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  expect(await (await authCall('get-session',undefined,signupCookie)).json()).toBeNull();
  const verify=await authCall('email-otp/verify-email',{email,otp:codes.get(`${email}:email-verification`)});
  expect(verify.ok).toBe(true);
  const cookie=verify.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  expect((await (await authCall('get-session',undefined,cookie)).json()).user).toMatchObject({email,emailVerified:true,phone});
  expect((await authCall('sign-up/email',{email:`duplicate-${crypto.randomUUID()}@example.test`,password,name:'Other',phone})).ok).toBe(false);
});
test("OTP password reset changes credentials and rejects OTP replay", async () => {
  const user = await account("reset");
  const login = await authCall("sign-in/email", { email: user.email, password });
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  expect((await authCall("email-otp/request-password-reset", { email: user.email })).ok).toBe(true);
  const body = { email: user.email, otp: codes.get(`${user.email}:forget-password`), password: "Changed-password-456!" };
  expect((await authCall("email-otp/reset-password", body)).ok).toBe(true);
  expect(await (await authCall("get-session", undefined, cookie)).json()).toBeNull();
  expect((await authCall("email-otp/reset-password", body)).ok).toBe(false);
  expect((await authCall("sign-in/email", { email: user.email, password })).ok).toBe(false);
  expect((await authCall("sign-in/email", { email: user.email, password: body.password })).ok).toBe(true);
});
test("cross-origin writes and malformed payloads are rejected", async () => {
  await expect(jsonBody(new Request(`${origin}/api/postgres/projects`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" }), origin)).rejects.toMatchObject({ status: 403 });
  expect((await response(() => service.create(owner.id, { title: "", rules: "", chapters: 6 }))).status).toBe(400);
  await expect(jsonBody(new Request(`${origin}/api/postgres/projects`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify("x".repeat(2_000_000)) }), origin)).rejects.toMatchObject({ status: 413 });
});

test("a supported long research title does not overflow the workspace label", async () => {
  const title = "A".repeat(500);
  expect((await service.create(owner.id, { title, rules: "Rules", chapters: 5 })).title).toBe(title);
});

test("authentication throttles repeated attempts from one client", async () => {
  const results = [];
  for (let i = 0; i < 12; i++) results.push((await authCall("sign-in/email", { email: "missing@example.test", password }, "", "198.51.100.99")).status);
  expect(results).toContain(429);
});

test("presence expires and revoked collaborators disappear", async () => {
  const p = await project();
  await service.cursor(editor.id, p.id, { sessionId: crypto.randomUUID(), anchor: 1, head: 1, version: 0 });
  expect(await service.cursors(owner.id, p.id)).toHaveLength(1);
  await db.query("UPDATE sv_document_cursors SET updated_at=now()-interval '60 seconds' WHERE document_id=$1", [p.id]);
  expect(await service.cursors(owner.id, p.id)).toHaveLength(0);
  await service.cursor(editor.id, p.id, { sessionId: crypto.randomUUID(), anchor: 1, head: 1, version: 0 });
  await db.query("DELETE FROM sv_memberships WHERE workspace_id=(SELECT workspace_id FROM sv_projects WHERE id=$1) AND user_id=$2", [p.id, editor.id]);
  expect(await service.cursors(owner.id, p.id)).toHaveLength(0);
});
test("workspace roles protect all draft, document and cursor reads/writes", async () => {
  const p = await project();
  expect((await service.get(viewer.id, p.id)).role).toBe("viewer");
  for (const read of [() => service.get(outsider.id, p.id), () => service.snapshot(outsider.id, p.id), () => service.changes(outsider.id, p.id, 0), () => service.cursors(outsider.id, p.id)]) await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(await service.list(outsider.id)).toEqual([]);
  await expect(service.saveDraft(viewer.id, p.id, { expectedVersion: 0, value: draft })).rejects.toMatchObject({ status: 403 });
  await expect(service.share(editor.id, p.id, { email: outsider.email, role: "editor" })).rejects.toMatchObject({ status: 403 });
  await expect(service.cursor(viewer.id, p.id, { sessionId: crypto.randomUUID(), anchor: 0, head: 0, version: 0 })).rejects.toMatchObject({ status: 403 });
});
test("draft fields and suggestions round trip; five/seven chapter structures remain bounded", async () => {
  const p = await project();
  const suggested = { ...draft, suggestion: { revision: 0, studyType: "empirical", inputKey: "original-input",
    proposal: { objectives: ["Objective"], questions: ["Question?"], methodology: "Interviews", assumptions: [], nextSteps: ["Collect real data"] } } };
  await service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: suggested });
  expect((await service.get(editor.id, p.id)).draft).toEqual({ version: 1, value: suggested });
  expect((await response(() => service.saveDraft(owner.id, p.id, { expectedVersion: 1, value: { ...draft, unexpected: "rejected" } }))).status).toBe(400);
  await expect(service.saveDraft(owner.id, p.id, { expectedVersion: 1, value: { ...draft, chapterTitles: ["One"] } })).rejects.toMatchObject({ status: 400 });
  const seven = await service.create(owner.id, { title: "Seven", rules: "Rules", chapters: 7 });
  const value = { ...draft, chapterTitles: ["1", "2", "3", "4", "5", "6", "7"] };
  await service.saveDraft(owner.id, seven.id, { expectedVersion: 0, value });
  expect((await service.get(owner.id, seven.id)).draft?.value).toEqual(value);
});
test("concurrent draft saves cannot overwrite each other; lost acknowledgements are replayable", async () => {
  const p = await project();
  const outcomes = await Promise.allSettled([
    service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: draft }),
    service.saveDraft(editor.id, p.id, { expectedVersion: 0, value: { ...draft, context: "Other tab" } }),
  ]);
  expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
  const saved = (await service.get(owner.id, p.id)).draft!;
  expect(saved.version).toBe(1);
  expect(await service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: saved.value })).toEqual({ version: 1 });
  await expect(service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: { ...draft, context: "Stale" } })).rejects.toMatchObject({ status: 409 });
});
test("archived projects reject pending saves and step writes", async () => {
  const p = await project();
  await db.query("UPDATE sv_projects SET archived=true WHERE id=$1", [p.id]);
  await expect(service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: draft })).rejects.toMatchObject({ status: 409 });
  await expect(service.submit(owner.id, p.id, { version: 0, clientId: crypto.randomUUID(), requestId: crypto.randomUUID(), steps: [{ stepType: "unknown" }] })).rejects.toMatchObject({ status: 409 });
});
function pending(state: EditorState) {
  const steps = sendableSteps(state)!;
  return { version: steps.version, clientId: String(steps.clientID), requestId: crypto.randomUUID(), steps: steps.steps.map(s => s.toJSON()) };
}
test("concurrent editor steps rebase without dropping either user's text", async () => {
  const p = await project();
  const snapshot = await service.snapshot(owner.id, p.id);
  let a = EditorState.create({ schema, doc: schema.nodeFromJSON(snapshot.content), plugins: [collab({ clientID: crypto.randomUUID() })] });
  let b = EditorState.create({ schema, doc: schema.nodeFromJSON(snapshot.content), plugins: [collab({ clientID: crypto.randomUUID() })] });
  a = a.apply(a.tr.insertText("Alice", 1)); b = b.apply(b.tr.insertText("Bob", 1));
  const batch = pending(a);
  expect(await service.submit(owner.id, p.id, batch)).toEqual({ version: 1 });
  expect(await service.submit(owner.id, p.id, batch)).toEqual({ version: 1 });
  await expect(service.submit(editor.id, p.id, pending(b))).rejects.toMatchObject({ status: 409 });
  const first = await service.changes(editor.id, p.id, 0);
  b = b.apply(receiveTransaction(b, first.steps.map(s => Step.fromJSON(schema, s)), first.clientIds));
  await service.submit(editor.id, p.id, pending(b));
  const result = await service.snapshot(owner.id, p.id);
  expect(schema.nodeFromJSON(result.content).textContent).toContain("Alice");
  expect(schema.nodeFromJSON(result.content).textContent).toContain("Bob");
  const all = await service.changes(owner.id, p.id, 0);
  a = a.apply(receiveTransaction(a, all.steps.map(s => Step.fromJSON(schema, s)), all.clientIds));
  expect(sendableSteps(a)).toBeNull();
  expect(getVersion(a)).toBe(2);
  expect(a.doc.toJSON()).toEqual(result.content);
});
test("invalid steps roll back and viewer/revoked users cannot write", async () => {
  const p = await project();
  const invalid = { version: 0, clientId: crypto.randomUUID(), requestId: crypto.randomUUID(), steps: [{ stepType: "unknown" }] };
  await expect(service.submit(owner.id, p.id, invalid)).rejects.toMatchObject({ status: 400 });
  expect((await service.snapshot(owner.id, p.id)).version).toBe(0);
  await expect(service.submit(viewer.id, p.id, invalid)).rejects.toMatchObject({ status: 403 });
  await db.query("DELETE FROM sv_memberships WHERE user_id=$1", [editor.id]);
  await expect(service.submit(editor.id, p.id, invalid)).rejects.toMatchObject({ status: 404 });
});
test("editor recovery restores pending steps without interpreting invalid content", () => {
  const value = { clientId: crypto.randomUUID(), version: 0, content: schema.topNodeType.createAndFill()!.toJSON(), steps: [] };
  expect(readEditorRecovery(JSON.stringify(value))).toEqual(value);
  expect(readEditorRecovery(JSON.stringify({ ...value, steps: [{ stepType: "unknown" }] }))).toBeNull();
});

test("schema migrations are repeatable and detect an altered migration ledger", async () => {
  await migrateSchema(db);
  const before = (await db.query("SELECT * FROM sv_schema_migrations ORDER BY name")).rows;
  expect(before.map(row => row.name)).toEqual((await readdir(new URL('../../../postgres/',import.meta.url))).filter(name=>/^\d{3}-[\w-]+\.sql$/.test(name)).sort());
  await migrateSchema(db);
  expect((await db.query("SELECT * FROM sv_schema_migrations ORDER BY name")).rows).toEqual(before);
  await db.query("UPDATE sv_schema_migrations SET sha256='changed' WHERE name=$1", [before[0].name]);
  try { await expect(migrateSchema(db)).rejects.toThrow("Applied migration changed"); }
  finally { await db.query("UPDATE sv_schema_migrations SET sha256=$2 WHERE name=$1", [before[0].name, before[0].sha256]); }
});

test.each([5, 7] as const)("%i chapter book enforces real evidence, ordered approvals and invalidation", async count => {
  const p = await service.create(owner.id, { title: "Defence", rules: "Rules", chapters: count });
  const value = { ...draft, chapterTitles: Array.from({ length: count }, (_, i) => `Chapter ${i + 1}`) };
  await service.saveDraft(owner.id, p.id, { expectedVersion: 0, value });
  await defence.confirm(owner.id, p.id, { expectedRevision: 0, expectedDraftVersion: 1, reviewed: true });
  const revision = async () => (await defence.get(owner.id, p.id)).revision;
  await expect(defence.saveChapter(owner.id, p.id, { expectedRevision: await revision(), position: 1, content: "Too early" })).rejects.toThrow("preceding");
  const report = await defence.uploadReport(owner.id, p.id, { name: "Real analysis.txt", content: "Observations from collected data" });
  for (let position = 0; position < count; position++) {
    if (position === (count === 5 ? 3 : 4)) {
      await expect(defence.saveChapter(owner.id, p.id, { expectedRevision: await revision(), position, content: "Results" })).rejects.toThrow("real research evidence");
      await defence.recordEvidence(owner.id, p.id, { expectedRevision: await revision(), reportId: report.id, analysis: "Observed themes", attested: true });
    }
    await defence.saveChapter(owner.id, p.id, { expectedRevision: await revision(), position, content: `Written chapter ${position}` });
    await defence.approve(owner.id, p.id, { expectedRevision: await revision(), position, reviewed: true });
  }
  expect((await defence.prepare(owner.id, p.id, { expectedRevision: await revision() })).text).toBe(
    ["Defence", ...Array.from({ length: count }, (_, i) => `Chapter ${i + 1}: Chapter ${i + 1}\n\nWritten chapter ${i}`)].join("\n\n"));
  expect((await defence.get(owner.id, p.id)).completed).toBe(true);
  await defence.saveChapter(owner.id, p.id, { expectedRevision: await revision(), position: 0, content: "Changed introduction" });
  const changed = await defence.get(owner.id, p.id);
  expect(changed.completed).toBe(false);
  expect(changed.chapters.every(c => c.approved_at === null)).toBe(true);
  await expect(defence.prepare(owner.id, p.id, { expectedRevision: await revision() })).rejects.toThrow();
});

test("defence rejects stale confirmations, unauthorized writes, evidence gaps and other-project reports", async () => {
  const p = await project();
  await service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: draft });
  const confirmation = { expectedRevision: 0, expectedDraftVersion: 1, reviewed: true };
  await expect(defence.confirm(viewer.id, p.id, confirmation)).rejects.toMatchObject({ status: 403 });
  await expect(defence.get(outsider.id, p.id)).rejects.toMatchObject({ status: 404 });
  await expect(defence.confirm(owner.id, p.id, { ...confirmation, expectedDraftVersion: 0 })).rejects.toMatchObject({ status: 409 });
  await defence.confirm(owner.id, p.id, confirmation);
  await expect(defence.confirm(owner.id, p.id, confirmation)).rejects.toMatchObject({ status: 409 });
  await defence.saveChapter(owner.id, p.id, { expectedRevision: 1, position: 0, content: "[EVIDENCE NEEDED]" });
  await expect(defence.approve(owner.id, p.id, { expectedRevision: 2, position: 0, reviewed: true })).rejects.toThrow("EVIDENCE NEEDED");
  const other = await project();
  const report = await defence.uploadReport(owner.id, other.id, { name: "Other.txt", content: "Private evidence" });
  await expect(defence.recordEvidence(owner.id, p.id, { expectedRevision: 2, reportId: report.id, analysis: "Notes", attested: true })).rejects.toMatchObject({ status: 404 });
  await db.query("UPDATE sv_projects SET archived=true WHERE id=$1", [p.id]);
  await expect(defence.saveChapter(owner.id, p.id, { expectedRevision: 2, position: 0, content: "Blocked" })).rejects.toMatchObject({ status: 409 });
});

test("concurrent chapter saves permit one writer and preserve the winning content", async () => {
  const p = await project();
  await service.saveDraft(owner.id, p.id, { expectedVersion: 0, value: draft });
  await defence.confirm(owner.id, p.id, { expectedRevision: 0, expectedDraftVersion: 1, reviewed: true });
  const attempts = await Promise.allSettled(["First", "Second"].map(content => defence.saveChapter(owner.id, p.id, { expectedRevision: 1, position: 0, content })));
  expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
  expect((await defence.get(owner.id, p.id)).revision).toBe(2);
});

test("research report reads preserve content and enforce project membership", async () => {
  const p = await project();
  const content = "Research – résumé\n<script>not executable</script>";
  const report = await defence.uploadReport(owner.id, p.id, { name: "Report.txt", content });
  for (const user of [owner, editor, viewer]) expect(await defence.report(user.id, p.id, report.id)).toMatchObject({ name: "Report.txt", content, sha256: report.sha256 });
  await expect(defence.report(outsider.id, p.id, report.id)).rejects.toMatchObject({ status: 404 });
  const other = await project();
  await expect(defence.report(owner.id, other.id, report.id)).rejects.toMatchObject({ status: 404 });
  await expect(defence.report(owner.id, p.id, "missing")).rejects.toMatchObject({ status: 404 });
  await db.query("DELETE FROM sv_memberships WHERE user_id=$1 AND workspace_id=(SELECT workspace_id FROM sv_projects WHERE id=$2)", [viewer.id, p.id]);
  await expect(defence.report(viewer.id, p.id, report.id)).rejects.toMatchObject({ status: 404 });
});


test('document pagination preserves timestamp ties and membership boundaries beyond 100 rows', async () => {
  const user = await account('pagination');
  const first = await documents.create(user.id,{title:'Pagination anchor'});
  const access = await documents.get(user.id,first.id);
  await db.query(`INSERT INTO sv_documents(id,workspace_id,title,updated_at)
    SELECT gen_random_uuid(),$1,'Page ' || n,'2026-01-01T00:00:00.123456Z'::timestamptz
    FROM generate_series(1,205) n`,[access.workspace_id]);
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await documents.list(user.id,cursor);
    expect(page.items.length).toBeLessThanOrEqual(100);
    seen.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
  } while(cursor);
  expect(seen).toHaveLength(206);
  expect(new Set(seen).size).toBe(206);
  expect((await documents.list(outsider.id)).items.some(item => seen.includes(item.id))).toBe(false);
  await expect(documents.list(user.id,'invalid')).rejects.toMatchObject({status:400});
});


test('document history preserves permissions, checkpoints, collaborative restore and idempotency', async () => {
  const {documentHistory} = await import('./document-history');
  const history=documentHistory(db);
  const doc=await documents.create(owner.id,{title:'Original title'});
  await documents.share(owner.id,doc.id,{email:viewer.email,role:'viewer'});
  const initial=await service.snapshot(owner.id,doc.id);
  const state=EditorState.create({schema,doc:schema.nodeFromJSON(initial.content)});
  const first={version:0,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:state.tr.insertText('First draft',1).steps.map(step=>step.toJSON())};
  await service.submit(owner.id,doc.id,first);
  const save={requestId:crypto.randomUUID(),expectedVersion:1,expectedRevision:0,label:'Reviewed draft'};
  const saved=await history.save(owner.id,doc.id,save);
  expect(await history.save(owner.id,doc.id,save)).toEqual(saved);
  await expect(history.save(owner.id,doc.id,{...save,expectedVersion:0})).rejects.toMatchObject({status:409});
  await expect(history.save(viewer.id,doc.id,{...save,requestId:crypto.randomUUID()})).rejects.toMatchObject({status:403});
  expect((await history.list(viewer.id,doc.id)).items).toHaveLength(1);
  await expect(history.list(outsider.id,doc.id)).rejects.toMatchObject({status:404});
  const another=await documents.create(owner.id,{title:'Another document'});
  await expect(history.get(owner.id,another.id,saved.id)).rejects.toMatchObject({status:404});
  const current=await service.snapshot(owner.id,doc.id);
  const second=EditorState.create({schema,doc:schema.nodeFromJSON(current.content)});
  await service.submit(owner.id,doc.id,{version:1,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:second.tr.insertText(' later',12).steps.map(step=>step.toJSON())});
  await documents.rename(owner.id,doc.id,{title:'Later title',expectedRevision:0});
  const restore={requestId:crypto.randomUUID(),expectedVersion:2,expectedRevision:1};
  await expect(history.restore(viewer.id,doc.id,saved.id,restore)).rejects.toMatchObject({status:403});
  await expect(history.restore(owner.id,doc.id,saved.id,{...restore,expectedVersion:1})).rejects.toMatchObject({status:409});
  await expect(history.restore(owner.id,doc.id,saved.id,{...restore,expectedRevision:0})).rejects.toMatchObject({status:409});
  const before=await service.snapshot(owner.id,doc.id);
  const result=await history.restore(owner.id,doc.id,saved.id,restore);
  expect(await history.restore(owner.id,doc.id,saved.id,restore)).toEqual(result);
  expect((await documents.get(owner.id,doc.id)).title).toBe('Original title');
  const after=await service.snapshot(owner.id,doc.id);
  expect(schema.nodeFromJSON(after.content).textContent).toBe('First draft');
  let remote=schema.nodeFromJSON(before.content);
  for (const step of (await service.changes(owner.id,doc.id,2)).steps) remote=Step.fromJSON(schema,step).apply(remote).doc!;
  expect(remote.toJSON()).toEqual(after.content);
  const versions=(await history.list(owner.id,doc.id)).items;
  expect(versions).toHaveLength(2);
  const checkpoint=await history.get(owner.id,doc.id,versions[0].id);
  expect(checkpoint.source).toBe('restore-checkpoint');
  expect(checkpoint.title).toBe('Later title');
  expect(schema.nodeFromJSON(checkpoint.content).textContent).toContain('later');
});

test('history pagination traverses identical timestamps without skipping versions', async () => {
  const {documentHistory}=await import('./document-history');
  const history=documentHistory(db);
  const doc=await documents.create(owner.id,{title:'History pages'});
  await db.query(`INSERT INTO sv_document_versions(id,document_id,user_id,title,content,source,created_at)
    SELECT gen_random_uuid()::text,$1,$2,'Version ' || n,'{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,'manual',now()
    FROM generate_series(1,56) n`,[doc.id,owner.id]);
  const first=await history.list(owner.id,doc.id);
  expect(first.items).toHaveLength(50);
  const next=await history.list(owner.id,doc.id,first.nextCursor);
  expect(next.items).toHaveLength(6);
  expect(next.nextCursor).toBeNull();
  expect(new Set([...first.items,...next.items].map(row=>row.id)).size).toBe(56);
  await expect(history.list(owner.id,doc.id,'invalid')).rejects.toMatchObject({status:400});
});

test('formatted history restores exactly and automatic checkpoints are throttled and replay-safe',async()=>{
  const {documentHistory}=await import('./document-history');
  const {Transform}=await import('@tiptap/pm/transform');
  const history=documentHistory(db);
  const doc=await documents.create(owner.id,{title:'Formatted history'});
  const rich=richEditorFixture();
  const empty=schema.nodeFromJSON((await service.snapshot(owner.id,doc.id)).content);
  const tr=new Transform(empty).replaceWith(0,empty.content.size,rich.content);
  await service.submit(owner.id,doc.id,{version:0,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:tr.steps.map(step=>step.toJSON())});
  const saved=await history.save(owner.id,doc.id,{requestId:crypto.randomUUID(),expectedVersion:1,expectedRevision:0,label:'Formatted'});
  await db.query("UPDATE sv_document_versions SET created_at=now()-interval '6 minutes' WHERE document_id=$1",[doc.id]);
  const plain=schema.node('doc',null,[schema.node('paragraph',null,schema.text('Plain'))]);
  const replacement=new Transform(rich).replaceWith(0,rich.content.size,plain.content);
  const batch={version:1,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:replacement.steps.map(step=>step.toJSON())};
  await service.submit(owner.id,doc.id,batch);
  await service.submit(owner.id,doc.id,batch);
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(2);
  await history.restore(owner.id,doc.id,saved.id,{requestId:crypto.randomUUID(),expectedVersion:2,expectedRevision:0});
  expect((await service.snapshot(owner.id,doc.id)).content).toEqual(rich.toJSON());
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(3);
});


test('automatic history skips blank and unchanged documents without delaying the first meaningful checkpoint',async()=>{
  const {documentHistory}=await import('./document-history');
  const history=documentHistory(db);
  const doc=await documents.create(owner.id,{title:'Meaningful snapshots'});
  async function replace(text:string){
    const saved=await service.snapshot(owner.id,doc.id);
    const state=EditorState.create({schema,doc:schema.nodeFromJSON(saved.content)});
    await service.submit(owner.id,doc.id,{version:saved.version,clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),steps:state.tr.insertText(text,1,state.doc.content.size-1).steps.map(step=>step.toJSON())});
  }
  await replace('First draft');
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(0);
  await replace('First draft');
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(0);
  await replace('Second draft');
  const versions=(await history.list(owner.id,doc.id)).items;
  expect(versions).toHaveLength(1);
  expect(schema.nodeFromJSON((await history.get(owner.id,doc.id,versions[0].id)).content).textContent).toBe('First draft');
  await replace('Third draft');
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(1);
});

test('restoring identical content does not emit a destructive collaborative step',async()=>{
  const {documentHistory}=await import('./document-history');
  const history=documentHistory(db);
  const doc=await documents.create(owner.id,{title:'Identical restore'});
  const saved=await history.save(owner.id,doc.id,{requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:0,label:'Same content'});
  await documents.rename(owner.id,doc.id,{title:'Changed title',expectedRevision:0});
  const input={requestId:crypto.randomUUID(),expectedVersion:0,expectedRevision:1};
  expect(await history.restore(owner.id,doc.id,saved.id,input)).toEqual({version:0});
  expect(await history.restore(owner.id,doc.id,saved.id,input)).toEqual({version:0});
  expect((await service.changes(owner.id,doc.id,0)).steps).toEqual([]);
  expect((await documents.get(owner.id,doc.id)).title).toBe('Identical restore');
  expect((await history.list(owner.id,doc.id)).items).toHaveLength(2);
});
