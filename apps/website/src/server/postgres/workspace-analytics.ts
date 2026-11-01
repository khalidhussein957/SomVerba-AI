import type {Pool} from 'pg';
import {workspaceAccess} from './workspaces';
import {organizationAccess} from './institutions';
import {ApiError} from './db';
type Activity={userId:string;name:string|null;email:string|null;role:string;docsAuthored:number;aiRequests:number;aiRequestsSmall:number;aiRequestsLarge:number;commentsPosted:number;mentionsReceived:number};
async function activity(db:Pool,workspaceIds:string[],userIds:string[]) {
  if(!workspaceIds.length || !userIds.length)return [] as Activity[];
  return (await db.query<Activity>(`WITH events AS (
    SELECT d.created_by AS user_id,1 AS docs,0 AS ai,0 AS small,0 AS large,0 AS comments,0 AS mentions FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id WHERE coalesce(d.workspace_id,p.workspace_id)=ANY($1) AND d.created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL SELECT r.user_id,0,1,CASE WHEN r.tier='small' THEN 1 ELSE 0 END,CASE WHEN r.tier='large' THEN 1 ELSE 0 END,0,0 FROM sv_ai_requests r WHERE r.workspace_id=ANY($1) AND r.created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL SELECT t.author_id,0,0,0,0,1,0 FROM sv_comment_threads t JOIN sv_documents d ON d.id=t.document_id LEFT JOIN sv_projects p ON p.id=d.project_id WHERE coalesce(d.workspace_id,p.workspace_id)=ANY($1) AND t.created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL SELECT n.user_id,0,0,0,0,0,1 FROM sv_notifications n JOIN sv_documents d ON d.id=n.document_id LEFT JOIN sv_projects p ON p.id=d.project_id WHERE coalesce(d.workspace_id,p.workspace_id)=ANY($1) AND n.kind IN ('mention','document-mention') AND n.created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL SELECT n.user_id,0,0,0,0,0,1 FROM sv_document_mentions n JOIN sv_documents d ON d.id=n.document_id LEFT JOIN sv_projects p ON p.id=d.project_id WHERE coalesce(d.workspace_id,p.workspace_id)=ANY($1) AND n.created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) SELECT u.id AS "userId",u.name,u.email,'' AS role,coalesce(sum(e.docs),0)::int AS "docsAuthored",coalesce(sum(e.ai),0)::int AS "aiRequests",coalesce(sum(e.small),0)::int AS "aiRequestsSmall",coalesce(sum(e.large),0)::int AS "aiRequestsLarge",coalesce(sum(e.comments),0)::int AS "commentsPosted",coalesce(sum(e.mentions),0)::int AS "mentionsReceived" FROM sv_auth_user u LEFT JOIN events e ON e.user_id=u.id WHERE u.id=ANY($2) GROUP BY u.id ORDER BY u.name`,[workspaceIds,userIds])).rows;
}
function totals(rows:Activity[]){return rows.reduce((sum,row)=>({docsAuthored:sum.docsAuthored+row.docsAuthored,aiRequests:sum.aiRequests+row.aiRequests,commentsPosted:sum.commentsPosted+row.commentsPosted,mentionsReceived:sum.mentionsReceived+row.mentionsReceived}),{docsAuthored:0,aiRequests:0,commentsPosted:0,mentionsReceived:0});}
export async function teamAnalytics(db:Pool,userId:string,workspaceId:string) {
  const access=await workspaceAccess(db,userId,workspaceId);if(access.role!=='admin')throw new ApiError(403,'Administrator access required');
  const members=(await db.query<{user_id:string;role:string}>('SELECT user_id,role FROM sv_memberships WHERE workspace_id=$1',[workspaceId])).rows;
  const rows=(await activity(db,[workspaceId],members.map(m=>m.user_id))).map(row=>({...row,role:members.find(m=>m.user_id===row.userId)!.role}));
  return {monthKey:new Date().toISOString().slice(0,7),rows,totals:totals(rows)};
}
export async function institutionAnalytics(db:Pool,userId:string,organizationId:string) {
  await organizationAccess(db,userId,organizationId,'faculty');
  const workspaces=(await db.query<{id:string}>('SELECT id FROM sv_workspaces WHERE organization_id=$1',[organizationId])).rows;
  const members=(await db.query<{user_id:string}>(`SELECT user_id FROM sv_org_memberships WHERE organization_id=$1 UNION SELECT user_id FROM sv_memberships WHERE workspace_id IN (SELECT id FROM sv_workspaces WHERE organization_id=$1)`,[organizationId])).rows;
  const rows=await activity(db,workspaces.map(w=>w.id),members.map(m=>m.user_id));
  const assignments=(await db.query(`SELECT a.id AS "_id",a.title,u.name AS "ownerName",a.due_date::float8 AS "dueDate",count(s.id)::int AS "studentCount",count(s.id) FILTER(WHERE s.status='submitted')::int AS "submittedCount",count(s.id) FILTER(WHERE s.status='graded')::int AS "gradedCount",coalesce(a.due_date<extract(epoch FROM now())*1000 AND count(s.id) FILTER(WHERE s.status NOT IN ('submitted','graded'))>0,false) AS overdue FROM sv_assignments a JOIN sv_auth_user u ON u.id=a.owner_user_id LEFT JOIN sv_student_assignments s ON s.assignment_id=a.id WHERE a.organization_id=$1 GROUP BY a.id,u.name ORDER BY a.created_at DESC`,[organizationId])).rows;
  return {monthKey:new Date().toISOString().slice(0,7),workspaceCount:workspaces.length,memberCount:members.length,totals:totals(rows),perMember:rows,assignments};
}
