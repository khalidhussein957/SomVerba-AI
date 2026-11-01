import {assertDocumentQuota} from './entitlements';
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { ApiError, transaction } from "./db";
import { workspaceAccess, lockWorkspaceAuthorization } from './workspaces';

export type PostgresDocument = { id: string; title: string; revision: number; archived: boolean;
  role: "admin" | "editor" | "viewer" };
export type DocumentPage = { items: PostgresDocument[]; nextCursor: string | null };
export type DocumentMember = { userId: string; name: string; email: string; role: "admin" | "editor" | "viewer" };
export type MemberPage = { items: DocumentMember[]; nextCursor: string | null };
async function requireDocumentSharing(db:PoolClient,workspaceId:string) {
  const row=(await db.query('SELECT kind FROM sv_workspaces WHERE id=$1',[workspaceId])).rows[0];
  if(row?.kind!=='resource')throw new ApiError(403,'Manage shared workspace access from Teams; personal workspaces cannot be shared');
}

export async function documentAccess(db: Pool | PoolClient, userId: string, id: string, write = false) {
  if(write){const target=(await db.query('SELECT coalesce(d.workspace_id,p.workspace_id) AS workspace_id FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id WHERE d.id=$1',[id])).rows[0];if(target)await lockWorkspaceAuthorization(db,target.workspace_id);}
  const row = (await db.query(`SELECT d.id,d.title,d.revision,
    (d.archived OR coalesce(p.archived,false)) AS archived,
    coalesce(d.workspace_id,p.workspace_id) AS workspace_id,m.role
    FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id
    JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=$2
    WHERE d.id=$1 ${write ? "FOR UPDATE OF d" : ""}`, [id, userId])).rows[0];
  if (!row) throw new ApiError(404, "Document not found");
  if (write && row.role === "viewer") throw new ApiError(403, "Editor access required");
  if (write && row.archived) throw new ApiError(409, "Unarchive the document before editing");
  return row as PostgresDocument & { workspace_id: string };
}

export function documentService(db: Pool) {
  return {
    async members(userId: string, id: string, cursor: string | null = null): Promise<MemberPage> {
      const row = await documentAccess(db,userId,id);
      if (row.role !== "admin") throw new ApiError(403,"Administrator access required");
      if (cursor !== null) z.string().min(1).max(200).parse(cursor);
      const rows = (await db.query<DocumentMember>(`SELECT u.id AS "userId",u.name,u.email,m.role
        FROM sv_effective_memberships m JOIN sv_auth_user u ON u.id=m.user_id
        WHERE m.workspace_id=$1 AND ($2::text IS NULL OR u.id>$2) ORDER BY u.id LIMIT 51`,[row.workspace_id,cursor])).rows;
      const items=rows.slice(0,50);
      return {items,nextCursor:rows.length>50 ? items.at(-1)!.userId : null};
    },
    async updateMember(userId: string, id: string, raw: unknown) {
      const input=z.object({userId:z.string().min(1).max(200),expectedRole:z.enum(["editor","viewer"]),role:z.enum(["editor","viewer"]).nullable()}).strict().parse(raw);
      return transaction(db,async tx=>{
        const row=await documentAccess(tx,userId,id,true);
        if (row.role!=="admin") throw new ApiError(403,"Administrator access required");
        await requireDocumentSharing(tx,row.workspace_id);
        const member=(await tx.query("SELECT role FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE",[row.workspace_id,input.userId])).rows[0];
        if (member?.role==="admin") throw new ApiError(403,"Administrator access cannot be changed here");
        if (!member) {
          if (input.role===null) return {updated:true};
          throw new ApiError(409,"Collaborator was removed; refresh the access list");
        }
        if (member.role!==input.expectedRole) throw new ApiError(409,"Collaborator role changed; refresh the access list");
        if (input.role===null) {
          await tx.query("DELETE FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2",[row.workspace_id,input.userId]);
          await tx.query(`DELETE FROM sv_document_cursors WHERE user_id=$1 AND document_id IN
            (SELECT id FROM sv_documents WHERE workspace_id=$2)`,[input.userId,row.workspace_id]);
        } else await tx.query("UPDATE sv_memberships SET role=$3 WHERE workspace_id=$1 AND user_id=$2",[row.workspace_id,input.userId,input.role]);
        return {updated:true};
      });
    },
    async list(userId: string, cursor: string | null = null): Promise<DocumentPage> {
      let after: { time: string; id: string } | null = null;
      if (cursor) {
        try {
          after = z.object({ time: z.iso.datetime({precision:6}), id: z.uuid() }).strict().parse(JSON.parse(cursor));
        } catch { throw new ApiError(400,"Invalid document cursor"); }
      }
      const rows = (await db.query<PostgresDocument & { cursor_time: string }>(`SELECT d.id,d.title,d.revision,(d.archived OR coalesce(p.archived,false)) AS archived,m.role,
        to_char(d.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time FROM sv_documents d
        LEFT JOIN sv_projects p ON p.id=d.project_id
        JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) WHERE m.user_id=$1
        AND ($2::timestamptz IS NULL OR d.updated_at < $2 OR (d.updated_at = $2 AND d.id > $3::text))
        ORDER BY d.updated_at DESC,d.id LIMIT 101`, [userId,after?.time ?? null,after?.id ?? null])).rows;
      const items = rows.slice(0,100);
      const last = items.at(-1);
      return { items: items.map(row => ({id:row.id,title:row.title,revision:row.revision,archived:row.archived,role:row.role})),
        nextCursor: rows.length > 100 && last ? JSON.stringify({time:last.cursor_time,id:last.id}) : null };
    },
    async get(userId: string, id: string) { return documentAccess(db, userId, id); },
    async create(userId: string, raw: unknown) {
      const { title,workspaceId } = z.object({ title: z.string().trim().min(1).max(500),workspaceId:z.uuid().optional() }).strict().parse(raw);
      return transaction(db, async tx => {
        await assertDocumentQuota(tx,userId);
        const id = crypto.randomUUID(), workspace = workspaceId??crypto.randomUUID();
        if(workspaceId)await workspaceAccess(tx,userId,workspaceId,true);
        else {
          await tx.query("INSERT INTO sv_workspaces(id,name) VALUES($1,$2)", [workspace, title.slice(0,200)]);
          await tx.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'admin')", [workspace,userId]);
        }
        await tx.query("INSERT INTO sv_documents(id,workspace_id,title,created_by) VALUES($1,$2,$3,$4)", [id,workspace,title,userId]);
        return documentAccess(tx,userId,id);
      });
    },
    async rename(userId: string, id: string, raw: unknown) {
      const input = z.object({ title: z.string().trim().min(1).max(500), expectedRevision: z.number().int().nonnegative() }).strict().parse(raw);
      return transaction(db, async tx => {
        const row = await documentAccess(tx,userId,id,true);
        if (row.revision !== input.expectedRevision) {
          if (row.title === input.title) return row;
          throw new ApiError(409,"Document title changed; refresh before renaming");
        }
        await tx.query("UPDATE sv_documents SET title=$2,revision=revision+1,updated_at=now() WHERE id=$1",[id,input.title]);
        return documentAccess(tx,userId,id);
      });
    },
    async share(userId: string, id: string, raw: unknown) {
      const input = z.object({ email: z.email(), role: z.enum(["editor","viewer"]) }).strict().parse(raw);
      return transaction(db, async tx => {
        const row = await documentAccess(tx,userId,id,true);
        if (row.role !== "admin") throw new ApiError(403,"Administrator access required");
        await requireDocumentSharing(tx,row.workspace_id);
        const user = (await tx.query('SELECT id FROM sv_auth_user WHERE lower(email)=lower($1) AND "emailVerified"=true',[input.email])).rows[0];
        if (!user || user.id === userId) throw new ApiError(400,"Choose another verified account");
        const result=await tx.query(`INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,$3)
          ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=EXCLUDED.role
          WHERE sv_memberships.role<>'admin' RETURNING user_id`,[row.workspace_id,user.id,input.role]);
        if (!result.rowCount) throw new ApiError(403,"Administrator access cannot be changed here");
        return { shared: true };
      });
    },
  };
}
