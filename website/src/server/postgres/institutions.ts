import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {documentAccess} from './documents';

const roles=['student','faculty','supervisor','orgAdmin'] as const;
const role=z.enum(roles),id=z.string().min(1).max(200),email=z.email().transform(s=>s.trim().toLowerCase());
const name=z.string().trim().min(1).max(80);
const domain=z.string().trim().toLowerCase().regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/);
export async function organizationAccess(tx:Pool|PoolClient,userId:string,orgId:string,minimum:typeof roles[number]='student',write=false) {
  if(write)await tx.query('SELECT id FROM sv_organizations WHERE id=$1 FOR UPDATE',[orgId]);
  const row=(await tx.query(`SELECT o.*,m.role FROM sv_organizations o JOIN sv_org_memberships m ON m.organization_id=o.id AND m.user_id=$2 WHERE o.id=$1`,[orgId,userId])).rows[0];
  if(!row)throw new ApiError(404,'Organization not found');
  if(roles.indexOf(row.role)<roles.indexOf(minimum))throw new ApiError(403,`${minimum} access required`);
  return row;
}
async function owner(tx:PoolClient,userId:string,assignmentId:string) {
  let assignment=(await tx.query('SELECT * FROM sv_assignments WHERE id=$1',[assignmentId])).rows[0];
  if(!assignment)throw new ApiError(404,'Assignment not found');
  const org=await organizationAccess(tx,userId,assignment.organization_id,'faculty',true);
  assignment=(await tx.query('SELECT * FROM sv_assignments WHERE id=$1',[assignmentId])).rows[0];
  if(!assignment)throw new ApiError(404,'Assignment not found');
  if(org.role!=='orgAdmin' && assignment.owner_user_id!==userId)throw new ApiError(403,'Only the assignment owner or an organization administrator may do this');
  return {assignment,org};
}
async function keepAdmin(tx:PoolClient,orgId:string,userId:string,next:string|null) {
  const prior=(await tx.query('SELECT role FROM sv_org_memberships WHERE organization_id=$1 AND user_id=$2',[orgId,userId])).rows[0];
  if(prior?.role==='orgAdmin' && next!=='orgAdmin') {
    const count=(await tx.query("SELECT count(*)::int AS n FROM sv_org_memberships WHERE organization_id=$1 AND role='orgAdmin'",[orgId])).rows[0].n;
    if(count<=1)throw new ApiError(409,'Keep at least one organization administrator');
  }
}
async function invite(tx:PoolClient,actor:string,orgId:string,address:string,memberRole:string,assignmentId?:string) {
  return (await tx.query(`INSERT INTO sv_org_invitations(id,organization_id,email,role,invited_by,assignment_id) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(organization_id,email,(coalesce(assignment_id,''))) DO UPDATE SET role=EXCLUDED.role,invited_by=EXCLUDED.invited_by,expires_at=now()+interval '7 days' RETURNING id`,[crypto.randomUUID(),orgId,address,memberRole,actor,assignmentId??null])).rows[0].id as string;
}
async function enroll(tx:PoolClient,assignmentId:string,studentId:string) {
  const assignment=(await tx.query('SELECT * FROM sv_assignments WHERE id=$1',[assignmentId])).rows[0];
  if(!assignment)throw new ApiError(404,'Assignment not found');
  const old=(await tx.query('SELECT * FROM sv_student_assignments WHERE assignment_id=$1 AND student_user_id=$2',[assignmentId,studentId])).rows[0];
  if(old)return {studentAssignmentId:old.id,workspaceId:old.workspace_id,documentId:old.document_id,created:false};
  let template=null;
  if(assignment.template_document_id) {
    const source=(await tx.query(`SELECT d.content FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id
      JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=$2
      WHERE d.id=$1 AND NOT d.archived AND NOT coalesce(p.archived,false)`,[assignment.template_document_id,assignment.owner_user_id])).rows[0];
    if(!source)throw new ApiError(409,'The assignment template is no longer accessible to its owner');
    template=source.content;
  }
  const workspaceId=crypto.randomUUID(),documentId=crypto.randomUUID(),studentAssignmentId=crypto.randomUUID();
  const student=(await tx.query('SELECT name FROM sv_auth_user WHERE id=$1',[studentId])).rows[0];
  await tx.query("INSERT INTO sv_workspaces(id,name,kind,owner_id,organization_id) VALUES($1,$2,'team',$3,$4)",[workspaceId,`${assignment.title} — ${student.name}`.slice(0,80),studentId,assignment.organization_id]);
  await tx.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,$2,'editor')",[workspaceId,studentId]);
  await tx.query("INSERT INTO sv_documents(id,workspace_id,title,content,created_by) VALUES($1,$2,$3,$4,$5)",[documentId,workspaceId,assignment.title,template??{type:'doc',content:[{type:'paragraph'}]},studentId]);
  await tx.query('INSERT INTO sv_student_assignments(id,assignment_id,student_user_id,workspace_id,document_id) VALUES($1,$2,$3,$4,$5)',[studentAssignmentId,assignmentId,studentId,workspaceId,documentId]);
  return {studentAssignmentId,workspaceId,documentId,created:true};
}
export async function institutionOperation(db:Pool,userId:string,operation:string,raw:unknown) {
  const a=z.record(z.string(),z.unknown()).parse(raw);
  return transaction(db,async tx=>{
    switch(operation) {
      case 'organizations.listMine':return (await tx.query(`SELECT o.id AS "_id",extract(epoch FROM o.created_at)*1000 AS "_creationTime",o.name,o.slug,o.email_domain AS "emailDomain",o.system_prompt AS "systemPrompt",o.created_by AS "createdBy",m.role,
        (SELECT count(*)::int FROM sv_org_memberships WHERE organization_id=o.id) AS "memberCount",(SELECT count(*)::int FROM sv_workspaces WHERE organization_id=o.id) AS "workspaceCount"
        FROM sv_organizations o JOIN sv_org_memberships m ON m.organization_id=o.id AND m.user_id=$1 ORDER BY o.name`,[userId])).rows;
      case 'organizations.createOrganization': {
        const orgId=crypto.randomUUID();const slug=a.slug?z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).parse(a.slug):null;
        await tx.query('INSERT INTO sv_organizations(id,name,slug,email_domain,created_by) VALUES($1,$2,$3,$4,$5)',[orgId,name.parse(a.name),slug,a.emailDomain?domain.parse(a.emailDomain):null,userId]);
        await tx.query("INSERT INTO sv_org_memberships(organization_id,user_id,role) VALUES($1,$2,'orgAdmin')",[orgId,userId]);return orgId;
      }
      case 'organizations.listMembers': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId));
        return (await tx.query(`SELECT m.user_id AS "_id",m.user_id AS "userId",0 AS "_creationTime",m.role,u.name,CASE WHEN $2 THEN u.email ELSE NULL END AS email FROM sv_org_memberships m JOIN sv_auth_user u ON u.id=m.user_id WHERE m.organization_id=$1 ORDER BY u.name`,[org.id,org.role!=='student'])).rows;
      }
      case 'organizations.listWorkspaces': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'faculty');
        return (await tx.query(`SELECT w.id AS "_id",extract(epoch FROM w.created_at)*1000 AS "_creationTime",w.name,w.kind='personal' AS personal,u.name AS "ownerName" FROM sv_workspaces w LEFT JOIN sv_auth_user u ON u.id=w.owner_id WHERE w.organization_id=$1 ORDER BY w.name`,[org.id])).rows;
      }
      case 'organizations.updateOrganization': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'orgAdmin',true);
        const nextName=a.name===undefined?org.name:name.parse(a.name);
        const nextDomain=a.emailDomain===undefined?org.email_domain:a.emailDomain?domain.parse(a.emailDomain):null;
        const prompt=a.systemPrompt===undefined?org.system_prompt:z.string().max(2000).parse(a.systemPrompt);
        const slug=a.slug===undefined?org.slug:a.slug?z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).parse(a.slug):null;
        await tx.query('UPDATE sv_organizations SET name=$2,email_domain=$3,system_prompt=$4,slug=$5 WHERE id=$1',[org.id,nextName,nextDomain,prompt,slug]);return null;
      }
      case 'organizations.inviteMember': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'orgAdmin',true),address=email.parse(a.email),next=role.parse(a.role);
        const existing=(await tx.query('SELECT u.id FROM sv_auth_user u JOIN sv_org_memberships m ON m.user_id=u.id AND m.organization_id=$2 WHERE lower(u.email)=$1',[address,org.id])).rows[0];
        if(existing){await keepAdmin(tx,org.id,existing.id,next);await tx.query('UPDATE sv_org_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2',[org.id,existing.id,next]);return {membershipId:existing.id,updated:true};}
        return {invitationId:await invite(tx,userId,org.id,address,next),updated:false};
      }
      case 'organizations.setMemberRole':case 'organizations.removeMember': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'orgAdmin',true),memberId=id.parse(a.userId),next=operation.endsWith('removeMember')?null:role.parse(a.role);
        await keepAdmin(tx,org.id,memberId,next);
        if(next)await tx.query('UPDATE sv_org_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2',[org.id,memberId,next]);
        else {
          await tx.query('DELETE FROM sv_org_memberships WHERE organization_id=$1 AND user_id=$2',[org.id,memberId]);
        }return null;
      }
      case 'organizations.attachWorkspace':case 'organizations.detachWorkspace': {
        const workspaceId=id.parse(a.workspaceId);
        const orgId=operation==='organizations.detachWorkspace'?(await tx.query('SELECT organization_id FROM sv_workspaces WHERE id=$1',[workspaceId])).rows[0]?.organization_id:a.organizationId;
        if(!orgId)throw new ApiError(404,'Organization not found');
        const org=await organizationAccess(tx,userId,id.parse(orgId),'orgAdmin',true);
        const workspace=(await tx.query('SELECT w.*,m.role FROM sv_workspaces w LEFT JOIN sv_memberships m ON m.workspace_id=w.id AND m.user_id=$2 WHERE w.id=$1 FOR UPDATE OF w',[workspaceId,userId])).rows[0];
        if(!workspace || workspace.kind==='personal')throw new ApiError(400,'Choose a team workspace');
        if(operation.endsWith('attachWorkspace')) {
          if(workspace.role!=='admin')throw new ApiError(403,'Direct workspace administrator access required');
          if(workspace.organization_id && workspace.organization_id!==org.id)throw new ApiError(409,'Workspace belongs to another organization');
        } else if(workspace.organization_id!==org.id)throw new ApiError(404,'Workspace not found in organization');
        if((await tx.query('SELECT id FROM sv_student_assignments WHERE workspace_id=$1',[workspaceId])).rowCount)throw new ApiError(409,'Remove the assignment linkage before detaching its workspace');
        await tx.query('UPDATE sv_workspaces SET organization_id=$2 WHERE id=$1',[workspaceId,operation.endsWith('attachWorkspace')?org.id:null]);return null;
      }
      case 'organizations.deleteOrganization': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'orgAdmin',true);
        await tx.query('DELETE FROM sv_organizations WHERE id=$1',[org.id]);return null;
      }
      case 'organizations.listMyInvitations':return (await tx.query(`SELECT i.id AS "_id",i.organization_id AS "organizationId",o.name AS "organizationName",i.role,a.title AS "assignmentTitle",u.name AS "invitedByName",extract(epoch FROM i.expires_at)*1000 AS "expiresAt"
        FROM sv_org_invitations i JOIN sv_organizations o ON o.id=i.organization_id JOIN sv_auth_user recipient ON lower(recipient.email)=i.email AND recipient.id=$1 AND recipient."emailVerified"=true LEFT JOIN sv_auth_user u ON u.id=i.invited_by LEFT JOIN sv_assignments a ON a.id=i.assignment_id WHERE i.expires_at>now()`,[userId])).rows;
      case 'organizations.listInvitations': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'orgAdmin');
        return (await tx.query(`SELECT i.id AS "_id",i.email,i.role,extract(epoch FROM i.expires_at)*1000 AS "expiresAt",u.name AS "invitedByName",a.title AS "assignmentTitle" FROM sv_org_invitations i LEFT JOIN sv_auth_user u ON u.id=i.invited_by LEFT JOIN sv_assignments a ON a.id=i.assignment_id WHERE i.organization_id=$1 AND i.expires_at>now()`,[org.id])).rows;
      }
      case 'organizations.revokeInvitation':case 'organizations.acceptInvitation':case 'organizations.declineInvitation': {
        let workspaceId:string|undefined;
        const invitation=(await tx.query('SELECT * FROM sv_org_invitations WHERE id=$1',[id.parse(a.invitationId)])).rows[0];
        if(!invitation)throw new ApiError(404,'Invitation not found');
        if(operation.endsWith('revokeInvitation'))await organizationAccess(tx,userId,invitation.organization_id,'orgAdmin',true);
        else {
          await tx.query('SELECT id FROM sv_organizations WHERE id=$1 FOR UPDATE',[invitation.organization_id]);
          const fresh=(await tx.query('SELECT * FROM sv_org_invitations WHERE id=$1 AND expires_at>now() FOR UPDATE',[invitation.id])).rows[0];
          const me=(await tx.query('SELECT email,"emailVerified" FROM sv_auth_user WHERE id=$1',[userId])).rows[0];
          if(!fresh || !me?.emailVerified || me.email.toLowerCase()!==fresh.email)throw new ApiError(404,'Invitation not found or expired');
          if(operation.endsWith('acceptInvitation')) {
            await tx.query('INSERT INTO sv_org_memberships(organization_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[fresh.organization_id,userId,fresh.role]);
            if(fresh.assignment_id)workspaceId=(await enroll(tx,fresh.assignment_id,userId)).workspaceId;
          }
        }
        await tx.query('DELETE FROM sv_org_invitations WHERE id=$1',[invitation.id]);return operation.endsWith('acceptInvitation')?{organizationId:invitation.organization_id,workspaceId}:null;
      }
      case 'assignments.createAssignment': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'faculty',true);
        if(a.templateDocumentId)await documentAccess(tx,userId,id.parse(a.templateDocumentId));
        const assignmentId=crypto.randomUUID();await tx.query('INSERT INTO sv_assignments(id,organization_id,owner_user_id,title,description,due_date,template_document_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[assignmentId,org.id,userId,name.parse(a.title),a.description===undefined?null:z.string().max(8000).parse(a.description),a.dueDate===undefined?null:z.number().int().nonnegative().parse(a.dueDate),a.templateDocumentId??null]);return assignmentId;
      }
      case 'assignments.listForOrganization': {
        const org=await organizationAccess(tx,userId,id.parse(a.organizationId),'faculty');
        return (await tx.query(`SELECT a.id AS "_id",a.organization_id AS "organizationId",a.owner_user_id AS "ownerUserId",u.name AS "ownerName",a.title,a.description,a.due_date::float8 AS "dueDate",a.template_document_id AS "templateDocumentId",extract(epoch FROM a.created_at)*1000 AS "createdAt",extract(epoch FROM a.created_at)*1000 AS "_creationTime",(SELECT count(*)::int FROM sv_student_assignments WHERE assignment_id=a.id) AS "studentCount" FROM sv_assignments a JOIN sv_auth_user u ON u.id=a.owner_user_id WHERE a.organization_id=$1 ORDER BY a.created_at DESC`,[org.id])).rows;
      }
      case 'assignments.listMine':return (await tx.query(`SELECT s.id AS "_id",s.assignment_id AS "assignmentId",a.organization_id AS "organizationId",a.title,a.description,a.due_date::float8 AS "dueDate",s.workspace_id AS "workspaceId",s.document_id AS "documentId",s.status,extract(epoch FROM s.submitted_at)*1000 AS "submittedAt" FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id WHERE s.student_user_id=$1 AND ($2::text IS NULL OR a.organization_id=$2)`,[userId,a.organizationId??null])).rows;
      case 'assignments.listStudentsForAssignment': {
        const {assignment}=await owner(tx,userId,id.parse(a.assignmentId));
        return (await tx.query(`SELECT s.id AS "_id",0 AS "_creationTime",s.assignment_id AS "assignmentId",s.student_user_id AS "studentUserId",u.name AS "studentName",u.email AS "studentEmail",s.workspace_id AS "workspaceId",s.document_id AS "documentId",s.status,extract(epoch FROM s.submitted_at)*1000 AS "submittedAt" FROM sv_student_assignments s JOIN sv_auth_user u ON u.id=s.student_user_id WHERE s.assignment_id=$1 ORDER BY u.name`,[assignment.id])).rows;
      }
      case 'assignments.addStudent': {
        const {assignment,org}=await owner(tx,userId,id.parse(a.assignmentId));const address=email.parse(a.email);
        if(org.email_domain && !address.endsWith(`@${org.email_domain}`) && org.role!=='orgAdmin')throw new ApiError(403,'Student email must belong to the organization domain');
        const student=(await tx.query('SELECT u.id FROM sv_auth_user u JOIN sv_org_memberships m ON m.user_id=u.id AND m.organization_id=$2 WHERE lower(u.email)=$1 AND u."emailVerified"=true',[address,org.id])).rows[0];
        if(student)return enroll(tx,assignment.id,student.id);
        // Reject an unusable template before inviting someone to a broken enrollment.
        // Acceptance rechecks the same owner's access when copying the document.
        if(assignment.template_document_id)await documentAccess(tx,assignment.owner_user_id,assignment.template_document_id);
        return {invitationId:await invite(tx,userId,org.id,address,'student',assignment.id),created:false};
      }
      case 'assignments.removeStudent': {
        const row=(await tx.query('SELECT * FROM sv_student_assignments WHERE id=$1',[id.parse(a.studentAssignmentId)])).rows[0];
        if(!row)throw new ApiError(404,'Assignment linkage not found');await owner(tx,userId,row.assignment_id);
        await tx.query('DELETE FROM sv_student_assignments WHERE id=$1',[row.id]);return null;
      }
      case 'assignments.updateStatus': {
        let row=(await tx.query('SELECT s.*,a.owner_user_id,a.organization_id FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id WHERE s.id=$1',[id.parse(a.studentAssignmentId)])).rows[0];
        if(!row)throw new ApiError(404,'Assignment linkage not found');const org=await organizationAccess(tx,userId,row.organization_id,'student',true);
        row=(await tx.query('SELECT s.*,a.owner_user_id,a.organization_id FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id WHERE s.id=$1',[row.id])).rows[0];
        if(!row)throw new ApiError(404,'Assignment linkage not found');
        const status=z.enum(['assigned','in-progress','submitted','graded']).parse(a.status),isOwner=row.owner_user_id===userId || org.role==='orgAdmin';
        if((status==='graded' || row.status==='graded')?!isOwner:row.student_user_id!==userId)throw new ApiError(403,'Only the student may submit; only the assignment owner may grade or reopen a grade');
        await tx.query(`UPDATE sv_student_assignments SET status=$2,submitted_at=CASE WHEN $2='submitted' THEN coalesce(submitted_at,now()) WHEN $2 IN ('assigned','in-progress') THEN NULL ELSE submitted_at END WHERE id=$1`,[row.id,status]);return null;
      }
      case 'assignments.deleteAssignment': {
        const {assignment}=await owner(tx,userId,id.parse(a.assignmentId));await tx.query('DELETE FROM sv_assignments WHERE id=$1',[assignment.id]);return null;
      }
      default:throw new ApiError(404,'Unknown organization operation');
    }
  });
}
