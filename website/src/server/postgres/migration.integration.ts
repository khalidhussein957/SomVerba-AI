import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createDatabasePool } from "./db";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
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
  await db.query(await readFile(new URL("../../../postgres/001-initial.sql", import.meta.url), "utf8"));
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
