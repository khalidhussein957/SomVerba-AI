import {z} from 'zod';
import type {Pool} from 'pg';
import {workspaceAccess,workspaceService} from './workspaces';
import {ApiError,transaction} from './db';
import {institutionOperation} from './institutions';
import {documentService} from './documents';
import {teamAnalytics,institutionAnalytics} from './workspace-analytics';
import {onboardingStatus} from './onboarding';
const id=z.string().min(1).max(200);
export async function workspaceOperation(db:Pool,userId:string,operation:string,raw:unknown) {
  const a=z.record(z.string(),z.unknown()).parse(raw),service=workspaceService(db);
  if(operation.startsWith('organizations.') || operation.startsWith('assignments.'))return institutionOperation(db,userId,operation,a);
  switch(operation) {
    case 'onboarding.status':return onboardingStatus(db,userId,id.parse(a.workspaceId));
    case 'teamAnalytics.forWorkspace':return teamAnalytics(db,userId,id.parse(a.workspaceId));
    case 'institutionalAnalytics.forOrganization':return institutionAnalytics(db,userId,id.parse(a.organizationId));
    case 'workspaceBilling.forWorkspace': {
      const workspaceId=id.parse(a.workspaceId),row=await workspaceAccess(db,userId,workspaceId);
      if(row.role!=='admin')throw new ApiError(403,'Administrator access required');
      const {billingService}=await import('./billing');const summary=await billingService(db).accountSummary(userId,workspaceId);
      const {billingAccount,loadPlan}=await import('./entitlements');const plan=await loadPlan(db,await billingAccount(db,userId,workspaceId));
      const count=(await db.query('SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1',[workspaceId])).rows[0].n;
      return {...summary,seatsInUse:count,seatLimit:summary.planKey==='free'?(plan.includedSeats??3):summary.seatCount};
    }
    case 'workspaces.listMine':return (await db.query(`SELECT w.id AS "_id",extract(epoch FROM w.created_at)*1000 AS "_creationTime",w.name,w.owner_id AS "ownerUserId",w.kind='personal' AS personal,w.system_prompt AS "systemPrompt",w.organization_id AS "organizationId",m.role FROM sv_workspaces w JOIN sv_effective_memberships m ON m.workspace_id=w.id AND m.user_id=$1 WHERE w.kind<>'resource' ORDER BY w.kind,w.name`,[userId])).rows;
    case 'workspaces.ensureMinePersonal':return (await service.personal(userId)).id;
    case 'workspaces.createWorkspace':return (await service.create(userId,{name:z.string().trim().min(1).max(80).parse(a.name),requestId:crypto.randomUUID()})).id;
    case 'workspaces.listMembers': {
      const workspaceId=id.parse(a.workspaceId);await workspaceAccess(db,userId,workspaceId);
      return (await db.query(`SELECT m.user_id AS "_id",0 AS "_creationTime",m.user_id AS "userId",m.role,u.name,u.email,u.image FROM sv_memberships m JOIN sv_auth_user u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.name`,[workspaceId])).rows;
    }
    case 'workspaces.inviteByEmail': {
      const workspaceId=id.parse(a.workspaceId),email=z.email().parse(a.email),role=z.enum(['admin','editor','viewer']).parse(a.role);
      const existing=(await db.query('SELECT m.user_id,m.role FROM sv_memberships m JOIN sv_auth_user u ON u.id=m.user_id WHERE m.workspace_id=$1 AND lower(u.email)=lower($2)',[workspaceId,email])).rows[0];
      if(existing){await service.member(userId,workspaceId,{userId:existing.user_id,expectedRole:existing.role,role});return {membershipId:existing.user_id,updated:true};}
      return {invitationId:(await service.invite(userId,workspaceId,{email,role})).id,updated:false};
    }
    case 'workspaces.setMemberRole':case 'workspaces.removeMember': {
      const workspaceId=id.parse(a.workspaceId),memberId=id.parse(a.userId);
      const old=(await db.query('SELECT role FROM sv_memberships WHERE workspace_id=$1 AND user_id=$2',[workspaceId,memberId])).rows[0];
      if(!old)throw new ApiError(404,'Member not found');
      await service.member(userId,workspaceId,{userId:memberId,expectedRole:old.role,role:operation.endsWith('removeMember')?null:a.role});return null;
    }
    case 'workspaces.updateSystemPrompt':return transaction(db,async tx=>{
      const workspaceId=id.parse(a.workspaceId),row=await workspaceAccess(tx,userId,workspaceId,true);
      if(row.role!=='admin')throw new ApiError(403,'Administrator access required');
      await tx.query('UPDATE sv_workspaces SET system_prompt=$2,revision=revision+1 WHERE id=$1',[workspaceId,z.string().max(2000).parse(a.systemPrompt)]);return null;
    });
    case 'workspaces.deleteWorkspace':{
      const workspaceId=id.parse(a.workspaceId),access=await workspaceAccess(db,userId,workspaceId);
      if(access.role!=='admin'||access.kind==='personal')throw new ApiError(403,'Only a team administrator may delete a workspace');
      const {expireWorkspacePending}=await import('./ai');await expireWorkspacePending(db,workspaceId);
      return transaction(db,async tx=>{
      const workspaceId=id.parse(a.workspaceId),row=await workspaceAccess(tx,userId,workspaceId,true);
      if(row.role!=='admin' || row.kind==='personal')throw new ApiError(403,'Only a team administrator may delete a workspace');
      const {assertWorkspaceCanDelete}=await import('./billing');await assertWorkspaceCanDelete(tx,workspaceId);
      await tx.query('DELETE FROM sv_workspaces WHERE id=$1',[workspaceId]);return null;
    });}
    case 'workspaceInvitations.listMine':return (await db.query(`SELECT i.id AS "_id",i.workspace_id AS "workspaceId",w.name AS "workspaceName",i.role,u.name AS "invitedByName",extract(epoch FROM i.expires_at)*1000 AS "expiresAt" FROM sv_workspace_invitations i JOIN sv_workspaces w ON w.id=i.workspace_id JOIN sv_auth_user me ON lower(me.email)=i.email AND me.id=$1 AND me."emailVerified"=true LEFT JOIN sv_auth_user u ON u.id=i.invited_by WHERE i.expires_at>now()`,[userId])).rows;
    case 'workspaceInvitations.listForWorkspace': {
      const workspaceId=id.parse(a.workspaceId),row=await workspaceAccess(db,userId,workspaceId);if(row.role!=='admin')throw new ApiError(403,'Administrator access required');
      return (await db.query(`SELECT i.id AS "_id",i.workspace_id AS "workspaceId",i.email,i.role,extract(epoch FROM i.expires_at)*1000 AS "expiresAt",u.name AS "invitedByName" FROM sv_workspace_invitations i LEFT JOIN sv_auth_user u ON u.id=i.invited_by WHERE i.workspace_id=$1 AND i.expires_at>now()`,[workspaceId])).rows;
    }
    case 'workspaceInvitations.accept':case 'workspaceInvitations.decline': {
      const result=await service.respond(userId,id.parse(a.invitationId),{accept:operation.endsWith('accept')});return result.accepted?result.workspaceId:null;
    }
    case 'workspaceInvitations.revoke':return transaction(db,async tx=>{
      const invite=(await tx.query('SELECT workspace_id FROM sv_workspace_invitations WHERE id=$1',[id.parse(a.invitationId)])).rows[0];if(!invite)return null;
      const row=await workspaceAccess(tx,userId,invite.workspace_id,true);if(row.role!=='admin')throw new ApiError(403,'Administrator access required');
      await tx.query('DELETE FROM sv_workspace_invitations WHERE id=$1',[a.invitationId]);return null;
    });
    case 'documents.create':return (await documentService(db).create(userId,{title:a.title??'Untitled document',workspaceId:a.workspaceId})).id;
    case 'documents.list':return (await db.query(`SELECT d.id AS "_id",d.title,d.content::text AS "contentJson",coalesce(d.workspace_id,p.workspace_id) AS "workspaceId",extract(epoch FROM d.updated_at)*1000 AS "updatedAt" FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=$1 WHERE d.archived=false ORDER BY d.updated_at DESC LIMIT 500`,[userId])).rows;
    default:throw new ApiError(404,'Unknown workspace operation');
  }
}

/** SQL nullable optional columns use the same JSON contract as other APIs. */
export function normalizeWorkspaceResult(value:unknown):unknown {
  if(Array.isArray(value))return value.map(normalizeWorkspaceResult);
  if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key,val])=>val!==null || !['slug','emailDomain','organizationId','description','dueDate','templateDocumentId','submittedAt','documentId','image'].includes(key)).map(([key,val])=>[key,['createdAt','_creationTime','expiresAt','submittedAt','updatedAt','dueDate'].includes(key)&&val!==null?Number(val):normalizeWorkspaceResult(val)]));
  return value;
}
