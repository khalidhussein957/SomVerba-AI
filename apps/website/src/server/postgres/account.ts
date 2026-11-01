import type {Pool} from 'pg';
import {z} from 'zod';
import {personalizationFields, WRITING_LANGUAGE_GUIDANCE} from '../../../../../shared/personalization';
import {ApiError,transaction} from './db';
import {billingService,assertAccountDeletable} from './billing';
import {expirePending} from './ai';
export const writingInput=z.object({role:z.string().trim().max(80).nullable().optional(),academicLevel:z.enum(['high-school','undergrad','masters','phd','professional']).nullable().optional(),defaultTone:z.enum(['professional','casual','academic','friendly','confident','concise']).nullable().optional(),documentType:z.enum(['essay','memo','report','thesis','blog','email','other']).nullable().optional(),customInstructions:z.string().trim().max(2000).nullable().optional(),...personalizationFields}).strict().superRefine((input, context) => {
  if (input.onboardingStatus === "completed" && (!input.role?.trim() || !input.primaryWork || !input.helpWith?.length || !input.writingLanguage)) context.addIssue({code: "custom", path: ["onboardingStatus"], message: "Answer all four questions or choose Skip for now"});
});
export type WritingProfile=z.infer<typeof writingInput>;
export type AccountProfile={_id:string;_creationTime:number;name:string|null;email:string;phone:string|null;image:string|null;planKey:string;planName:string;subscriptionStatus?:string;currentPeriodEnd?:number;cancelAtPeriodEnd?:boolean;documentCount:number;workspaceCount:number;totalAiRequests:number};
export function accountService(db:Pool) {
  return {
    async profile(userId:string):Promise<AccountProfile> {
      const user=(await db.query('SELECT id,name,email,phone,image,"createdAt" FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true',[userId])).rows[0];
      if(!user)throw new ApiError(401,'Account not found');
      const counts=(await db.query(`SELECT (SELECT count(*)::int FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) WHERE m.user_id=$1) AS documents,
        (SELECT count(*)::int FROM sv_effective_memberships m JOIN sv_workspaces w ON w.id=m.workspace_id WHERE m.user_id=$1 AND w.kind<>'resource') AS workspaces`,[userId])).rows[0];
      const billing=await billingService(db).accountSummary(userId);
      const requests=(await db.query('SELECT count(*)::int AS count FROM sv_ai_requests WHERE user_id=$1',[userId])).rows[0].count;
      return {_id:user.id,_creationTime:new Date(user.createdAt).getTime(),name:user.name,email:user.email,phone:user.phone,image:user.image,...billing,subscriptionStatus:billing.subscriptionStatus??undefined,documentCount:counts.documents,workspaceCount:counts.workspaces,totalAiRequests:requests};
    },
    async update(userId:string,raw:unknown) {
      const input=z.object({name:z.string().trim().max(80).nullable().optional(),phone:z.string().trim().max(20).nullable().optional()}).strict().parse(raw);
      if(input.phone && !/^\+?[0-9\s\-()]{6,20}$/.test(input.phone))throw new ApiError(400,'Phone must be a valid international number');
      try {
        const updated=await db.query(`UPDATE sv_auth_user SET name=CASE WHEN $2 THEN $3 ELSE name END,phone=CASE WHEN $4 THEN $5 ELSE phone END,"updatedAt"=now() WHERE id=$1 AND "emailVerified"=true`,[userId,input.name!==undefined,input.name??'',input.phone!==undefined,input.phone||null]);
        if(!updated.rowCount)throw new ApiError(401,'Account unavailable');
      } catch(error) {if((error as {code?:string}).code==='23505')throw new ApiError(409,'Phone number is already in use');throw error;}
      return {saved:true};
    },
    async writing(userId:string):Promise<WritingProfile|null> {
      return (await db.query('SELECT value FROM sv_writing_profiles WHERE user_id=$1',[userId])).rows[0]?.value??null;
    },
    async saveWriting(userId:string,raw:unknown) {
      const input=writingInput.parse(raw);const patch=Object.fromEntries(Object.entries(input).map(([key,value])=>[key,value||null]));
      await transaction(db,async tx=>{
        if(!(await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true FOR SHARE',[userId])).rowCount)throw new ApiError(401,'Account unavailable');
        await tx.query(`INSERT INTO sv_writing_profiles(user_id,value) VALUES($1,jsonb_strip_nulls($2::jsonb)) ON CONFLICT(user_id)
          DO UPDATE SET value=jsonb_strip_nulls(sv_writing_profiles.value || $2::jsonb),revision=sv_writing_profiles.revision+1,updated_at=now()`,[userId,JSON.stringify(patch)]);
      });
      return {saved:true};
    },
    async preamble(userId:string) {
      const value=await this.writing(userId);if(!value)return '';
      return Object.entries(value).filter(([key,value])=>key!=='onboardingStatus'&&!!value).map(([key,value])=>`${key}: ${value}`).join('\n')+(value.writingLanguage?'\n'+WRITING_LANGUAGE_GUIDANCE[value.writingLanguage]:'');
    },
    async exportData(userId:string) {
      const user=await this.profile(userId);
      const documents=(await db.query(`SELECT d.id,d.title,d.content,d.updated_at FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) WHERE m.user_id=$1 ORDER BY d.id`,[userId])).rows;
      const projects=(await db.query(`SELECT p.* FROM sv_projects p JOIN sv_effective_memberships m ON m.workspace_id=p.workspace_id WHERE m.user_id=$1 ORDER BY p.id`,[userId])).rows;
      const sources=(await db.query('SELECT s.* FROM sv_sources s JOIN sv_effective_memberships m ON m.workspace_id=s.workspace_id WHERE m.user_id=$1 ORDER BY s.id',[userId])).rows;
      const files=(await db.query(`SELECT f.id,f.name,f.content_type,f.state,f.created_at FROM sv_editor_uploads f WHERE f.user_id=$1 AND (f.workspace_id IS NULL OR EXISTS(SELECT 1 FROM sv_effective_memberships m WHERE m.workspace_id=f.workspace_id AND m.user_id=$1)) ORDER BY f.id`,[userId])).rows;
      const chats=(await db.query(`SELECT c.id,c.title,m.role,m.content,m.created_at FROM sv_conversations c LEFT JOIN sv_chat_messages m ON m.conversation_id=c.id WHERE c.user_id=$1 ORDER BY c.id,m.id`,[userId])).rows;
      const invoices=(await db.query('SELECT i.id,i.amount_cents,i.currency,i.status,i.paid_at FROM sv_invoices i JOIN sv_billing_accounts a ON a.id=i.account_id WHERE a.user_id=$1 ORDER BY i.id',[userId])).rows;
      const aiRequestSummary=(await db.query('SELECT count(*)::int AS "totalRequests",coalesce(sum(input_tokens),0)::text AS "totalInputTokens",coalesce(sum(output_tokens),0)::text AS "totalOutputTokens",coalesce(sum(cost_micro_usd),0)::text AS "totalCostMicroUsd" FROM sv_ai_requests WHERE user_id=$1',[userId])).rows[0];
      const walletOrders=(await db.query('SELECT id,provider,kind,phone,amount_cents,status,transaction_id,created_at,paid_at FROM sv_wallet_orders WHERE user_id=$1 ORDER BY created_at',[userId])).rows;
      return {walletOrders,exportedAt:new Date().toISOString(),user,writingProfile:await this.writing(userId),documents,projects,sources,files,chats,invoices,aiRequestSummary,truncated:false};
    },
    async remove(userId:string,raw:unknown) {
      const {emailConfirmation}=z.object({emailConfirmation:z.email()}).strict().parse(raw);
      await expirePending(db,userId);
      return transaction(db,async tx=>{
        const user=(await tx.query('SELECT email FROM sv_auth_user WHERE id=$1 FOR UPDATE',[userId])).rows[0];
        if(!user || user.email.toLowerCase()!==emailConfirmation.trim().toLowerCase())throw new ApiError(400,'Type your account email to confirm');
        // Serialize administrator checks with organization/team role mutations.
        await tx.query('SELECT o.id FROM sv_organizations o WHERE EXISTS(SELECT 1 FROM sv_org_memberships m WHERE m.organization_id=o.id AND m.user_id=$1) ORDER BY o.id FOR UPDATE',[userId]);
        await tx.query('SELECT w.id FROM sv_workspaces w WHERE EXISTS(SELECT 1 FROM sv_memberships m WHERE m.workspace_id=w.id AND m.user_id=$1) ORDER BY w.id FOR UPDATE',[userId]);        await assertAccountDeletable(tx,userId);
        if((await tx.query(`SELECT 1 FROM sv_ai_requests WHERE user_id=$1 AND status='pending' LIMIT 1`,[userId])).rowCount)throw new ApiError(409,'Wait for pending AI requests to finish before deleting your account');
        if((await tx.query(`SELECT 1 FROM sv_org_memberships m WHERE m.user_id=$1 AND m.role='orgAdmin' AND NOT EXISTS(SELECT 1 FROM sv_org_memberships other WHERE other.organization_id=m.organization_id AND other.user_id<>$1 AND other.role='orgAdmin') LIMIT 1`,[userId])).rowCount)throw new ApiError(409,'Transfer organization administration before deleting your account');
        if((await tx.query('SELECT 1 FROM sv_assignments WHERE owner_user_id=$1 LIMIT 1',[userId])).rowCount)throw new ApiError(409,'Transfer or remove your assignments before deleting your account');
        const shared=(await tx.query(`SELECT w.name FROM sv_workspaces w JOIN sv_memberships m ON m.workspace_id=w.id WHERE m.user_id=$1 AND m.role='admin' AND w.kind='team'
          AND NOT EXISTS(SELECT 1 FROM sv_memberships other WHERE other.workspace_id=w.id AND other.user_id<>$1 AND other.role='admin') LIMIT 1`,[userId])).rows[0];
        if(shared)throw new ApiError(409,'Transfer administration of your teams before deleting your account');
        // Retain submissions for grading without retaining the student's name in workspace labels.
        const submissions=(await tx.query(`UPDATE sv_workspaces w SET owner_id=a.owner_user_id,
          name=left(a.title||' — former student',80),revision=w.revision+1
          FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id
          WHERE w.id=s.workspace_id AND s.student_user_id=$1 AND w.owner_id=$1
          RETURNING w.id,w.owner_id`,[userId])).rows;
        for(const submission of submissions)await tx.query(`INSERT INTO sv_memberships(workspace_id,user_id,role)
          VALUES($1,$2,'admin') ON CONFLICT(workspace_id,user_id) DO UPDATE SET role='admin'`,[submission.id,submission.owner_id]);
        await tx.query('DELETE FROM sv_extension_codes WHERE user_id=$1',[userId]);await tx.query('DELETE FROM sv_extension_tokens WHERE user_id=$1',[userId]);
        await tx.query('DELETE FROM sv_writing_profiles WHERE user_id=$1',[userId]);
        await tx.query('DELETE FROM sv_auth_session WHERE "userId"=$1',[userId]);await tx.query('DELETE FROM sv_auth_account WHERE "userId"=$1',[userId]);
        await tx.query(`DELETE FROM sv_workspaces w WHERE (w.owner_id=$1 AND w.kind='personal') OR (w.kind='resource' AND EXISTS(SELECT 1 FROM sv_memberships m WHERE m.workspace_id=w.id AND m.user_id=$1 AND m.role='admin') AND NOT EXISTS(SELECT 1 FROM sv_memberships m WHERE m.workspace_id=w.id AND m.user_id<>$1))`,[userId]);
        await tx.query('DELETE FROM sv_workspace_invitations WHERE invited_by=$1 OR email=lower($2)',[userId,user.email]);
        await tx.query('DELETE FROM sv_org_invitations WHERE invited_by=$1 OR email=lower($2)',[userId,user.email]);
        await tx.query('DELETE FROM sv_memberships WHERE user_id=$1',[userId]);await tx.query('DELETE FROM sv_notifications WHERE user_id=$1',[userId]);
        await tx.query('DELETE FROM sv_org_memberships WHERE user_id=$1',[userId]);
        await tx.query('DELETE FROM sv_project_action_receipts WHERE user_id=$1',[userId]);await tx.query('DELETE FROM sv_ai_feedback WHERE user_id=$1',[userId]);await tx.query('DELETE FROM sv_conversations WHERE user_id=$1',[userId]);
        await tx.query('UPDATE sv_ai_requests SET result=NULL,error=NULL,input_hash=$2 WHERE user_id=$1',[userId,'deleted']);
        await tx.query('DELETE FROM sv_editor_uploads WHERE user_id=$1 AND workspace_id IS NULL',[userId]);
        await tx.query("DELETE FROM sv_auth_verification WHERE identifier=$1 OR right(identifier,length($1)+1)='-'||$1",[user.email]);
        // Keep an anonymous audit identity for other members' shared records.
        await tx.query("UPDATE sv_wallet_orders SET phone='' WHERE user_id=$1",[userId]);
        await tx.query(`UPDATE sv_auth_user SET name='Deleted user',email=$2,phone=NULL,image=NULL,"emailVerified"=false,"updatedAt"=now() WHERE id=$1`,[userId,`deleted-${crypto.randomUUID()}@invalid.example`]);
        return {deleted:true};
      });
    },
  };
}
