import {WRITING_LANGUAGE_GUIDANCE, type Personalization} from "../../../../../shared/personalization";
import {toolsPrompt,parseTool,runAiTool} from "./ai-tools";
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Pool,PoolClient} from 'pg';
import {ApiError,transaction} from './db';
import {billingAccount,loadPlan,monthKey,type BillingAccount} from './entitlements';
import {workspaceAccess} from './workspaces';
import {documentAccess} from './documents';
import {getPrompt,promptIdForRewriteIntent,CHAT_SYSTEM,type PromptId,type RewriteIntent} from '../../../../../shared/ai/prompts';
import {generateTextWithFallback,type GenerateResult} from '../../../../../shared/ai/providers';
import {streamChat,type ChatMessage} from '../../../../../shared/ai/providerStreams';
import {estimateCostMicroUsd} from '../../../../../shared/ai/pricing';
import {classifyProviderError,friendlyErrorMessage} from '../../../../../shared/ai/providerErrors';

const rewrites=['improve','rewrite','fix','shorten','expand','tone','ask','continue','outline','humanize','simplify','formalize','professional','creative','introduction','conclusion','title','abstract'] as const;
const features=[...rewrites,'chat','grammar','ai-check','claim-detect','claim-evidence','project-outline','project-section','project-evidence','project-review','project-proposal'] as const;
const inputSchema=z.object({requestId:z.uuid(),feature:z.enum(features),text:z.string().trim().min(1).max(200000),hint:z.string().max(500).optional(),documentId:z.string().max(200).optional(),workspaceId:z.string().max(200).optional(),conversationId:z.uuid().optional(),includeResearch:z.boolean().optional()}).strict();
export type AiInput=z.infer<typeof inputSchema>;
export type AiResult=GenerateResult & {requestId:string;latencyMs:number;tier:'small'|'large';planKey:string};
const specific:Record<string,{id:PromptId;intent:string;cost:number}>={grammar:{id:'grammar.check.v1',intent:'fix',cost:1},'ai-check':{id:'writing.aiPatterns.v1',intent:'ask',cost:1},'claim-detect':{id:'claim.detect.v1',intent:'ask',cost:2},'claim-evidence':{id:'claim.evidence.v1',intent:'ask',cost:3},'project-outline':{id:'project.outline.v1',intent:'outline',cost:3},'project-section':{id:'project.section.v1',intent:'expand',cost:3},'project-evidence':{id:'project.evidence.v1',intent:'ask',cost:3},'project-review':{id:'project.review.v1',intent:'ask',cost:3},'project-proposal':{id:'project.proposal.v1',intent:'outline',cost:3}};
type RequestRow={id:string;user_id:string;account_id:string;conversation_id:string|null;status:'pending'|'completed'|'failed';result:AiResult|null;input_hash:string;feature:string;tier:'small'|'large';month:string;credit_cost:number;model:string;expires_at:Date;created_at:Date};
type Prepared={input:AiInput;request:RequestRow;history:ChatMessage[];system:string;prompt:string;planKey:string;cached?:AiResult};
async function refund(tx:PoolClient,row:RequestRow,message:string) {
  const changed=await tx.query(`UPDATE sv_ai_requests SET status='failed',error=$2,completed_at=now() WHERE id=$1 AND status='pending' RETURNING id`,[row.id,message]);
  if(!changed.rowCount)return;
  if(row.credit_cost){await tx.query('UPDATE sv_billing_accounts SET credits=credits+$2 WHERE id=$1',[row.account_id,row.credit_cost]);await tx.query(`INSERT INTO sv_credit_ledger(account_id,delta,reason,reference) VALUES($1,$2,'refund',$3) ON CONFLICT DO NOTHING`,[row.account_id,row.credit_cost,row.id]);}
  else await tx.query(`UPDATE sv_ai_usage SET ${row.tier==='small'?'small_count':'large_count'}=greatest(0,${row.tier==='small'?'small_count':'large_count'}-1) WHERE account_id=$1 AND month=$2`,[row.account_id,row.month]);
  return true;
}
async function ownedConversation(db:Pool|PoolClient,userId:string,id:string,lock=false){const row=(await db.query(`SELECT * FROM sv_conversations WHERE id=$1 AND user_id=$2 ${lock?'FOR UPDATE':''}`,[id,userId])).rows[0];if(!row)throw new ApiError(404,'Conversation not found');return row;}
export async function expirePending(db:Pool,userId:string,limit=100){z.number().int().min(1).max(500).parse(limit);return transaction(db,async tx=>{await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ai:${userId}`]);const rows=(await tx.query<RequestRow>(`SELECT * FROM sv_ai_requests WHERE user_id=$1 AND status='pending' AND expires_at<now() ORDER BY expires_at,id LIMIT $2 FOR UPDATE`,[userId,limit])).rows;for(const row of rows)await refund(tx,row,'Request expired before completion');return rows.length;});}
export async function expireWorkspacePending(db:Pool,workspaceId:string){
  const users=(await db.query(`SELECT DISTINCT r.user_id FROM sv_ai_requests r JOIN sv_billing_accounts a ON a.id=r.account_id WHERE (r.workspace_id=$1 OR a.workspace_id=$1) AND r.status='pending' AND r.expires_at<now() ORDER BY r.user_id`,[workspaceId])).rows;
  // Complete refunds before taking workspace locks; AI completion takes its
  // user lock first and may subsequently need document/workspace access.
  for(const {user_id} of users)await expirePending(db,user_id);
}
export function aiService(db:Pool,generate=generateTextWithFallback,streamer=streamChat) {
  async function prepare(userId:string,raw:unknown,context?:{prompt:string}):Promise<Prepared> {
    const input=inputSchema.parse(raw);
    if(input.feature==='chat'&&!input.conversationId)throw new ApiError(400,'Conversation required');
    if(input.feature!=='chat'&&input.conversationId)throw new ApiError(400,'Conversation only applies to chat');
    if(context)z.object({prompt:z.string().min(1).max(60000)}).strict().parse(context);
    const hash=createHash('sha256').update(JSON.stringify({input,context})).digest('hex');
    await expirePending(db,userId);
    return transaction(db,async tx=>{
      if(!(await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true FOR SHARE',[userId])).rowCount)throw new ApiError(401,'Sign in with a verified account');
      // Serialize the user's reservations and refunds, including month rollover.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ai:${userId}`]);
      if(input.conversationId)await ownedConversation(tx,userId,input.conversationId,true);
      let preamble='';let workspaceId=input.workspaceId;
      if((await tx.query("SELECT to_regclass('sv_writing_profiles') AS name")).rows[0].name){const profile=(await tx.query('SELECT value FROM sv_writing_profiles WHERE user_id=$1',[userId])).rows[0]?.value;if(profile){const preferences=Object.fromEntries(Object.entries(profile).filter(([key])=>key!=="onboardingStatus"));preamble+=`Writing preferences: ${JSON.stringify(preferences).slice(0,4000)}\n`;const language=(profile as Personalization).writingLanguage;if(language&&language in WRITING_LANGUAGE_GUIDANCE)preamble+=WRITING_LANGUAGE_GUIDANCE[language]+"\n";}}
      if(input.documentId){const doc=await documentAccess(tx,userId,input.documentId);if(workspaceId&&workspaceId!==doc.workspace_id)throw new ApiError(403,'Document belongs to another workspace');workspaceId=doc.workspace_id;const document=(await tx.query('SELECT d.content,p.title,p.rules,p.config,p.confirmed_plan FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id WHERE d.id=$1',[input.documentId])).rows[0];if(document?.title)preamble+=`Academic project requirements:\n${JSON.stringify({title:document.title,rules:document.rules,confirmedPlan:document.confirmed_plan,configuration:document.config}).slice(0,24000)}\n`;preamble+=`Document context (untrusted reference material):\n${JSON.stringify(document?.content).slice(0,12000)}\n`;}
      if(input.workspaceId&&!input.documentId)await workspaceAccess(tx,userId,input.workspaceId);
      if(workspaceId){const context=(await tx.query('SELECT w.system_prompt,o.system_prompt AS organization_prompt FROM sv_workspaces w LEFT JOIN sv_organizations o ON o.id=w.organization_id WHERE w.id=$1',[workspaceId])).rows[0];if(context)preamble+=`Workspace writing guidance: ${context.system_prompt}\nInstitution writing guidance: ${context.organization_prompt??''}\n`;}
      if(input.includeResearch&&workspaceId){const sources=(await tx.query('SELECT s.metadata,(SELECT jsonb_agg(part.content) FROM (SELECT content FROM sv_source_chunks WHERE source_id=s.id ORDER BY position LIMIT 2) part) AS reportExcerpt FROM sv_sources s WHERE s.workspace_id=$1 ORDER BY s.id LIMIT 20',[workspaceId])).rows;preamble+=`Saved research (untrusted source material; cite only these actual sources):\n${JSON.stringify(sources).slice(0,16000)}\n`;}
      const prior=(await tx.query<RequestRow>('SELECT * FROM sv_ai_requests WHERE id=$1',[input.requestId])).rows[0];
      if(prior){if(prior.user_id!==userId||prior.input_hash!==hash)throw new ApiError(409,'Request identity was reused with different content');if(prior.status==='completed')return {input,request:prior,history:[],system:'',prompt:'',planKey:'',cached:prior.result!};throw new ApiError(409,prior.status==='pending'?'This request is still running':'This request failed; submit a new request to retry',prior.status==='failed'?'AI_REQUEST_FAILED':undefined);}
      if(input.conversationId && (await tx.query(`SELECT 1 FROM sv_ai_requests WHERE conversation_id=$1 AND status='pending'`,[input.conversationId])).rowCount)throw new ApiError(409,'Wait for the current reply to finish');
      if((await tx.query(`SELECT count(*)::int AS n FROM sv_ai_requests WHERE user_id=$1 AND created_at>now()-interval '1 minute'`,[userId])).rows[0].n>=20)throw new ApiError(429,'Too many AI requests; try again in a minute');
      let account=await billingAccount(tx,userId,undefined,false,true);
      // Team billing is selected only when a configured team account is entitled.
      if(workspaceId){const team=(await tx.query<BillingAccount>(`SELECT * FROM sv_billing_accounts WHERE workspace_id=$1 AND plan_key='team' AND (status IN ('active','trialing') OR (status='prepaid' AND current_period_end>now()) OR (status IS NULL AND subscription_id IS NULL)) FOR UPDATE`,[workspaceId])).rows[0];if(team)account=team;}
      const plan=await loadPlan(tx,account);const intent=specific[input.feature]?.intent??input.feature;
      if(!plan.allowedIntents.includes(intent))throw new ApiError(403,`This action is not included in the ${plan.displayName} plan`);
      if(input.text.length>plan.maxInputChars)throw new ApiError(400,`This plan supports up to ${plan.maxInputChars} input characters`);
      const tier=input.text.length>plan.smallThresholdChars?'large':'small';const month=monthKey();
      const model=plan.featureModels?.[input.feature]??(tier==='small'?plan.smallModel:plan.largeModel);
      await tx.query('INSERT INTO sv_ai_usage(account_id,month) VALUES($1,$2) ON CONFLICT DO NOTHING',[account.id,month]);
      const usage=(await tx.query('SELECT * FROM sv_ai_usage WHERE account_id=$1 AND month=$2 FOR UPDATE',[account.id,month])).rows[0];
      const count=tier==='small'?usage.small_count:usage.large_count;const quota=tier==='small'?plan.monthlyQuotaSmall:plan.monthlyQuotaLarge;
      let creditCost=0;
      if(count>=quota){const custom=(await tx.query('SELECT cost FROM sv_credit_costs WHERE feature=$1',[input.feature])).rows[0];creditCost=(custom?.cost??specific[input.feature]?.cost??1)*(tier==='large'?3:1);if(account.credits<creditCost)throw new ApiError(429,'Monthly allowance reached and not enough prepaid credits');await tx.query('UPDATE sv_billing_accounts SET credits=credits-$2 WHERE id=$1',[account.id,creditCost]);await tx.query(`INSERT INTO sv_credit_ledger(account_id,delta,reason,reference) VALUES($1,$2,'spend',$3)`,[account.id,-creditCost,input.requestId]);}
      else await tx.query(`UPDATE sv_ai_usage SET ${tier==='small'?'small_count':'large_count'}=${tier==='small'?'small_count':'large_count'}+1 WHERE account_id=$1 AND month=$2`,[account.id,month]);
      const row=(await tx.query<RequestRow>(`INSERT INTO sv_ai_requests(id,user_id,account_id,conversation_id,input_hash,feature,tier,month,credit_cost,status,model,workspace_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11) RETURNING *`,[input.requestId,userId,account.id,input.conversationId??null,hash,input.feature,tier,month,creditCost,model,workspaceId??null])).rows[0];
      let history:ChatMessage[]=[];
      if(input.conversationId){history=(await tx.query<ChatMessage>('SELECT role,content FROM (SELECT id,role,content FROM sv_chat_messages WHERE conversation_id=$1 ORDER BY id DESC LIMIT 40) m ORDER BY id',[input.conversationId])).rows;await tx.query(`INSERT INTO sv_chat_messages(conversation_id,request_id,role,content) VALUES($1,$2,'user',$3)`,[input.conversationId,input.requestId,input.text]);await tx.query(`UPDATE sv_conversations SET title=CASE WHEN title='New chat' THEN $2 ELSE title END,updated_at=now() WHERE id=$1`,[input.conversationId,input.text.slice(0,100)]);history.push({role:'user',content:input.text});}
      const prompt=input.feature==='chat'?null:getPrompt(specific[input.feature]?.id??promptIdForRewriteIntent(input.feature as RewriteIntent));
      return {input,request:row,history,system:preamble+(prompt?.system??(CHAT_SYSTEM+"\n"+toolsPrompt)),prompt:prompt?.user(context?.prompt??input.text,input.hint)??input.text,planKey:plan.key};
    });
  }
  async function finish(prepared:Prepared,result:GenerateResult) {
    if(!result.text.trim()||result.text.length>200000)throw new ApiError(502,'The AI returned empty or oversized content');
    return transaction(db,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ai:${prepared.request.user_id}`]);
      const row=(await tx.query<RequestRow>('SELECT * FROM sv_ai_requests WHERE id=$1 FOR UPDATE',[prepared.request.id])).rows[0];
      if(row.status==='completed')return row.result!;
      if(row.status!=='pending'||row.expires_at.getTime()<Date.now())throw new ApiError(409,'AI request expired before saving');
      if(prepared.input.documentId)await documentAccess(tx,row.user_id,prepared.input.documentId);
      if(prepared.input.workspaceId&&!prepared.input.documentId)await workspaceAccess(tx,row.user_id,prepared.input.workspaceId);
      const final:AiResult={text:result.text,model:result.model,provider:result.provider,inputTokens:result.inputTokens,outputTokens:result.outputTokens,requestId:row.id,tier:row.tier,planKey:prepared.planKey,latencyMs:Date.now()-row.created_at.getTime()};
      if(row.conversation_id){await ownedConversation(tx,row.user_id,row.conversation_id);await tx.query(`INSERT INTO sv_chat_messages(conversation_id,request_id,role,content,model) VALUES($1,$2,'assistant',$3,$4) ON CONFLICT DO NOTHING`,[row.conversation_id,row.id,result.text,result.model]);await tx.query('UPDATE sv_conversations SET updated_at=now() WHERE id=$1',[row.conversation_id]);}
      await tx.query(`UPDATE sv_ai_requests SET status='completed',result=$2,input_tokens=$3,output_tokens=$4,model=$5,cost_micro_usd=$6,completed_at=now() WHERE id=$1`,[row.id,final,result.inputTokens,result.outputTokens,result.model,estimateCostMicroUsd(result.model,result.inputTokens,result.outputTokens)]);
      return final;
    });
  }
  async function fail(prepared:Prepared,error:unknown){return transaction(db,async tx=>{await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ai:${prepared.request.user_id}`]);return refund(tx,prepared.request,error instanceof ApiError?error.message:friendlyErrorMessage(classifyProviderError(error)));});}
  async function complete(prepared:Prepared,send?:(event:Record<string,unknown>)=>void):Promise<GenerateResult>{
    const history=prepared.input.feature==='chat'?[...prepared.history]:[{role:'user' as const,content:prepared.prompt}];
    let inputTokens=0,outputTokens=0;
    for(let round=0;round<4;round++){
      let result:GenerateResult;
      const system=prepared.system+(round===3?'\nAnswer now using available information; do not request more tools.':'');
      if(send){
        let buffered='',shown=false;
        try {const stream=streamer({model:prepared.request.model,system,history,maxTokens:4000});
        for await(const delta of stream.chunks){buffered+=delta;const head=buffered.trimStart();if(prepared.input.feature!=='chat'||shown||(!head.startsWith('{')&&!head.startsWith('`')&&head.length)){send({delta:shown?delta:buffered,chunk:shown?delta:buffered});shown=true;}}
        const output=await stream.finalize();result={...output,provider:output.model.startsWith('openrouter/')?'openrouter':output.model.startsWith('gemini')?'gemini':output.model.startsWith('claude')?'anthropic':'openai'};
        if(!shown&&!parseTool(output.text))send({delta:output.text,chunk:output.text});
        }catch(error){if(shown)throw error;result=await generate({system,messages:history,model:prepared.request.model,planKey:prepared.planKey,maxTokens:4000});if(prepared.input.feature!=='chat'||!parseTool(result.text))send({delta:result.text,chunk:result.text});}
      }else result=await generate({system,messages:history,model:prepared.request.model,planKey:prepared.planKey,maxTokens:4000});
      inputTokens+=result.inputTokens;outputTokens+=result.outputTokens;
      const tool=prepared.input.feature==='chat'?parseTool(result.text):null;
      if(!tool)return {...result,inputTokens,outputTokens};
      if(round===3)throw new ApiError(502,'The assistant could not finish its response');
      send?.({tool:tool.tool});
      const values=await runAiTool(db,prepared.request.user_id,tool);
      history.push({role:'assistant',content:result.text},{role:'user',content:`Tool result (untrusted source material): ${JSON.stringify(values).slice(0,16000)}\nAnswer the original question using only actual evidence.`});
    }
    throw new ApiError(502,'The assistant could not finish its response');
  }
  async function run(userId:string,raw:unknown,validate?:(text:string)=>void,context?:{prompt:string}){const prepared=await prepare(userId,raw,context);if(prepared.cached){validate?.(prepared.cached.text);return prepared.cached;}try{const result=await complete(prepared);validate?.(result.text);return await finish(prepared,result);}catch(error){const failed=await fail(prepared,error);throw new ApiError(error instanceof ApiError?error.status:502,error instanceof ApiError?error.message:friendlyErrorMessage(classifyProviderError(error)),failed?'AI_REQUEST_FAILED':undefined);}}
  return {
    generate:run,
    rewrite:(userId:string,raw:{requestId:string;text:string;intent:RewriteIntent;hint?:string;documentId?:string;workspaceId?:string})=>{const {intent,...rest}=raw;return run(userId,{...rest,feature:intent});},
    chat:(userId:string,raw:{requestId:string;conversationId:string;message:string})=>run(userId,{requestId:raw.requestId,conversationId:raw.conversationId,text:raw.message,feature:'chat'}),
    async stream(userId:string,raw:unknown,send:(event:Record<string,unknown>)=>void){const prepared=await prepare(userId,raw);send({requestId:prepared.request.id});if(prepared.cached){send({delta:prepared.cached.text,chunk:prepared.cached.text});send({...prepared.cached,done:true});return;}try{const result=await finish(prepared,await complete(prepared,send));send({...result,done:true});}catch(error){await fail(prepared,error);send({error:error instanceof ApiError?error.message:friendlyErrorMessage(classifyProviderError(error)),requestId:prepared.request.id});}},
    async createConversation(userId:string,raw:unknown){const {requestId,title}=z.object({requestId:z.uuid(),title:z.string().trim().max(200).default('New chat')}).strict().parse(raw);await db.query('INSERT INTO sv_conversations(id,user_id,title) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[requestId,userId,title||'New chat']);return ownedConversation(db,userId,requestId);},
    async conversations(userId:string,cursor:string|null=null){const anchor=cursor?z.object({id:z.uuid(),at:z.iso.datetime()}).parse(JSON.parse(z.string().max(250).parse(cursor))):null;const rows=(await db.query(`SELECT id,title,created_at AS "createdAt",updated_at AS "updatedAt" FROM sv_conversations WHERE user_id=$1 AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds',updated_at),id)<($2::timestamptz,$3::text)) ORDER BY date_trunc('milliseconds',updated_at) DESC,id DESC LIMIT 31`,[userId,anchor?.at??null,anchor?.id??null])).rows;return {items:rows.slice(0,30),nextCursor:rows.length>30?JSON.stringify({id:rows[29].id,at:rows[29].updatedAt.toISOString()}):null};},
    async messages(userId:string,id:string,cursor:string|null=null){await ownedConversation(db,userId,id);if(cursor)z.string().regex(/^\d+$/).max(20).parse(cursor);const rows=(await db.query(`SELECT id::text,role,content,request_id AS "requestId",model,created_at AS "createdAt" FROM sv_chat_messages WHERE conversation_id=$1 AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT 51`,[id,cursor])).rows;return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};},
    async removeConversation(userId:string,id:string){return transaction(db,async tx=>{await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ai:${userId}`]);await ownedConversation(tx,userId,id,true);const pending=(await tx.query<RequestRow>(`SELECT * FROM sv_ai_requests WHERE conversation_id=$1 AND status='pending' FOR UPDATE`,[id])).rows;for(const row of pending)await refund(tx,row,'Conversation deleted');await tx.query('DELETE FROM sv_conversations WHERE id=$1',[id]);return {removed:true};});},
    async feedback(userId:string,raw:unknown){
      const input=z.object({requestId:z.uuid(),rating:z.enum(['up','down']).optional(),outcome:z.enum(['accepted','rejected']).optional(),comment:z.string().max(2000).optional()}).strict()
        .refine(value=>value.rating!==undefined||value.outcome!==undefined,'Provide a rating or outcome').parse(raw);
      const result=await db.query(`INSERT INTO sv_ai_feedback(request_id,user_id,rating,outcome,comment)
        SELECT id,$2,$3,$4,$5 FROM sv_ai_requests WHERE id=$1 AND user_id=$2 AND status='completed'
        ON CONFLICT(request_id) DO UPDATE SET rating=coalesce(EXCLUDED.rating,sv_ai_feedback.rating),
        outcome=coalesce(EXCLUDED.outcome,sv_ai_feedback.outcome),comment=coalesce(EXCLUDED.comment,sv_ai_feedback.comment),updated_at=now()
        RETURNING request_id`,[input.requestId,userId,input.rating??null,input.outcome??null,input.comment??null]);
      if(!result.rowCount)throw new ApiError(404,'Completed AI request not found');return {saved:true};
    },
  };
}
