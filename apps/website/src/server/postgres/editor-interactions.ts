import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {documentAccess} from './documents';
import {discussionService} from './discussions';
import {aiService} from './ai';
import {parseAiCheck,parseDetectedClaims,parseClaimEvidenceJson} from '../../../../../shared/project-parsers';
function parseGrammar(raw:string){
 const value=JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g,''));
 return {issues:z.array(z.object({original:z.string(),suggestion:z.string(),explanation:z.string(),category:z.enum(['grammar','spelling','clarity','style','other'])})).max(100).parse(value.issues)};
}
export async function claimSources(db:Pool,workspaceId:string,claim:string){
 const terms=claim.match(/[\p{L}\p{N}]{4,}/gu)?.slice(0,20).join(' OR ')??claim;
 return (await db.query(`SELECT s.id,s.metadata,coalesce(c.content,s.metadata->>'content','') AS excerpt
 FROM sv_sources s LEFT JOIN LATERAL (SELECT content,ts_rank_cd(to_tsvector('simple',content),websearch_to_tsquery('simple',$2)) AS score FROM sv_source_chunks WHERE source_id=s.id ORDER BY score DESC,position LIMIT 1) c ON true
 WHERE s.workspace_id=$1 ORDER BY greatest(coalesce(c.score,0),ts_rank_cd(to_tsvector('simple',coalesce(s.metadata->>'title','')||' '||coalesce(s.metadata->>'content','')),websearch_to_tsquery('simple',$2))) DESC,s.id LIMIT 10`,[workspaceId,terms])).rows;
}
export function editorInteractions(db:Pool){return async(user:string,name:string,a:Record<string,unknown>)=>{
 const key=()=>z.string().min(1).parse(a.documentId);const requestId=z.uuid().parse(a.requestId??crypto.randomUUID());
 if(name.startsWith('comments.')){
  const service=discussionService(db);
  if(name==='comments.listForDocument'){
   await documentAccess(db,user,key());const rows=(await db.query('SELECT t.*,a.anchor FROM sv_comment_threads t LEFT JOIN sv_editor_thread_anchors a ON a.thread_id=t.id WHERE t.document_id=$1 ORDER BY t.created_at',[key()])).rows;
   return Promise.all(rows.map(async row=>({_id:row.id,threadId:row.anchor??row.id,revision:row.revision,createdAt:new Date(row.created_at).getTime(),resolvedAt:row.resolved_at?new Date(row.resolved_at).getTime():undefined,quote:row.quote,assignedTo:row.assignee_id??undefined,messages:(await db.query('SELECT author_id AS "authorId",body,extract(epoch from created_at)*1000 AS "createdAt" FROM sv_comment_messages WHERE thread_id=$1 ORDER BY sequence',[row.id])).rows})));
  }
  if(name==='comments.createThread'){
   const anchor=z.string().min(1).max(200).parse(a.threadId);const existing=(await db.query('SELECT thread_id FROM sv_editor_thread_anchors WHERE document_id=$1 AND anchor=$2',[key(),anchor])).rows[0];
   if(existing){await documentAccess(db,user,key());return existing.thread_id;}
   const result=await service.write(user,key(),{kind:'create',requestId,body:a.body,quote:a.quote??''});await db.query('INSERT INTO sv_editor_thread_anchors(document_id,anchor,thread_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[key(),anchor,result.id]);return result.id;
  }
  const thread=z.string().parse(a.threadRowId);const row=(await db.query('SELECT document_id,revision FROM sv_comment_threads WHERE id=$1',[thread])).rows[0];if(!row)throw new ApiError(404,'Comment not found');
  const common={requestId,threadId:thread};
  if(name==='comments.addReply')await service.write(user,row.document_id,{...common,kind:'reply',body:a.body});
  else {const expectedRevision=a.expectedRevision??row.revision;
   if(name==='comments.deleteThread')await service.write(user,row.document_id,{...common,kind:'delete',expectedRevision});
   else if(name==='comments.assignThread')await service.write(user,row.document_id,{...common,kind:'assign',expectedRevision,assigneeId:a.assigneeId??a.userId??a.assignedTo??null});
   else await service.write(user,row.document_id,{...common,kind:'resolve',expectedRevision,resolved:name==='comments.resolveThread'});
  }return null;
 }
 if(name==='claims.listForDocument'){await documentAccess(db,user,key());return (await db.query(`SELECT c.id AS _id,c.text,coalesce((SELECT jsonb_agg(jsonb_build_object('sourceTitle',s.metadata->>'title','role',e.role,'quote',e.quote)) FROM sv_claim_evidence e JOIN sv_sources s ON s.id=e.source_id WHERE e.claim_id=c.id),'[]') AS evidence FROM sv_claims c WHERE document_id=$1 ORDER BY created_at`,[key()])).rows;}
 if(name==='claims.create')return transaction(db,async tx=>{await documentAccess(tx,user,key(),true);const text=z.string().trim().min(1).max(1000).parse(a.text);const prior=(await tx.query('SELECT document_id,author_id,text FROM sv_claims WHERE id=$1',[requestId])).rows[0];if(prior){if(prior.document_id!==key()||prior.author_id!==user||prior.text!==text)throw new ApiError(409,'Claim request already used');return requestId;}await tx.query('INSERT INTO sv_claims(id,document_id,author_id,text) VALUES($1,$2,$3,$4)',[requestId,key(),user,text]);return requestId;});
 if(name==='claims.remove')return transaction(db,async tx=>{const row=(await tx.query('SELECT document_id FROM sv_claims WHERE id=$1',[a.claimId])).rows[0];if(!row)throw new ApiError(404,'Claim not found');await documentAccess(tx,user,row.document_id,true);await tx.query('DELETE FROM sv_claims WHERE id=$1',[a.claimId]);return null;});
 if(name==='notifications.notifyMentions')return transaction(db,async tx=>{const doc=await documentAccess(tx,user,key(),true);const content=(await tx.query('SELECT content FROM sv_documents WHERE id=$1',[key()])).rows[0].content;const targets=new Set<string>();const visit=(node:{type?:string;attrs?:{userId?:string};content?:unknown[]})=>{if(node.type==='mention'&&node.attrs?.userId)targets.add(node.attrs.userId);for(const child of node.content??[])visit(child as typeof node);};visit(content);await tx.query(`INSERT INTO sv_document_mentions(document_id,user_id,actor_id) SELECT $1,user_id,$2 FROM sv_effective_memberships WHERE workspace_id=$3 AND user_id=ANY($4::text[]) AND user_id<>$2 ON CONFLICT DO NOTHING`,[key(),user,doc.workspace_id,[...targets]]);return null;});
 const ai=aiService(db);
 if(name==='ai.feedback.record'){await ai.feedback(user,a);return null;}
 if(name==='ai.claimActions.findEvidence'){
  const claim=(await db.query('SELECT * FROM sv_claims WHERE id=$1',[a.claimId])).rows[0];if(!claim)throw new ApiError(404,'Claim not found');const doc=await documentAccess(db,user,claim.document_id,true);const sources=await claimSources(db,doc.workspace_id,claim.text);
  const prompt=`CLAIM:\n${claim.text}\nSOURCES:\n`+sources.slice(0,6).map((source,i)=>`[${i+1}] ${source.metadata.title}\n${String(source.excerpt).slice(0,8000)}`).join('\n');
  const response=await ai.generate(user,{requestId,feature:'claim-evidence',documentId:claim.document_id,text:claim.text},parseClaimEvidenceJson,{prompt});
  const evidence=parseClaimEvidenceJson(response.text);let supporting=0,conflicting=0;
  await transaction(db,async tx=>{await documentAccess(tx,user,claim.document_id,true);await tx.query('DELETE FROM sv_claim_evidence WHERE claim_id=$1',[claim.id]);for(const item of evidence){const source=item.source<=6?sources[item.source-1]:undefined;if(!source||!['supporting','conflicting'].includes(item.role)||!item.quote||!String(source.excerpt).includes(item.quote))continue;await tx.query('INSERT INTO sv_claim_evidence(claim_id,source_id,role,quote) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[claim.id,source.id,item.role,item.quote]);if(item.role==='supporting')supporting++;else conflicting++;}});return {supporting,conflicting};
 }
 if(['ai.grammar.check','ai.aiCheck.checkPassages','ai.claimActions.detectClaims'].includes(name)){
  const feature=name==='ai.grammar.check'?'grammar':name==='ai.aiCheck.checkPassages'?'ai-check':'claim-detect';const result=await ai.generate(user,{requestId,feature,documentId:key(),text:z.string().parse(a.text)},text=>{if(feature==='claim-detect')parseDetectedClaims(text);else if(feature==='ai-check')parseAiCheck(text);else parseGrammar(text);});
  if(feature==='claim-detect')return parseDetectedClaims(result.text);if(feature==='ai-check')return parseAiCheck(result.text);
  return parseGrammar(result.text);
 }
 throw new ApiError(404,'Unknown editor operation');
};}
