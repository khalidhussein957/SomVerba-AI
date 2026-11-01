import {serverEnvironment} from '../../../../../shared/server-environment';
import {createHash,timingSafeEqual} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {expirePending} from './ai';
import {cleanupFiles} from './file-maintenance';

export function authorizeMaintenance(header:string|null,secret=serverEnvironment().NEON_MAINTENANCE_SECRET){
 if(!secret||secret.length<32)throw new ApiError(503,'Maintenance is not configured');
 const supplied=header?.startsWith('Bearer ')?header.slice(7):'';
 const digest=(value:string)=>createHash('sha256').update(value).digest();
 if(!timingSafeEqual(digest(supplied),digest(secret)))throw new ApiError(401,'Unauthorized');
}
function containsClaim(value:unknown,id:string):boolean{
 if(!value||typeof value!=='object')return false;
 const node=value as {type?:string;attrs?:{claimId?:string};content?:unknown[];marks?:unknown[]};
 return node.type==='claim'&&node.attrs?.claimId===id||!!node.marks?.some(mark=>containsClaim(mark,id))||!!node.content?.some(child=>containsClaim(child,id));
}
export async function runMaintenance(db:Pool,batchSize=100){
 const limit=z.number().int().min(1).max(500).parse(batchSize),counts:Record<string,number>={},errors:Record<string,string>={};
 // Fixed internal identifiers only; each statement is one atomic bounded batch.
 const jobs=[['workspaceInvitations','sv_workspace_invitations','expires_at<now()'],['organizationInvitations','sv_org_invitations','expires_at<now()'],['extensionCodes','sv_extension_codes','expires_at<now()'],['extensionTokens','sv_extension_tokens','expires_at<now()'],['notifications','sv_notifications',"created_at<now()-interval '90 days'"],['documentMentions','sv_document_mentions',"created_at<now()-interval '90 days'"],['cursors','sv_document_cursors',"updated_at<now()-interval '1 day'"]] as const;
 for(const [name,table,condition] of jobs)counts[name]=(await db.query(`WITH candidates AS (SELECT ctid FROM ${table} WHERE ${condition} LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM ${table} WHERE ctid IN (SELECT ctid FROM candidates)`,[limit])).rowCount??0;
 counts.creditOrders=(await db.query("WITH candidates AS (SELECT id FROM sv_credit_orders WHERE status='pending' AND created_at<now()-interval '1 day' LIMIT $1 FOR UPDATE SKIP LOCKED) UPDATE sv_credit_orders SET status='expired' WHERE id IN (SELECT id FROM candidates)",[limit])).rowCount??0;
 const requests=(await db.query("SELECT user_id,count(*)::int AS n FROM (SELECT user_id FROM sv_ai_requests WHERE status='pending' AND expires_at<now() ORDER BY expires_at,id LIMIT $1) r GROUP BY user_id ORDER BY user_id",[limit])).rows;
 counts.aiRefunds=0;for(const row of requests)counts.aiRefunds+=await expirePending(db,row.user_id,row.n);
 counts.claims=await transaction(db,async tx=>{
  if(!(await tx.query("SELECT pg_try_advisory_xact_lock(70192414) AS locked")).rows[0].locked)return 0;
  await tx.query("INSERT INTO sv_maintenance_cursors(job) VALUES('claims') ON CONFLICT DO NOTHING");
  const cursor=(await tx.query("SELECT last_id FROM sv_maintenance_cursors WHERE job='claims' FOR UPDATE")).rows[0].last_id;
  const rows=(await tx.query('SELECT id,document_id FROM sv_claims WHERE ($1::text IS NULL OR id>$1) ORDER BY id LIMIT $2',[cursor,limit])).rows;
  counts.claimsScanned=rows.length;
  let deleted=0;
  for(const row of rows){
   const doc=(await tx.query('SELECT content FROM sv_documents WHERE id=$1 FOR UPDATE',[row.document_id])).rows[0];
   const claim=(await tx.query('SELECT orphaned_at,created_at FROM sv_claims WHERE id=$1 FOR UPDATE',[row.id])).rows[0];if(!claim)continue;
   if(containsClaim(doc?.content,row.id))await tx.query('UPDATE sv_claims SET orphaned_at=NULL WHERE id=$1',[row.id]);
   else if(!claim.orphaned_at)await tx.query('UPDATE sv_claims SET orphaned_at=now() WHERE id=$1',[row.id]);
   else deleted+=(await tx.query("DELETE FROM sv_claims WHERE id=$1 AND orphaned_at<now()-interval '1 day' AND created_at<now()-interval '1 day'",[row.id])).rowCount??0;
  }
  await tx.query("UPDATE sv_maintenance_cursors SET last_id=$1 WHERE job='claims'",[rows.length===limit?rows.at(-1)!.id:null]);return deleted;
 });
 // Run remote storage last so even slow R2 requests cannot delay core expiry/refunds.
 try {counts.files=await cleanupFiles(db,limit);}
 catch {errors.files='File cleanup failed; queued objects will be retried';console.error('Scheduled file cleanup failed; core maintenance completed');}
 return {counts,errors,batchSize:limit,morePossible:Object.keys(errors).length>0||Object.values(counts).some(count=>count>=limit)};
}
