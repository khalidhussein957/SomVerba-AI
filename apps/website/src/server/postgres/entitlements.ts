import {serverEnvironment} from '../../../../../shared/server-environment';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {SEED_PLANS} from '../../../../../shared/plans';
import {ApiError} from './db';
import {workspaceAccess} from './workspaces';
export const planSchema=z.object({key:z.string().min(1).max(80),displayName:z.string().min(1).max(100),monthlyQuotaSmall:z.number().int().nonnegative(),monthlyQuotaLarge:z.number().int().nonnegative(),maxInputChars:z.number().int().min(1).max(200000),smallThresholdChars:z.number().int().min(1),smallModel:z.string().min(1).max(200),largeModel:z.string().min(1).max(200),allowedIntents:z.array(z.string().max(80)).max(100),maxDocuments:z.number().int().nonnegative().optional(),maxFileStorageMb:z.number().int().nonnegative().optional(),monthlyResearchQueries:z.number().int().nonnegative().optional(),priceMonthlyCents:z.number().int().nonnegative().optional(),priceYearlyCents:z.number().int().nonnegative().optional(),snapPriceIdMonthly:z.string().max(200).optional(),snapPriceIdYearly:z.string().max(200).optional(),snapSeatPriceIdMonthly:z.string().max(200).optional(),snapSeatPriceIdYearly:z.string().max(200).optional(),includedSeats:z.number().int().min(1).optional(),perSeatMonthlyCents:z.number().int().nonnegative().optional(),perSeatYearlyCents:z.number().int().nonnegative().optional(),isTeamPlan:z.boolean().optional(),featureModels:z.record(z.string(),z.string().max(200)).optional()}).strict();
export type Plan=z.infer<typeof planSchema>;
export type BillingAccount={id:string;user_id:string|null;workspace_id:string|null;plan_key:string;customer_id:string|null;subscription_id:string|null;status:string|null;interval:'month'|'year'|null;current_period_end:Date|null;cancel_at_period_end:boolean;credits:number;latest_invoice_url:string|null;last_event_at:Date|null};
export const monthKey=()=>new Date().toISOString().slice(0,7);
export const effectivePlanKey=(account:BillingAccount)=>account.status==='active'||account.status==='trialing'||(account.status==='prepaid'&&!!account.current_period_end&&account.current_period_end.getTime()>Date.now())||(!account.status&&!account.subscription_id)?account.plan_key:'free';
export async function seedPlans(db:Pool|PoolClient) {
  for(const plan of SEED_PLANS)await db.query('INSERT INTO sv_plans(key,config) VALUES($1,$2) ON CONFLICT DO NOTHING',[plan.key,plan]);
  for(const [key,credits,cents] of [['credits_100',100,200],['credits_500',500,800],['credits_1000',1000,1500]])await db.query('INSERT INTO sv_credit_packs(key,credits,price_cents) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[key,credits,cents]);
}
export async function billingAccount(db:Pool|PoolClient,userId:string,workspaceId?:string,admin=false,lock=false):Promise<BillingAccount> {
  if(!(await db.query(`SELECT id FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true ${lock?'FOR SHARE':''}`,[userId])).rowCount)throw new ApiError(401,'Sign in with a verified account');
  if(workspaceId){const access=await workspaceAccess(db,userId,workspaceId,lock);if(admin&&access.role!=='admin')throw new ApiError(403,'Workspace administrator access required');}
  const id=workspaceId?`workspace:${workspaceId}`:`user:${userId}`;
  await db.query('INSERT INTO sv_billing_accounts(id,user_id,workspace_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[id,workspaceId?null:userId,workspaceId??null]);
  return (await db.query<BillingAccount>(`SELECT * FROM sv_billing_accounts WHERE id=$1 ${lock?'FOR UPDATE':''}`,[id])).rows[0];
}
export async function loadPlan(db:Pool|PoolClient,account:BillingAccount):Promise<Plan> {
  await seedPlans(db);
  const key=effectivePlanKey(account);
  const row=(await db.query('SELECT config FROM sv_plans WHERE key=$1',[key])).rows[0];
  if(!row)throw new ApiError(503,'Account plan is unavailable');
  return planSchema.parse(row.config);
}
export async function adminAccess(db:Pool|PoolClient,userId:string) {
  const emails=(serverEnvironment().NEON_ADMIN_EMAILS??'').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  const row=(await db.query('SELECT email,"emailVerified" FROM sv_auth_user WHERE id=$1',[userId])).rows[0];
  if(!row?.emailVerified)return false;
  return emails.includes(row.email.toLowerCase()) || !!(await db.query('SELECT 1 FROM sv_user_admins WHERE user_id=$1',[userId])).rowCount;
}
export async function requireAdmin(db:Pool|PoolClient,userId:string){if(!await adminAccess(db,userId))throw new ApiError(403,'Administrator access required');}

/** Call inside the same transaction as the document INSERT. Shared documents
 * count against their author, preserving the original personal resource cap.
 * Acquire this user/account lock before workspace or project locks, matching
 * uploads and account deletion's user-before-workspace ordering. */
export async function assertDocumentQuota(tx:PoolClient,userId:string){
  const account=await billingAccount(tx,userId,undefined,false,true),plan=await loadPlan(tx,account);
  if(plan.maxDocuments===undefined)return;
  const count=(await tx.query('SELECT count(*)::int AS n FROM sv_documents WHERE created_by=$1',[userId])).rows[0].n;
  if(count>=plan.maxDocuments)throw new ApiError(409,`Document limit reached (${plan.maxDocuments} on ${plan.displayName}). Upgrade to add more.`);
}
export async function assertFileStorageQuota(tx:PoolClient,userId:string,additionalBytes:number,replacingImportId?:string){
  z.number().int().nonnegative().parse(additionalBytes);
  const account=await billingAccount(tx,userId,undefined,false,true),plan=await loadPlan(tx,account);
  if(plan.maxFileStorageMb===undefined)return;
  // A temporary DOCX and its extracted images share one reservation: the larger
  // of the original size and the images' total. The account lock serializes uploads.
  const used=Number((await tx.query(`SELECT coalesce(sum(greatest(original,images)),0) AS bytes FROM (
   SELECT max(CASE WHEN import_parent_id IS NULL THEN coalesce(byte_size,octet_length(bytes),0) ELSE 0 END) AS original,
   sum(CASE WHEN import_parent_id IS NOT NULL THEN coalesce(byte_size,octet_length(bytes),0) ELSE 0 END) AS images
   FROM sv_editor_uploads WHERE user_id=$1 GROUP BY coalesce(import_parent_id,id)
  ) reservations`,[userId])).rows[0].bytes);
  let credit=0;
  if(replacingImportId){
   const parent=(await tx.query(`SELECT coalesce(f.byte_size,octet_length(f.bytes),0) AS size,
    (SELECT coalesce(sum(coalesce(c.byte_size,octet_length(c.bytes),0)),0) FROM sv_editor_uploads c WHERE c.import_parent_id=f.id AND c.user_id=$2) AS images
    FROM sv_editor_uploads f WHERE f.id=$1 AND f.user_id=$2 AND f.purpose='import' AND f.state='uploaded'`,[replacingImportId,userId])).rows[0];
   if(!parent)throw new ApiError(409,'Import reservation is no longer available');
   credit=Math.min(additionalBytes,Math.max(0,Number(parent.size)-Number(parent.images)));
  }
  if(used+additionalBytes-credit>plan.maxFileStorageMb*1024*1024)throw new ApiError(409,`File storage limit reached (${plan.maxFileStorageMb} MB on ${plan.displayName}). Upgrade to store more.`);
}
export async function reserveResearchQuery(tx:PoolClient,userId:string){
  const account=await billingAccount(tx,userId,undefined,false,true),plan=await loadPlan(tx,account),month=monthKey();
  await tx.query('INSERT INTO sv_ai_usage(account_id,month) VALUES($1,$2) ON CONFLICT DO NOTHING',[account.id,month]);
  const usage=(await tx.query('SELECT research_count FROM sv_ai_usage WHERE account_id=$1 AND month=$2 FOR UPDATE',[account.id,month])).rows[0];
  if(plan.monthlyResearchQueries!==undefined&&usage.research_count>=plan.monthlyResearchQueries)throw new ApiError(429,`Monthly research search limit reached (${plan.monthlyResearchQueries} on ${plan.displayName}). Resets on the 1st.`);
  await tx.query('UPDATE sv_ai_usage SET research_count=research_count+1 WHERE account_id=$1 AND month=$2',[account.id,month]);
}
