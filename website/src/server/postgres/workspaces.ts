import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ApiError, transaction } from './db';
import {assertSeatAvailable} from './billing';

const role=z.enum(['admin','editor','viewer']);
export type Workspace={id:string;name:string;kind:'personal'|'team';role:z.infer<typeof role>;revision:number};
export async function lockWorkspaceAuthorization(db:Pool|PoolClient,id:string) {
  const scope=(await db.query('SELECT organization_id FROM sv_workspaces WHERE id=$1',[id])).rows[0];
  if(scope?.organization_id)await db.query('SELECT id FROM sv_organizations WHERE id=$1 FOR SHARE',[scope.organization_id]);
  const locked=(await db.query('SELECT organization_id FROM sv_workspaces WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(locked?.organization_id!==scope?.organization_id)throw new ApiError(409,'Workspace organization changed; retry the operation');
}
export async function workspaceAccess(db:Pool|PoolClient,userId:string,id:string,write=false) {
  if(write)await lockWorkspaceAuthorization(db,id);
  const row=(await db.query<Workspace>(`SELECT w.id,w.name,w.kind,w.revision,m.role FROM sv_workspaces w
    JOIN sv_effective_memberships m ON m.workspace_id=w.id AND m.user_id=$2
    WHERE w.id=$1 AND w.kind<>'resource'`,[id,userId])).rows[0];
  if(!row)throw new ApiError(404,'Workspace not found');
  if(write && row.role==='viewer')throw new ApiError(403,'Editor access required');
  return row;
}
export function workspaceService(db:Pool) {
  return {
    async personal(userId:string) {
      return transaction(db,async tx=>{
        const result=(await tx.query(`INSERT INTO sv_workspaces(id,name,kind,owner_id) VALUES($1,'Personal','personal',$2)
          ON CONFLICT(owner_id) WHERE kind='personal' DO UPDATE SET owner_id=EXCLUDED.owner_id RETURNING id`,[crypto.randomUUID(),userId])).rows[0];
        await tx.query(`INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'admin') ON CONFLICT DO NOTHING`,[result.id,userId]);
        return workspaceAccess(tx,userId,result.id);
      });
    },
    async list(userId:string) {
      return (await db.query<Workspace>(`SELECT w.id,w.name,w.kind,w.revision,m.role FROM sv_workspaces w JOIN sv_effective_memberships m
        ON m.workspace_id=w.id WHERE m.user_id=$1 AND w.kind<>'resource' ORDER BY w.kind,w.name,w.id`,[userId])).rows;
    },
    async create(userId:string,raw:unknown) {
      const input=z.object({name:z.string().trim().min(1).max(200),requestId:z.uuid()}).strict().parse(raw);
      return transaction(db,async tx=>{
        // A stable client ID prevents a lost response from creating two teams.
        const inserted=await tx.query(`INSERT INTO sv_workspaces(id,name,kind,owner_id) VALUES($1,$2,'team',$3) ON CONFLICT(id) DO NOTHING RETURNING id`,[input.requestId,input.name,userId]);
        if(!inserted.rowCount){
          const old=(await tx.query('SELECT owner_id,name,kind FROM sv_workspaces WHERE id=$1',[input.requestId])).rows[0];
          if(old.owner_id!==userId || old.name!==input.name || old.kind!=='team')throw new ApiError(409,'Creation request already used');
        } else await tx.query(`INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'admin')`,[input.requestId,userId]);
        return workspaceAccess(tx,userId,input.requestId);
      });
    },
    async rename(userId:string,id:string,raw:unknown) {
      const input=z.object({name:z.string().trim().min(1).max(200),expectedRevision:z.number().int().nonnegative()}).strict().parse(raw);
      return transaction(db,async tx=>{
        const row=await workspaceAccess(tx,userId,id,true);
        if(row.role!=='admin')throw new ApiError(403,'Administrator access required');
        if(row.name===input.name)return row;
        if(row.revision!==input.expectedRevision)throw new ApiError(409,'Workspace changed; refresh before saving');
        await tx.query('UPDATE sv_workspaces SET name=$2,revision=revision+1 WHERE id=$1',[id,input.name]);
        return workspaceAccess(tx,userId,id);
      });
    },
    async members(userId:string,id:string) {
      await workspaceAccess(db,userId,id);
      return (await db.query(`SELECT u.id,u.name,u.email,m.role FROM sv_memberships m JOIN sv_auth_user u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.name,u.id`,[id])).rows;
    },
    async member(userId:string,id:string,raw:unknown) {
      const input=z.object({userId:z.string().min(1).max(200),expectedRole:role,role:role.nullable()}).strict().parse(raw);
      return transaction(db,async tx=>{
        const row=await workspaceAccess(tx,userId,id,true);
        if(row.kind==='personal' || row.role!=='admin')throw new ApiError(403,'Team administrator access required');
        const member=(await tx.query('SELECT role FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE',[id,input.userId])).rows[0];
        if(!member || member.role!==input.expectedRole)throw new ApiError(409,'Membership changed; refresh before saving');
        if(member.role==='admin' && input.role!=='admin'){
          const count=(await tx.query(`SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1 AND role='admin'`,[id])).rows[0].n;
          if(count<=1)throw new ApiError(409,'Keep at least one workspace administrator');
        }
        if(input.role)await tx.query('UPDATE sv_memberships SET role=$3 WHERE workspace_id=$1 AND user_id=$2',[id,input.userId,input.role]);
        else {
          await tx.query('DELETE FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2',[id,input.userId]);
          await tx.query(`DELETE FROM sv_document_cursors WHERE user_id=$1 AND document_id IN
            (SELECT d.id FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id WHERE coalesce(d.workspace_id,p.workspace_id)=$2)`,[input.userId,id]);
        }
        return {updated:true};
      });
    },
    async invite(userId:string,id:string,raw:unknown) {
      const input=z.object({email:z.email().max(320),role}).strict().parse(raw);
      return transaction(db,async tx=>{
        const row=await workspaceAccess(tx,userId,id,true);
        if(row.kind!=='team' || row.role!=='admin')throw new ApiError(403,'Team administrator access required');
        return (await tx.query(`INSERT INTO sv_workspace_invitations(id,workspace_id,email,role,invited_by) VALUES($1,$2,lower($3),$4,$5)
          ON CONFLICT(workspace_id,email) DO UPDATE SET role=EXCLUDED.role,invited_by=EXCLUDED.invited_by,expires_at=now()+interval '7 days' RETURNING id`,[crypto.randomUUID(),id,input.email,input.role,userId])).rows[0];
      });
    },
    async invitations(userId:string) {
      return (await db.query(`SELECT i.id,i.workspace_id,w.name,i.role,i.expires_at FROM sv_workspace_invitations i JOIN sv_workspaces w ON w.id=i.workspace_id
        JOIN sv_auth_user u ON lower(u.email)=i.email WHERE u.id=$1 AND u."emailVerified"=true AND i.expires_at>now() ORDER BY i.id`,[userId])).rows;
    },
    async respond(userId:string,id:string,raw:unknown) {
      const {accept}=z.object({accept:z.boolean()}).strict().parse(raw);
      return transaction(db,async tx=>{
        const initial=(await tx.query('SELECT workspace_id FROM sv_workspace_invitations WHERE id=$1',[id])).rows[0];
        if(!initial)throw new ApiError(404,'Invitation not found or expired');
        await lockWorkspaceAuthorization(tx,initial.workspace_id);
        const invitation=(await tx.query(`SELECT i.* FROM sv_workspace_invitations i JOIN sv_auth_user u ON lower(u.email)=i.email
          WHERE i.id=$1 AND u.id=$2 AND u."emailVerified"=true AND i.expires_at>now() FOR UPDATE OF i`,[id,userId])).rows[0];
        if(!invitation)throw new ApiError(404,'Invitation not found or expired');
        // Existing membership is never downgraded or upgraded by replaying an invite.
        if(accept) {
          const member=(await tx.query('SELECT user_id FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2',[invitation.workspace_id,userId])).rowCount;
          if(!member)await assertSeatAvailable(tx,invitation.workspace_id);
          await tx.query('INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[invitation.workspace_id,userId,invitation.role]);
        }
        await tx.query('DELETE FROM sv_workspace_invitations WHERE id=$1',[id]);
        return {accepted:accept,workspaceId:invitation.workspace_id as string};
      });
    },
  };
}
