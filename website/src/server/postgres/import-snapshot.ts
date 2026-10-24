import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { Step } from "@tiptap/pm/transform";
import { transaction } from "./db";
import { projectInput, draftInput } from "../../lib/postgres/contracts";
import { postgresEditorSchema } from "../../lib/postgres/editor-schema";
import { proposalValueKey } from "../../lib/proposal-storage";
import { validateProposalDraft } from "../../../../convex/proposalDraft";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
type FileEntry = { path: string; sha256: string; bytes: number; rows?: number };
export type SnapshotManifest = { source: string; files: FileEntry[]; digest: string };
const document = z.object({ _id: z.string().min(1), _creationTime: z.number().finite() }).passthrough();
function rows(content: Buffer) {
  const result = new TextDecoder("utf-8", { fatal: true }).decode(content).split(/\r?\n/).filter(line => line.trim()).map(line => document.parse(JSON.parse(line)));
  if (new Set(result.map(row => row._id)).size !== result.length) throw new Error("Duplicate snapshot row ID");
  return result;
}
async function file(root: string, path: string) {
  const location = join(root, ...path.split("/"));
  const stat = await lstat(location);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Snapshot must contain only regular files");
  // Keep this operator-run staging tool bounded; never truncate oversized files.
  if (stat.size > 64 * 1024 * 1024) throw new Error("Snapshot file exceeds 64 MiB; use a streaming importer for this snapshot");
  return readFile(location);
}
export async function inspectSnapshot(root: string, source: string): Promise<SnapshotManifest> {
  if (!/^[\w:-]{1,200}$/.test(source)) throw new Error("Specify the source deployment name");
  if ((await lstat(root)).isSymbolicLink()) throw new Error("Snapshot root cannot be a symbolic link");
  const files: FileEntry[] = [];
  async function walk(relative = "") {
    for (const entry of (await readdir(join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) throw new Error("Snapshot cannot contain symbolic links");
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else {
        const content = await file(root, path);
        files.push({ path, sha256: hash(content), bytes: content.length,
          ...(entry.name === "documents.jsonl" ? { rows: rows(content).length } : {}) });
      }
    }
  }
  await walk();
  if (!files.some(f => f.path === "users/documents.jsonl")) throw new Error("Expected an extracted Convex snapshot with users/documents.jsonl");
  return { source, files, digest: hash(JSON.stringify({ source, files })) };
}

/** Preserve every file, including component snapshots, storage and unknown fields. */
export async function stageSnapshot(db: Pool, root: string, source: string, expectedDigest: string) {
  const manifest = await inspectSnapshot(root, source);
  if (manifest.digest !== expectedDigest) throw new Error("Snapshot changed since review; inspect it again");
  return transaction(db, async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(70192402)");
    const prior = (await tx.query("SELECT id FROM sv_import_runs WHERE id=$1", [manifest.digest])).rows[0];
    if (prior) {
      await verifyStaged(tx, manifest);
      return manifest;
    }
    await tx.query("INSERT INTO sv_import_runs(id,source,manifest) VALUES($1,$2,$3::jsonb)", [manifest.digest, source, JSON.stringify(manifest)]);
    for (const entry of manifest.files) {
      const content = await file(root, entry.path);
      if (hash(content) !== entry.sha256) throw new Error("Snapshot changed during import");
      await tx.query("INSERT INTO sv_import_files(run_id,path,sha256,content) VALUES($1,$2,$3,$4)", [manifest.digest, entry.path, entry.sha256, content]);
    }
    await verifyStaged(tx, manifest);
    return manifest;
  });
}
async function verifyStaged(tx: PoolClient, manifest: SnapshotManifest) {
  const count = (await tx.query("SELECT count(*)::int AS count FROM sv_import_files WHERE run_id=$1", [manifest.digest])).rows[0].count;
  if (count !== manifest.files.length) throw new Error("Staged file count mismatch");
  for (const entry of manifest.files) {
    const value = (await tx.query("SELECT content FROM sv_import_files WHERE run_id=$1 AND path=$2", [manifest.digest, entry.path])).rows[0]?.content;
    if (!value || value.length !== entry.bytes || hash(value) !== entry.sha256) throw new Error("Staged snapshot verification failed");
  }
}
async function table(tx: PoolClient, run: string, name: string) {
  const value = (await tx.query("SELECT content FROM sv_import_files WHERE run_id=$1 AND path=$2", [run, `${name}/documents.jsonl`])).rows[0]?.content;
  if (!value) throw new Error(`Snapshot is missing ${name}`);
  return rows(value);
}

async function documentContent(tx: PoolClient, run: string, manifest: SnapshotManifest, id: string, fallback: unknown) {
  const snapshots = manifest.files.filter(f => f.path.endsWith("/prosemirrorSync/snapshots/documents.jsonl"));
  if (snapshots.length !== 1) throw new Error("Include the prosemirrorSync component export before importing shared notes");
  const prefix = snapshots[0].path.slice(0, -"snapshots/documents.jsonl".length);
  const saved = (await table(tx, run, `${prefix}snapshots`)).filter(r => r.id === id)
    .map(r => z.object({ version: z.number().int().nonnegative(), content: z.string() }).parse(r)).sort((a, b) => b.version - a.version)[0];
  const original = saved ? JSON.parse(saved.content) : fallback;
  let content = postgresEditorSchema.nodeFromJSON(original); content.check();
  if (proposalValueKey(content.toJSON()) !== proposalValueKey(original)) throw new Error("Document needs rich-editor mapping before activation");
  let version = saved?.version ?? 0;
  const deltas = (await table(tx, run, `${prefix}deltas`)).filter(r => r.id === id)
    .map(r => z.object({ version: z.number().int().nonnegative(), steps: z.array(z.string()).min(1) }).parse(r)).sort((a, b) => a.version - b.version);
  if (!saved && deltas.length) throw new Error("Missing collaborative base snapshot");
  for (const delta of deltas) {
    if (delta.version <= version) continue;
    const start = delta.version - delta.steps.length;
    if (start > version) throw new Error("Missing collaborative steps in snapshot");
    for (const raw of delta.steps.slice(version - start)) {
      const json = JSON.parse(raw);
      const step = Step.fromJSON(postgresEditorSchema, json);
      if (proposalValueKey(step.toJSON()) !== proposalValueKey(json)) throw new Error("Collaborative step needs rich-editor mapping");
      const result = step.apply(content);
      if (!result.doc || result.failed) throw new Error("Invalid collaborative step");
      content = result.doc;
    }
    version = delta.version;
  }
  content.check();
  return content.toJSON();
}

/** Explicit mappings only. Never reuse legacy passwords or infer ownership from unverified email. */
export async function importProposalProject(db: Pool, run: string, legacyId: string, identities: Record<string, string>) {
  return transaction(db, async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(70192402)");
    const imported = (await tx.query("SELECT source,manifest FROM sv_import_runs WHERE id=$1", [run])).rows[0];
    if (!imported) throw new Error("Stage and verify the snapshot first");
    await verifyStaged(tx, imported.manifest);
    const existing = (await tx.query("SELECT project_id FROM sv_import_projects WHERE source=$1 AND legacy_id=$2", [imported.source, legacyId])).rows[0];
    if (existing) return { id: existing.project_id as string, replay: true };
    const project = (await table(tx, run, "academicProjects")).find(p => p._id === legacyId);
    if (!project) throw new Error("Project is absent from snapshot");
    const defence = z.object({ chapters: z.union([z.literal(5), z.literal(7)]), revision: z.number().int().nonnegative(), planConfirmed: z.boolean() }).passthrough().parse(project.defence);
    const input = projectInput.parse({ title: project.title, rules: project.universityGuidelines, chapters: defence.chapters });
    // Chapter/evidence import is a separate mapping. Do not reset existing approvals.
    if (defence.planConfirmed || defence.data) throw new Error("Confirmed books require chapter and evidence mapping before activation; snapshot remains preserved");
    const sections = (await table(tx, run, "outlineSections")).filter(s => s.projectId === legacyId);
    if (sections.some(s => s.generatedText || s.approvedAt !== undefined)) throw new Error("Chapter content requires chapter mapping before activation");
    const users = await table(tx, run, "users");
    const memberships = (await table(tx, run, "workspaceMembers")).filter(m => m.workspaceId === project.workspaceId);
    const owner = (await table(tx, run, "workspaces")).find(w => w._id === project.workspaceId)?.ownerUserId;
    if (!memberships.some(m => m.userId === owner && m.role === "admin")) throw new Error("Workspace owner membership is missing");
    const mapped = new Set<string>();
    for (const member of memberships) {
      const legacyUser = users.find(u => u._id === member.userId);
      const userId = identities[String(member.userId)];
      const user = userId && (await tx.query('SELECT email,"emailVerified" FROM sv_auth_user WHERE id=$1', [userId])).rows[0];
      if (!legacyUser || !legacyUser.emailVerificationTime || typeof legacyUser.email !== "string" || !user?.emailVerified ||
          user.email.toLowerCase() !== legacyUser.email.toLowerCase() || mapped.has(userId)) throw new Error("Every member needs a unique, explicitly mapped, verified account with matching verified email");
      mapped.add(userId);
      z.enum(["admin", "editor", "viewer"]).parse(member.role);
    }
    const saved = project.proposalDraft ? z.object({ version: z.number().int().nonnegative(), value: draftInput }).parse(project.proposalDraft) : null;
    if (saved) validateProposalDraft(saved.value);
    if (saved && saved.value.chapterTitles.length !== input.chapters) throw new Error("Draft chapter count mismatch");
    const sourceDocument = project.documentId ? (await table(tx, run, "documents")).find(d => d._id === project.documentId) : undefined;
    if (project.documentId && !sourceDocument) throw new Error("Project document missing");
    if (sourceDocument && (sourceDocument.workspaceId !== project.workspaceId ||
        (sourceDocument.projectId !== undefined && sourceDocument.projectId !== legacyId))) throw new Error("Project document ownership does not match");
    const content = sourceDocument ? await documentContent(tx, run, imported.manifest, String(project.documentId), JSON.parse(z.string().parse(sourceDocument.contentJson)))
      : { type: "doc", content: [{ type: "paragraph" }] };
    const parsed = postgresEditorSchema.nodeFromJSON(content); parsed.check();
    // ProseMirror can silently drop unknown attributes; reject any lossy conversion.
    if (proposalValueKey(parsed.toJSON()) !== proposalValueKey(content)) throw new Error("Document needs rich-editor mapping before activation");
    if (JSON.stringify(content).length > 1000000) throw new Error("Document exceeds the destination editor limit");
    const id = crypto.randomUUID(), workspace = crypto.randomUUID();
    await tx.query("INSERT INTO sv_workspaces(id,name) VALUES($1,$2)", [workspace, input.title.slice(0, 200)]);
    for (const member of memberships) await tx.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,$3)", [workspace, identities[String(member.userId)], member.role]);
    await tx.query(`INSERT INTO sv_projects(id,workspace_id,title,rules,chapters,revision,archived,draft_version,draft)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [id, workspace, input.title, input.rules, input.chapters, defence.revision,
      project.status === "archived", saved?.version ?? 0, saved ? JSON.stringify(saved.value) : null]);
    await tx.query("INSERT INTO sv_documents(id,content) VALUES($1,$2::jsonb)", [id, JSON.stringify(content)]);
    await tx.query("INSERT INTO sv_import_projects(source,legacy_id,run_id,project_id) VALUES($1,$2,$3,$4)", [imported.source, legacyId, run, id]);
    return { id, replay: false };
  });
}
