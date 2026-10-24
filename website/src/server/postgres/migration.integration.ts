import { migrateSchema } from "./schema";
import { defenceService } from "./defence";
import { inspectSnapshot, stageSnapshot, importProposalProject } from "./import-snapshot";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const auth = createPostgresAuth(db, { url: origin, secret: "integration-only-secret-at-least-thirty-two-characters",
  sendOtp: async value => { codes.set(`${value.email}:${value.type}`, value.otp); } });
const service = projectService(db);
const defence = defenceService(db);
const password = "Testing-password-123!";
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
    headers: { origin, "Content-Type": "application/json", cookie, "x-forwarded-for": ip }, body: body ? JSON.stringify(body) : undefined }));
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
});
afterAll(async () => { await db.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await admin.end(); });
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
  expect(before).toHaveLength(3);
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

test("snapshot staging preserves bytes, verifies replay, and imports drafts with explicit identities", async () => {
  const directory = await mkdtemp(join(tmpdir(), "somverba-import-"));
  const source = `test:${crypto.randomUUID()}`;
  const legacy = { _id: "legacy-project", _creationTime: 1, workspaceId: "workspace", title: "Imported title", universityGuidelines: "Rules", status: "draft",
    defence: { chapters: 5, revision: 0, planConfirmed: false }, proposalDraft: { version: 9, value: draft }, unknownField: "Preserved" };
  const tables: Record<string, unknown[]> = {
    users: [{ _id: "legacy-owner", _creationTime: 1, email: owner.email, emailVerificationTime: 1 }],
    workspaces: [{ _id: "workspace", _creationTime: 1, ownerUserId: "legacy-owner" }],
    workspaceMembers: [{ _id: "member", _creationTime: 1, workspaceId: "workspace", userId: "legacy-owner", role: "admin" }],
    academicProjects: [legacy], outlineSections: [],
  };
  try {
    for (const [name, docs] of Object.entries(tables)) {
      await mkdir(join(directory, name));
      await writeFile(join(directory, name, "documents.jsonl"), docs.map(d => JSON.stringify(d)).join("\n"));
    }
    await mkdir(join(directory, "_storage"));
    const bytes = Buffer.from([0, 255, 4, 50]);
    await writeFile(join(directory, "_storage", "report.bin"), bytes);
    const manifest = await inspectSnapshot(directory, source);
    await expect(stageSnapshot(db, directory, source, "wrong")).rejects.toThrow("changed since review");
    await stageSnapshot(db, directory, source, manifest.digest);
    expect((await db.query("SELECT content FROM sv_import_files WHERE run_id=$1 AND path='_storage/report.bin'", [manifest.digest])).rows[0].content).toEqual(bytes);
    await stageSnapshot(db, directory, source, manifest.digest);
    await expect(importProposalProject(db, manifest.digest, legacy._id, {})).rejects.toThrow("explicitly mapped");
    await expect(importProposalProject(db, manifest.digest, legacy._id, { "legacy-owner": outsider.id })).rejects.toThrow("explicitly mapped");
    const result = await importProposalProject(db, manifest.digest, legacy._id, { "legacy-owner": owner.id });
    expect((await service.get(owner.id, result.id)).draft).toEqual({ version: 9, value: draft });
    await expect(service.get(outsider.id, result.id)).rejects.toMatchObject({ status: 404 });
    await service.saveDraft(owner.id, result.id, { expectedVersion: 9, value: { ...draft, context: "Edited after import" } });
    expect(await importProposalProject(db, manifest.digest, legacy._id, { "legacy-owner": owner.id })).toEqual({ id: result.id, replay: true });
    expect((await service.get(owner.id, result.id)).draft?.value.context).toBe("Edited after import");
    await writeFile(join(directory, "academicProjects", "documents.jsonl"), JSON.stringify({ ...legacy, defence: { ...legacy.defence, planConfirmed: true } }));
    const confirmed = await inspectSnapshot(directory, `${source}-confirmed`);
    await stageSnapshot(db, directory, confirmed.source, confirmed.digest);
    const before = (await db.query("SELECT count(*)::int AS n FROM sv_projects")).rows[0].n;
    await expect(importProposalProject(db, confirmed.digest, legacy._id, { "legacy-owner": owner.id })).rejects.toThrow("chapter and evidence mapping");
    expect((await db.query("SELECT count(*)::int AS n FROM sv_projects")).rows[0].n).toBe(before);
    await writeFile(join(directory, "academicProjects", "documents.jsonl"), JSON.stringify(legacy));
    // Root document snapshots may lag collaborative steps. Import the latest
    // component state, not just the older documents.contentJson field.
    const documentId = "legacy-document";
    const base = schema.node("doc", null, [schema.node("paragraph", null, schema.text("hello"))]);
    const delta = EditorState.create({ schema, doc: base }).tr.insertText(" world", 6).steps[0].toJSON();
    const docProject = { ...legacy, _id: "notes-project", documentId };
    await writeFile(join(directory, "academicProjects", "documents.jsonl"), JSON.stringify(docProject));
    for (const [path, values] of Object.entries({
      documents: [{ _id: documentId, _creationTime: 1, workspaceId: "workspace", projectId: docProject._id, contentJson: JSON.stringify(base.toJSON()) }],
      "_components/prosemirrorSync/snapshots": [{ _id: "snapshot", _creationTime: 1, id: documentId, version: 0, content: JSON.stringify(base.toJSON()) }],
      "_components/prosemirrorSync/deltas": [{ _id: "delta", _creationTime: 2, id: documentId, version: 1, steps: [JSON.stringify(delta)] }],
    })) {
      await mkdir(join(directory, path), { recursive: true });
      await writeFile(join(directory, path, "documents.jsonl"), values.map(v => JSON.stringify(v)).join("\n"));
    }
    const notesManifest = await inspectSnapshot(directory, source);
    await stageSnapshot(db, directory, source, notesManifest.digest);
    const notesProject = await importProposalProject(db, notesManifest.digest, docProject._id, { "legacy-owner": owner.id });
    expect(schema.nodeFromJSON((await service.snapshot(owner.id, notesProject.id)).content).textContent).toBe("hello world");
    await writeFile(join(directory, "_components/prosemirrorSync/deltas/documents.jsonl"), JSON.stringify({
      _id: "delta", _creationTime: 2, id: documentId, version: 3, steps: [JSON.stringify(delta)],
    }));
    const gap = await inspectSnapshot(directory, `${source}-gap`);
    await stageSnapshot(db, directory, gap.source, gap.digest);
    await expect(importProposalProject(db, gap.digest, docProject._id, { "legacy-owner": owner.id })).rejects.toThrow("Missing collaborative steps");
    await writeFile(join(directory, "_components/prosemirrorSync/snapshots/documents.jsonl"), "");
    const missingBase = await inspectSnapshot(directory, `${source}-missing-base`);
    await stageSnapshot(db, directory, missingBase.source, missingBase.digest);
    await expect(importProposalProject(db, missingBase.digest, docProject._id, { "legacy-owner": owner.id })).rejects.toThrow("Missing collaborative base snapshot");
    // Restore source files for the original manifest corruption check below.
    for (const path of ["documents", "_components"]) await rm(join(directory, path), { recursive: true });
    await writeFile(join(directory, "academicProjects", "documents.jsonl"), JSON.stringify(legacy));
    await db.query("UPDATE sv_import_files SET content=$2 WHERE run_id=$1 AND path='_storage/report.bin'", [manifest.digest, Buffer.from("corrupt")]);
    await expect(stageSnapshot(db, directory, source, manifest.digest)).rejects.toThrow("verification failed");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
