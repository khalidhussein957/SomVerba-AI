import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {aiService} from './ai';
import {academicProject,academicSections,academicSection,invalidateAcademic} from './project-operations';
import {saveChapterTransaction} from './defence';
import {createHash} from 'node:crypto';
import {proposalValueKey} from '../../lib/proposal-storage';
import {parseProposalJson,parseOutlineJson,parseEvidenceJson,parseReviewJson} from '../../../../../shared/project-parsers';
const id=z.string().min(1).max(200);
export async function projectAi(db:Pool,userId:string,operation:string,raw:Record<string,unknown>,generate=aiService(db).generate){
 const started=Date.now(),requestId=raw.requestId?z.uuid().parse(raw.requestId):crypto.randomUUID();
 const args={...raw};delete args.requestId;
 const sectionId=args.sectionId? id.parse(args.sectionId):undefined;
 const bundle=sectionId?await academicSection(db,userId,sectionId):null;
 const project=await academicProject(db,userId,id.parse(args.projectId??bundle?.project.id));
 // Verify write access inside a short transaction before making a paid model request.
 await transaction(db,tx=>academicProject(tx,userId,project.id,true));
 if(bundle&&bundle.project.id!==project.id)throw new ApiError(400,'Section belongs to another project');
 const inputHash=createHash('sha256').update(proposalValueKey({operation,args})).digest('hex');
 function receipt(row:{user_id:string;input_hash:string;result:unknown}|undefined){if(!row)return undefined;if(row.user_id!==userId||row.input_hash!==inputHash)throw new ApiError(409,'Request identifier was already used');return row.result;}
 const prior=receipt((await db.query('SELECT user_id,input_hash,result FROM sv_project_action_receipts WHERE request_id=$1',[requestId])).rows[0]);if(prior!==undefined)return prior;
 async function commit(work:(tx:import('pg').PoolClient)=>Promise<unknown>){return transaction(db,async tx=>{
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`project-action:${requestId}`]);
  const prior=receipt((await tx.query('SELECT user_id,input_hash,result FROM sv_project_action_receipts WHERE request_id=$1',[requestId])).rows[0]);if(prior!==undefined)return prior;
  await current(tx);const result=await work(tx);await tx.query('INSERT INTO sv_project_action_receipts(request_id,user_id,project_id,input_hash,result) VALUES($1,$2,$3,$4,$5)',[requestId,userId,project.id,inputHash,JSON.stringify(result)]);return result;
 });}
 const sections=await academicSections(db,project);
 const context={title:project.title,rules:project.rules,configuration:project.config,plan:project.confirmed_plan,evidence:project.evidence,sections};
 const execute=async(feature:string,value:unknown,validate?:(text:string)=>void)=>generate(userId,{requestId,feature,text:JSON.stringify(value),documentId:project.id},validate);
 async function current(tx:import('pg').PoolClient){const fresh=await academicProject(tx,userId,project.id,true);if(fresh.revision!==project.revision)throw new ApiError(409,'The project changed during generation. Your existing content is preserved; generate again from the current context');return fresh;}
 if(operation==='buildProposal'){
  const input=z.object({projectId:id,expectedRevision:z.number().int().nonnegative(),studyType:z.enum(['empirical','literature']),context:z.string().max(4000),currentDraft:z.object({objectives:z.array(z.string().max(1000)).max(10),questions:z.array(z.string().max(1000)).max(10),methodology:z.string().max(8000)}),previousProposal:z.unknown().optional()}).strict().parse(args);
  if(!project.guided||input.expectedRevision!==project.revision)throw new ApiError(409,'Review the current defence plan before generating suggestions');
  const result=await execute('project-proposal',{...context,...input},text=>{parseProposalJson(text);});return commit(async()=>({revision:project.revision,proposal:parseProposalJson(result.text)}));
 }
 if(operation==='generateOutline'){
  z.object({projectId:id}).strict().parse(args);if(project.guided)throw new ApiError(400,'Use the defence guide to preserve required chapters');
  const parse=(text:string)=>{const sections=parseOutlineJson(text);z.array(z.object({title:z.string().min(1).max(1000),objective:z.string().max(16000).optional(),targetWordCount:z.number().int().min(0).max(1000000).optional()})).min(1).max(500).parse(sections);return sections;};
  const result=await execute('project-outline',context,text=>{parse(text);}),outline=parse(result.text);
  return commit(async tx=>{await tx.query('DELETE FROM sv_project_sections WHERE project_id=$1',[project.id]);for(const [position,s] of outline.entries())await tx.query('INSERT INTO sv_project_sections(id,project_id,position,title,objective,target_words) VALUES($1,$2,$3,$4,$5,$6)',[crypto.randomUUID(),project.id,position,s.title,s.objective??null,s.targetWordCount??null]);await invalidateAcademic(tx,project.id);return {sectionCount:outline.length,model:result.model,latencyMs:Date.now()-started};});
 }
 if(operation==='draftSection'){
  z.object({sectionId:id}).strict().parse(args);if(!bundle)throw new ApiError(404,'Section not found');
  if(project.guided){if(!project.confirmed_plan||sections.some(s=>s.order<bundle.section.order&&!('approvedAt' in s&&s.approvedAt)))throw new ApiError(400,'Confirm the plan and approve preceding chapters first');if(bundle.section.order>=(project.chapters===5?3:4)&&!project.evidence)throw new ApiError(400,'Record real research evidence before results');}
  const report=project.evidence?(await db.query('SELECT content FROM sv_research_reports WHERE id=$1 AND project_id=$2',[project.evidence.reportId,project.id])).rows[0]?.content:undefined;
  const result=await execute('project-section',{...context,section:bundle.section,actualResearchReport:report,requirements:'Never invent data, participants, findings, citations, or analysis. Use [EVIDENCE NEEDED] for any missing factual support.'},text=>{z.string().trim().min(1).max(100000).parse(text);});
  return commit(async tx=>{if(project.guided)await saveChapterTransaction(tx,userId,project.id,{expectedRevision:project.revision,position:bundle.section.order,content:result.text});else{await tx.query("UPDATE sv_project_sections SET content=$2,status='drafted',updated_at=now() WHERE id=$1",[sectionId,result.text]);await invalidateAcademic(tx,project.id);}return {words:result.text.trim().split(/\s+/).length,model:result.model,latencyMs:Date.now()-started};});
 }
 if(operation==='extractEvidence'){
  const input=z.object({projectId:id,sourceId:id,sectionId:id.optional(),claim:z.string().trim().min(1).max(4000)}).strict().parse(args);const source=(await db.query('SELECT metadata FROM sv_sources WHERE id=$1 AND workspace_id=$2',[input.sourceId,project.workspace_id])).rows[0];if(!source)throw new ApiError(404,'Source not in this project workspace');
  const parse=(text:string)=>{const value=parseEvidenceJson(text);if(value.quote&&!source.metadata.content?.includes(value.quote))throw new ApiError(502,'The generated quotation was not found in the source');return value;};const result=await execute('project-evidence',{claim:input.claim,source:source.metadata},text=>{parse(text);}),value=parse(result.text);let evidenceId:string|null=null;
  return commit(async tx=>{const fresh=(await tx.query('SELECT metadata FROM sv_sources WHERE id=$1 AND workspace_id=$2',[input.sourceId,project.workspace_id])).rows[0];if(!fresh||JSON.stringify(fresh.metadata)!==JSON.stringify(source.metadata))throw new ApiError(409,'Source changed during analysis');if(value.role==='unrelated')return {evidenceId:null,role:value.role,quote:value.quote,confidence:value.confidence};evidenceId=crypto.randomUUID();await tx.query('INSERT INTO sv_project_evidence(id,project_id,section_id,source_id,value) VALUES($1,$2,$3,$4,$5)',[evidenceId,project.id,project.guided?null:input.sectionId??null,input.sourceId,{claim:input.claim,role:value.role,quote:value.quote,notes:value.notes,aiConfidence:value.confidence}]);return {evidenceId,role:value.role,quote:value.quote,confidence:value.confidence};});
 }
 if(operation==='generateReview'){
  z.object({projectId:id}).strict().parse(args);const result=await execute('project-review',context,text=>{const report=parseReviewJson(text);if(!report.summary.trim()||!report.dimensions.length)throw new ApiError(502,'The review is incomplete');}),review=parseReviewJson(result.text),reviewId=crypto.randomUUID();return commit(async tx=>{await tx.query('INSERT INTO sv_project_reviews(id,project_id,value) VALUES($1,$2,$3)',[reviewId,project.id,review]);return reviewId;});
 }
 throw new ApiError(404,'Unknown project AI action');
}
