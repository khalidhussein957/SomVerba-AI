import type { Pool, PoolClient } from "pg";
import { Step } from "@tiptap/pm/transform";
import { z } from "zod";
import { validateProposalDraft, type ProposalDraftValue } from "../../../../shared/proposal-draft";
import { proposalValueKey } from "../../lib/proposal-storage";
import { cursorInput, draftInput, integer, projectInput, stepsInput, type Project } from "../../lib/postgres/contracts";
import { postgresEditorSchema } from "../../lib/postgres/editor-schema";
import { ApiError, transaction } from "./db";
import { documentAccess } from "./documents";
import { assertDocumentQuota } from "./entitlements";
import { lockWorkspaceAuthorization } from "./workspaces";
import { checkpoint } from "./document-history";
import { validateEditorTables } from '../../lib/postgres/table-validation';

type Row = { id: string; workspace_id: string; title: string; rules: string; chapters: 5 | 7;
  revision: number; archived: boolean; draft_version: number; draft: ProposalDraftValue | null;
  role: Project["role"] };
const project = (row: Row): Project => ({ id: row.id, title: row.title, rules: row.rules,
  chapters: row.chapters, revision: row.revision, archived: row.archived, role: row.role,
  draft: row.draft ? { version: row.draft_version, value: row.draft } : null });

export async function access(db: Pool | PoolClient, userId: string, id: string, write = false) {
  if(write){const scope=(await db.query("SELECT workspace_id FROM sv_projects WHERE id=$1",[id])).rows[0];if(scope)await lockWorkspaceAuthorization(db,scope.workspace_id);}
  const { rows } = await db.query<Row>(`SELECT p.*, m.role FROM sv_projects p
    JOIN sv_effective_memberships m ON m.workspace_id = p.workspace_id AND m.user_id = $2
    WHERE p.id = $1 ${write ? "FOR UPDATE OF p" : ""}`, [id, userId]);
  const row = rows[0];
  if (!row) throw new ApiError(404, "Project not found");
  if (write && row.role === "viewer") throw new ApiError(403, "Editor access required");
  if (write && row.archived) throw new ApiError(409, "Unarchive the project before editing");
  return row;
}

export function projectService(db: Pool) {
  return {
    async list(userId: string) {
      const { rows } = await db.query<Row>(`SELECT p.*,m.role FROM sv_projects p JOIN sv_effective_memberships m
        ON m.workspace_id=p.workspace_id WHERE m.user_id=$1 ORDER BY p.updated_at DESC LIMIT 100`, [userId]);
      return rows.map(project);
    },
    async create(userId: string, raw: unknown) {
      const input = projectInput.parse(raw);
      return transaction(db, async tx => {
        await assertDocumentQuota(tx,userId);
        const id = crypto.randomUUID();
        const workspaceId = crypto.randomUUID();
        await tx.query("INSERT INTO sv_workspaces(id,name) VALUES($1,$2)", [workspaceId, input.title.slice(0, 200)]);
        await tx.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'admin')", [workspaceId, userId]);
        await tx.query("INSERT INTO sv_projects(id,workspace_id,title,rules,chapters) VALUES($1,$2,$3,$4,$5)",
          [id, workspaceId, input.title, input.rules, input.chapters]);
        await tx.query("INSERT INTO sv_documents(id,project_id,created_by) VALUES($1,$1,$2)", [id,userId]);
        return project(await access(tx, userId, id));
      });
    },
    async get(userId: string, id: string) { return project(await access(db, userId, id)); },
    async share(userId: string, id: string, raw: unknown) {
      const input = z.object({ email: z.email(), role: z.enum(["editor", "viewer"]) }).strict().parse(raw);
      return transaction(db, async tx => {
        const row = await access(tx, userId, id, true);
        if (row.role !== "admin") throw new ApiError(403, "Administrator access required");
        const { rows } = await tx.query<{ id: string }>('SELECT id FROM sv_auth_user WHERE lower(email)=lower($1)', [input.email]);
        if (!rows[0]) throw new ApiError(400, "The collaborator must register first");
        if (rows[0].id === userId) throw new ApiError(400, "Cannot change your own role here");
        await tx.query(`INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,$3)
          ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=EXCLUDED.role`, [row.workspace_id, rows[0].id, input.role]);
        return { shared: true };
      });
    },
    async saveDraft(userId: string, id: string, raw: unknown) {
      const input = z.object({ expectedVersion: integer, value: draftInput }).strict().parse(raw);
      const value = input.value as ProposalDraftValue;
      try { validateProposalDraft(value); } catch { throw new ApiError(400, "Invalid proposal draft"); }
      return transaction(db, async tx => {
        const row = await access(tx, userId, id, true);
        if (value.chapterTitles.length !== row.chapters) throw new ApiError(400, "Chapter count does not match the project");
        if (row.draft_version !== input.expectedVersion) {
          // A lost HTTP acknowledgement can cause a replay of an already saved value.
          if (row.draft && proposalValueKey(row.draft) === proposalValueKey(value)) return { version: row.draft_version };
          throw new ApiError(409, "Another session saved this proposal draft. Your local edits are preserved; review the saved draft before replacing it");
        }
        const { rows } = await tx.query<{ draft_version: number }>(`UPDATE sv_projects
          SET draft=$2::jsonb,draft_version=draft_version+1,updated_at=now() WHERE id=$1 RETURNING draft_version`,
          [id, JSON.stringify(value)]);
        return { version: rows[0].draft_version };
      });
    },
    async snapshot(userId: string, id: string) {
      await documentAccess(db, userId, id);
      const saved=(await db.query("SELECT version,content FROM sv_documents WHERE id=$1", [id])).rows[0];
      validateEditorTables(postgresEditorSchema.nodeFromJSON(saved.content));
      return saved;
    },
    async changes(userId: string, id: string, rawVersion: number) {
      const version = integer.parse(rawVersion);
      await documentAccess(db, userId, id);
      const { rows } = await db.query<{ version: number; step: Record<string, unknown>; client_id: string }>(
        "SELECT version,step,client_id FROM sv_document_steps WHERE document_id=$1 AND version>$2 ORDER BY version LIMIT 1000", [id, version]);
      return { version: rows.at(-1)?.version ?? version, steps: rows.map(r => r.step), clientIds: rows.map(r => r.client_id) };
    },
    async submit(userId: string, id: string, raw: unknown) {
      const input = stepsInput.parse(raw);
      return transaction(db, async tx => {
        await documentAccess(tx, userId, id, true);
        const prior = (await tx.query("SELECT user_id,payload,result_version FROM sv_document_batches WHERE document_id=$1 AND request_id=$2", [id, input.requestId])).rows[0];
        if (prior) {
          if (prior.user_id !== userId || proposalValueKey(prior.payload) !== proposalValueKey(input)) throw new ApiError(409, "Request identifier was already used");
          return { version: prior.result_version as number };
        }
        const saved = (await tx.query("SELECT version,content FROM sv_documents WHERE id=$1 FOR UPDATE", [id])).rows[0];
        if (input.version !== saved.version) throw new ApiError(409, "Document changed; rebase your pending edits");
        const priorContent = postgresEditorSchema.nodeFromJSON(saved.content);
        let content = priorContent;
        try {
          for (const json of input.steps) {
            const result = Step.fromJSON(postgresEditorSchema, json).apply(content);
            if (!result.doc || result.failed) throw new Error("Invalid step");
            content = result.doc;
          }
          content.check();
          validateEditorTables(content);
        } catch { throw new ApiError(400, "Invalid document steps"); }
        const encoded = JSON.stringify(content.toJSON());
        if (encoded.length > 1_000_000) throw new ApiError(413, "Document is too large");
        const needsCheckpoint = (await tx.query(`SELECT id FROM sv_documents d WHERE id=$1 AND workspace_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM sv_document_versions v WHERE v.document_id=d.id AND v.created_at>now()-interval '5 minutes')`,[id])).rowCount;
        const empty = postgresEditorSchema.node("doc",null,[postgresEditorSchema.node("paragraph")]);
        if (needsCheckpoint && !priorContent.eq(empty) && !priorContent.eq(content)) await checkpoint(tx,userId,id,"auto");
        for (let i = 0; i < input.steps.length; i++) await tx.query(
          "INSERT INTO sv_document_steps(document_id,version,client_id,step) VALUES($1,$2,$3,$4::jsonb)",
          [id, input.version + i + 1, input.clientId, JSON.stringify(input.steps[i])]);
        const version = input.version + input.steps.length;
        await tx.query("UPDATE sv_documents SET version=$2,content=$3::jsonb,updated_at=now() WHERE id=$1", [id, version, encoded]);
        await tx.query("INSERT INTO sv_document_batches(document_id,request_id,user_id,payload,result_version) VALUES($1,$2,$3,$4::jsonb,$5)",
          [id, input.requestId, userId, JSON.stringify(input), version]);
        return { version };
      });
    },
    async cursor(userId: string, id: string, raw: unknown) {
      const input = cursorInput.parse(raw);
      return transaction(db, async tx => {
        await documentAccess(tx, userId, id, true);
        await tx.query(`INSERT INTO sv_document_cursors(document_id,user_id,session_id,anchor,head,version)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(document_id,user_id,session_id)
          DO UPDATE SET anchor=EXCLUDED.anchor,head=EXCLUDED.head,version=EXCLUDED.version,updated_at=now()`,
          [id, userId, input.sessionId, input.anchor, input.head, input.version]);
        return { saved: true };
      });
    },
    async cursors(userId: string, id: string) {
      await documentAccess(db, userId, id);
      return (await db.query(`SELECT DISTINCT ON(c.user_id) c.user_id AS "userId",u.name,c.anchor,c.head,c.version
        FROM sv_document_cursors c JOIN sv_auth_user u ON u.id=c.user_id
        JOIN sv_documents d ON d.id=c.document_id LEFT JOIN sv_projects p ON p.id=d.project_id
        JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=c.user_id
        WHERE c.document_id=$1 AND c.user_id<>$2 AND c.updated_at>now()-interval '45 seconds'
        ORDER BY c.user_id,c.updated_at DESC LIMIT 100`, [id, userId])).rows;
    },
  };
}
