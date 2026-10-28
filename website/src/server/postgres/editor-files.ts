import {assertFileStorageQuota} from './entitlements';
import { createHash,randomBytes } from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import {ApiError,transaction} from './db';
import {lockWorkspaceAuthorization} from './workspaces';
import {documentAccess} from './documents';
import {convertDocxBuffer} from '../../../../shared/docx-import';

export async function sourceAccess(db:Pool|PoolClient,userId:string,workspaceId:string,write=false) {
  if(write)await lockWorkspaceAuthorization(db,workspaceId);
  const row=(await db.query('SELECT role FROM sv_effective_memberships WHERE workspace_id=$1 AND user_id=$2',[workspaceId,userId])).rows[0];
  if(!row)throw new ApiError(404,'Workspace not found');
  if(write && row.role==='viewer')throw new ApiError(403,'Editor access required');
  return row;
}
const docxMime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
function mime(bytes:Buffer,type:string) {
  if(type==='image/png' && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return type;
  if(type==='image/jpeg' && bytes[0]===255 && bytes[1]===216 && bytes[2]===255)return type;
  if(type==='image/webp' && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP')return type;
  throw new ApiError(400,'Upload a valid PNG, JPEG or WebP image');
}
export function editorFiles(db:Pool) {
 return {
  async begin(userId:string,purpose:'image'|'import'|'research',raw:unknown) {
   const input=z.object({documentId:z.string().optional(),workspaceId:z.string().optional()}).strict().parse(raw);
   let workspace=input.workspaceId;
   if(purpose==='image')workspace=(await documentAccess(db,userId,z.string().min(1).parse(input.documentId),true)).workspace_id;
   if(purpose==='research')await sourceAccess(db,userId,z.string().min(1).parse(workspace),true);
   await db.query("DELETE FROM sv_editor_uploads WHERE user_id=$1 AND expires_at<now() AND state IN ('pending','uploaded')",[userId]);
   const id=crypto.randomUUID(),token=randomBytes(32).toString('base64url');
   await db.query('INSERT INTO sv_editor_uploads(id,user_id,workspace_id,document_id,purpose,token_hash) VALUES($1,$2,$3,$4,$5,$6)',[id,userId,workspace??null,input.documentId??null,purpose,createHash('sha256').update(token).digest('hex')]);
   return `/api/postgres/files/upload?token=${token}`;
  },
  async upload(userId:string,token:string,request:Request) {
   const hash=createHash('sha256').update(token).digest('hex');
   const row=(await db.query(`SELECT * FROM sv_editor_uploads WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND state='pending'`,[hash,userId])).rows[0];
   if(!row)throw new ApiError(404,'Upload expired');
   const chunks:Buffer[]=[];let size=0;const reader=request.body?.getReader();
   if(!reader)throw new ApiError(400,'File is empty');
   try{for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>10*1024*1024){await reader.cancel();throw new ApiError(413,'File exceeds 10 MB');}chunks.push(Buffer.from(chunk.value));}}finally{reader.releaseLock();}
   const bytes=Buffer.concat(chunks);if(!bytes.length)throw new ApiError(400,'File is empty');
   const type=request.headers.get('content-type')?.split(';')[0]??'application/octet-stream';
   if(row.purpose==='image')mime(bytes,type);
   return transaction(db,async tx=>{
    await assertFileStorageQuota(tx,userId,bytes.length);
    if(row.document_id)await documentAccess(tx,userId,row.document_id,true);else if(row.workspace_id)await sourceAccess(tx,userId,row.workspace_id,true);
    const updated=await tx.query(`UPDATE sv_editor_uploads SET bytes=$1,content_type=$2,state='uploaded' WHERE id=$3 AND state='pending' RETURNING id`,[bytes,type,row.id]);
    if(!updated.rowCount)throw new ApiError(409,'Upload already completed');
    return {storageId:row.id};
   });
  },
  async image(userId:string,raw:unknown) {
   const input=z.object({documentId:z.string(),storageId:z.string(),name:z.string().max(500).optional()}).passthrough().parse(raw);
   await documentAccess(db,userId,input.documentId,true);
   const row=(await db.query(`UPDATE sv_editor_uploads SET state='done',name=$4 WHERE id=$1 AND user_id=$2 AND document_id=$3 AND purpose='image' AND state IN ('uploaded','done') RETURNING id,content_type,bytes`,[input.storageId,userId,input.documentId,input.name??'Image'])).rows[0];
   if(!row)throw new ApiError(404,'Image upload not found');
   mime(row.bytes,row.content_type);
   return {fileId:row.id,url:`/api/postgres/files/${row.id}`};
  },
  async convert(userId:string,id:string) {
   const row=(await db.query(`SELECT bytes FROM sv_editor_uploads WHERE id=$1 AND user_id=$2 AND purpose='import' AND state='uploaded'`,[id,userId])).rows[0];
   if(!row)throw new ApiError(404,'Import upload not found');
   try{return await convertDocxBuffer(row.bytes);}finally{await db.query('DELETE FROM sv_editor_uploads WHERE id=$1 AND user_id=$2',[id,userId]);}
  },
  async download(userId:string,id:string) {
   const row=(await db.query(`SELECT * FROM sv_editor_uploads WHERE id=$1 AND state IN ('done','failed','processing')`,[id])).rows[0];
   if(!row)throw new ApiError(404,'File not found');
   if(row.document_id)await documentAccess(db,userId,row.document_id);else if(row.workspace_id)await sourceAccess(db,userId,row.workspace_id);else if(row.user_id!==userId)throw new ApiError(404,'File not found');
   const image=row.purpose==='image';
   const contentType=image?mime(row.bytes,row.content_type):[docxMime,'application/pdf'].includes(row.content_type)?row.content_type:'application/octet-stream';
   return new Response(new Uint8Array(row.bytes),{headers:{'Content-Type':contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':`${image?'inline':'attachment'}; filename="${String(row.name??'file').replace(/[^a-zA-Z0-9_.-]/g,'_')}"`}});
  },
  async list(userId:string,workspaceId:string) {
   await sourceAccess(db,userId,workspaceId);
   return (await db.query(`SELECT f.id AS "_id",f.name,octet_length(f.bytes) AS size,f.state AS "processingStatus",f.error AS "errorMessage",(SELECT count(*)::int FROM sv_sources s WHERE s.file_id=f.id) AS "sourceCount" FROM sv_editor_uploads f WHERE workspace_id=$1 AND purpose='research' AND state<>'pending' ORDER BY created_at DESC LIMIT 200`,[workspaceId])).rows;
  },
  async process(userId:string,raw:unknown) {
   const input=z.object({storageId:z.string(),workspaceId:z.string(),name:z.string().trim().min(1).max(500)}).passthrough().parse(raw);
   await sourceAccess(db,userId,input.workspaceId,true);
   const processingId=crypto.randomUUID();
   const row=(await db.query(`UPDATE sv_editor_uploads SET state='processing',name=$4,error=NULL,processing_started_at=now(),processing_id=$5 WHERE id=$1 AND (user_id=$2 OR state='failed' OR processing_started_at<now()-interval '10 minutes') AND workspace_id=$3 AND purpose='research' AND (state IN ('uploaded','failed') OR (state='processing' AND processing_started_at<now()-interval '10 minutes')) RETURNING *`,[input.storageId,userId,input.workspaceId,input.name,processingId])).rows[0];
   if(!row)throw new ApiError(409,'File is already processing or unavailable');
   try {
    let text:string;
    if(row.content_type==='application/pdf' && row.bytes.toString('ascii',0,5)==='%PDF-')text=(await pdf(row.bytes)).text;
    else if(row.content_type===docxMime)text=(await mammoth.extractRawText({buffer:row.bytes,arrayBuffer:new Uint8Array(row.bytes).buffer})).value;
    else throw new ApiError(400,'Upload a PDF or DOCX research report');
    if(!text.trim())throw new ApiError(400,'No readable text found. Upload a text-based PDF or DOCX.');
    if(text.length>1_000_000)throw new ApiError(413,'Extracted file exceeds one million characters');
    await transaction(db,async tx=>{
      await sourceAccess(tx,userId,input.workspaceId,true);
      const active=(await tx.query('SELECT processing_id FROM sv_editor_uploads WHERE id=$1 FOR UPDATE',[row.id])).rows[0];
      if(active?.processing_id!==processingId)throw new ApiError(409,'Another extraction has replaced this attempt');
      await tx.query('DELETE FROM sv_sources WHERE file_id=$1',[row.id]);
      const sourceId=crypto.randomUUID();
      await tx.query(`INSERT INTO sv_sources(id,workspace_id,created_by,provider,metadata,file_id) VALUES($1,$2,$3,'upload',$4,$5)`,[sourceId,row.workspace_id,userId,{title:input.name,authors:[],content:text.slice(0,16000),provider:'manual'},row.id]);
      for(let offset=0;offset<text.length;offset+=8000)await tx.query('INSERT INTO sv_source_chunks(source_id,position,content) VALUES($1,$2,$3)',[sourceId,offset/8000,text.slice(offset,offset+8000)]);
      await tx.query(`UPDATE sv_editor_uploads SET state='done' WHERE id=$1`,[row.id]);
    });
    return row.id;
   }catch(error){await db.query(`UPDATE sv_editor_uploads SET state='failed',error=$2 WHERE id=$1 AND processing_id=$3`,[row.id,error instanceof Error?error.message.slice(0,500):'Extraction failed',processingId]);throw error;}
  },
  async remove(userId:string,id:string) {
   return transaction(db,async tx=>{
    const row=(await tx.query('SELECT workspace_id FROM sv_editor_uploads WHERE id=$1',[id])).rows[0];
    if(!row)throw new ApiError(404,'File not found');await sourceAccess(tx,userId,row.workspace_id,true);
    await tx.query('DELETE FROM sv_editor_uploads WHERE id=$1',[id]);return null;
   });
  },
 };
}
