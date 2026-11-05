import {bindImportedImages} from './imported-images';
import {replaceDocument} from '../../lib/postgres/replace-document';
import {validDoi} from '../../../../../shared/research-metadata';
import {importGoogleDoc} from '../../../../../shared/docx-import';
import {editorInteractions} from './editor-interactions';
import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {documentAccess,documentService} from './documents';
import {documentHistory} from './document-history';
import {workspaceService} from './workspaces';
import {editorFiles,sourceAccess,fileAccess} from './editor-files';
import {researchService} from './research';
import {billingService} from './billing';
import {exportDocxDocument} from '../../../../../shared/docx-export';
import {auditText,dedupeByIdentifier,renderForRow,extractPlainText,findFirstCitationPosition,type CitationSource} from '../../../../../shared/citation-audit';
import {detectFormat,parseRis,parseBibtex} from '../../../../../shared/citation-import';
import {postgresEditorSchema} from '../../lib/postgres/editor-schema';
import {validateEditorTables} from '../../lib/postgres/table-validation';
const id=z.string().min(1).max(200);
const argsSchema=z.record(z.string(),z.unknown());
export function editorOperations(db:Pool){
 const docs=documentService(db),history=documentHistory(db),files=editorFiles(db),research=researchService(db);
 async function document(user:string,key:string){const access=await documentAccess(db,user,key);const row=(await db.query('SELECT content,updated_at FROM sv_documents WHERE id=$1',[key])).rows[0];return {...access,_id:key,workspaceId:access.workspace_id,updatedAt:new Date(row.updated_at).getTime(),contentJson:JSON.stringify(row.content)};}
 async function sources(user:string,workspace:string){await sourceAccess(db,user,workspace);return (await db.query('SELECT id,metadata FROM sv_sources WHERE workspace_id=$1 ORDER BY id',[workspace])).rows.map(row=>({...row.metadata,_id:row.id,origin:row.metadata.provider})) as CitationSource[];}
 return async(user:string,name:string,raw:unknown):Promise<unknown>=>{
 const a=argsSchema.parse(raw),key=()=>id.parse(a.documentId??a.id),workspace=()=>id.parse(a.workspaceId);
 switch(name){
 case 'documents.get':try{return await document(user,key());}catch(error){if(error instanceof ApiError&&error.status===404)return null;throw error;}
 case 'documents.list':case 'documents.listForWorkspace':{
  const w=a.workspaceId?workspace():undefined;if(w)await sourceAccess(db,user,w);
  const options=name==='documents.listForWorkspace'?z.object({cursor:z.string().regex(/^\d+$/).nullable(),numItems:z.number().int().min(1).max(100)}).parse(a.paginationOpts):null;
  const offset=options?.cursor?z.coerce.number().int().safe().nonnegative().parse(options.cursor):0;
  const search=z.string().trim().max(200).default('').parse(a.search),activeOnly=z.boolean().default(false).parse(a.activeOnly);
  // List views only need metadata. Bound rows in SQL before mapping or serializing.
  const rows=(await db.query(`SELECT d.id,d.title,d.revision,(d.archived OR coalesce(p.archived,false)) AS archived,coalesce(d.workspace_id,p.workspace_id) AS workspace_id,d.updated_at,m.role FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=$1 WHERE ($2::text IS NULL OR coalesce(d.workspace_id,p.workspace_id)=$2) AND ($5='' OR strpos(lower(d.title),lower($5))>0) AND (NOT $6 OR (NOT d.archived AND NOT coalesce(p.archived,false))) ORDER BY d.updated_at DESC,d.id LIMIT $3 OFFSET $4`,[user,w??null,options?options.numItems+1:null,offset,search,activeOnly])).rows;
  const all=rows.map(row=>({...row,_id:row.id,workspaceId:row.workspace_id,updatedAt:new Date(row.updated_at).getTime()}));
  if(!options)return all;
  return {page:all.slice(0,options.numItems),isDone:all.length<=options.numItems,continueCursor:String(offset+options.numItems)};
 }
 case 'documents.create':return (await docs.create(user,{title:a.title??'Untitled document',...(a.workspaceId?{workspaceId:a.workspaceId}:{})})).id;
 case 'documents.updateContent':{
  if(a.contentJson!==undefined)await transaction(db,async tx=>{await documentAccess(tx,user,key(),true);const current=(await tx.query('SELECT content,version FROM sv_documents WHERE id=$1',[key()])).rows[0];if(current.version!==0||!postgresEditorSchema.nodeFromJSON(current.content).eq(postgresEditorSchema.node('doc',null,[postgresEditorSchema.node('paragraph')])))throw new ApiError(409,'Import into a new empty document');const content=postgresEditorSchema.nodeFromJSON(JSON.parse(z.string().max(1000000).parse(a.contentJson)));content.check();validateEditorTables(content);await bindImportedImages(tx,user,key(),content.toJSON(),current.content);const replacement=replaceDocument(postgresEditorSchema.nodeFromJSON(current.content),content);for(let index=0;index<replacement.steps.length;index++)await tx.query('INSERT INTO sv_document_steps(document_id,version,client_id,step) VALUES($1,$2,$3,$4)',[key(),index+1,crypto.randomUUID(),replacement.steps[index].toJSON()]);await tx.query('UPDATE sv_documents SET content=$2,version=$3,updated_at=now() WHERE id=$1',[key(),replacement.doc.toJSON(),replacement.steps.length]);});
  if(a.title!==undefined){const current=await docs.get(user,key());await docs.rename(user,key(),{title:a.title,expectedRevision:a.expectedRevision??current.revision});}return null;
 }
 case 'documents.remove':return transaction(db,async tx=>{const access=await documentAccess(tx,user,key(),true);if(access.role!=='admin')throw new ApiError(403,'Administrator access required');await tx.query('DELETE FROM sv_documents WHERE id=$1',[key()]);return null;});
 case 'workspaces.listMine':await workspaceService(db).personal(user);return (await workspaceService(db).list(user)).map(row=>({...row,_id:row.id,personal:row.kind==='personal'}));
 case 'workspaces.listMembers':await sourceAccess(db,user,workspace());return (await db.query('SELECT u.id AS "userId",u.id AS _id,u.name,u.email,m.role FROM sv_effective_memberships m JOIN sv_auth_user u ON u.id=m.user_id WHERE workspace_id=$1',[workspace()])).rows;
 case 'users.myUsage':return billingService(db).usage(user,a.workspaceId as string|undefined);
 case 'versions.list':{let cursor:string|null=null;const items=[];do{const page=await history.list(user,key(),cursor);items.push(...page.items.map(row=>({...row,_id:row.id,_creationTime:new Date(row.created_at).getTime(),documentId:key()})));cursor=page.nextCursor;}while(cursor);return items;}
 case 'versions.get':case 'versions.restore':{const versionId=id.parse(a.versionId);const target=(await db.query('SELECT document_id FROM sv_document_versions WHERE id=$1',[versionId])).rows[0];if(!target)throw new ApiError(404,'Version not found');if(name==='versions.restore')await history.restore(user,target.document_id,versionId,{requestId:a.requestId??crypto.randomUUID(),expectedVersion:a.expectedVersion,expectedRevision:a.expectedRevision});const row=await history.get(user,target.document_id,versionId);return {...row,_id:row.id,_creationTime:new Date(row.created_at).getTime(),documentId:target.document_id,contentJson:JSON.stringify(row.content)};}
 case 'versions.createSnapshot':return (await history.save(user,key(),{requestId:a.requestId??crypto.randomUUID(),expectedVersion:a.expectedVersion,expectedRevision:a.expectedRevision,label:a.label??''})).id;
 case 'presence.cursors':await documentAccess(db,user,key());return (await db.query('SELECT c.user_id AS "userId",u.name,c.anchor,c.head,c.version FROM sv_document_cursors c JOIN sv_auth_user u ON u.id=c.user_id WHERE document_id=$1 AND user_id<>$2 AND updated_at>now()-interval \'30 seconds\'',[key(),user])).rows;
 case 'researchSources.listForWorkspace':return sources(user,workspace());
 case 'researchSources.listPageForWorkspace':{const page=await research.list(user,workspace(),(a.paginationOpts as {cursor:string|null})?.cursor);return {page:page.items.map(row=>({...row.metadata,_id:row.id,origin:row.metadata.provider})),isDone:!page.nextCursor,continueCursor:page.nextCursor??''};}
 case 'researchSources.saveSearchResult':{const {workspaceId,...input}=a;const source=z.record(z.string(),z.unknown()).parse(input.source??input);if(source.origin){source.provider=source.origin;delete source.origin;}return (await research.save(user,id.parse(workspaceId),source)).id;}
 case 'researchSources.remove':{const source=(await db.query('SELECT workspace_id FROM sv_sources WHERE id=$1',[key()])).rows[0];if(!source)throw new ApiError(404,'Source not found');await research.remove(user,source.workspace_id,key());return null;}
 case 'ai.research.search':{const {workspaceId,...input}=a;return research.search(user,id.parse(workspaceId),input);}
 case 'citations.renderAll':case 'citations.renderForDocument':case 'citations.suggest':case 'citations.audit':{
  const doc=a.documentId?await document(user,key()):null;const rows=dedupeByIdentifier(await sources(user,doc?.workspaceId??workspace()));const text=doc?extractPlainText(doc.contentJson):String(a.text??'');
  if(name==='citations.audit')return auditText(text,rows);
  const style=z.enum(['apa','mla','ieee','chicago']).parse(a.style??'apa');let selected=rows;
  if(name==='citations.renderForDocument')selected=rows.filter(row=>findFirstCitationPosition(text,row)!==null).sort((a,b)=>findFirstCitationPosition(text,a)!-findFirstCitationPosition(text,b)!);
  if(name==='citations.suggest'){const words=String(a.text??a.query??'').toLowerCase().split(/\W+/).filter(word=>word.length>3);selected=rows.map(row=>({row,score:words.filter(word=>(row.title+' '+row.content).toLowerCase().includes(word)).length})).sort((a,b)=>b.score-a.score).slice(0,5).map(item=>item.row);}
  return selected.map(row=>({...renderForRow(row,style),snippet:row.content?.slice(0,500)??''}));
 }
 case 'citationImport.importRefs':{await sourceAccess(db,user,workspace(),true);const text=z.string().max(500000).parse(a.text);const format=detectFormat(text);const entries=format==='ris'?parseRis(text):format==='bibtex'?parseBibtex(text):[];let inserted=0,skipped=0,duplicates=0;const prior=new Set((await sources(user,workspace())).map(row=>row._id));for(const entry of entries.slice(0,500)){if(!entry.title?.trim()){skipped++;continue;}const {abstract,doi,...fields}=entry;const saved=await research.save(user,workspace(),{...fields,doi:validDoi(doi),content:abstract??'',provider:'manual'});if(prior.has(saved.id))duplicates++;else{inserted++;prior.add(saved.id);}}return {inserted,skipped,duplicates,trimmed:Math.max(0,entries.length-500),format};}
 case 'editorImages.generateUploadUrl':return files.begin(user,'image',a);
 case 'importDocxUpload.generateUploadUrl':return files.begin(user,'import',{});
 case 'files.generateUploadUrl':return files.begin(user,'research',a);
 case 'editorImages.saveEditorImage':return files.image(user,a);
 case 'files.listForWorkspace':return files.list(user,workspace());
 case 'files.saveUpload':return files.process(user,a);
 case 'files.remove':return files.remove(user,id.parse(a.fileId??a.id));
 case 'importDocx.fromGoogleDocs':{const result=await importGoogleDoc(z.string().max(2048).parse(a.url));return {...result,json:await files.importImages(user,result.json)};}
 case 'files.retryProcessing':{const row=(await db.query('SELECT user_id,workspace_id,name FROM sv_editor_uploads WHERE id=$1',[a.fileId??a.id])).rows[0];if(!row)throw new ApiError(404,'File not found');await fileAccess(db,user,row,true);await files.process(user,{storageId:a.fileId??a.id,workspaceId:row.workspace_id,name:row.name});return null;}
 case 'importDocx.run':return files.convert(user,id.parse(a.storageId),a.documentId===undefined?undefined:id.parse(a.documentId));
 case 'exportDocx.run':{
  const documentId=key();
  const expectedVersion=z.number().int().nonnegative().optional().parse(a.expectedVersion);
  const expectedRevision=z.number().int().nonnegative().optional().parse(a.expectedRevision);
  const doc=await transaction(db,async tx=>{
   await documentAccess(tx,user,documentId);
   const row=(await tx.query('SELECT title,content,version,revision FROM sv_documents WHERE id=$1',[documentId])).rows[0];
   if(!row)throw new ApiError(404,'Document not found');
   if((expectedVersion!==undefined&&row.version!==expectedVersion)||(expectedRevision!==undefined&&row.revision!==expectedRevision))throw new ApiError(409,'The document changed while preparing the export. Wait for saving to finish and export again.');
   return {title:row.title,contentJson:JSON.stringify(row.content)};
  });
  return exportDocxDocument(doc,{resolveImage:async src=>{
   // Resolve only local uploads through their existing access check; never fetch arbitrary URLs.
   const match=/^\/api\/postgres\/files\/([a-f0-9-]{36})$/.exec(src);if(!match)return null;
   try {
    const response=await files.download(user,match[1]),type=response.headers.get('content-type');
    if(type!=='image/png'&&type!=='image/jpeg')return null;
    return {bytes:new Uint8Array(await response.arrayBuffer()),type:type==='image/png'?'png':'jpg'};
   } catch(error){if(error instanceof ApiError&&[403,404,409].includes(error.status))return null;throw error;}
  }});
 }
 default:return editorInteractions(db)(user,name,a);
 }
 };
}
