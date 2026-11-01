import {assertFileStorageQuota,adminAccess} from './entitlements';
import {fileBucket,fileBytes} from './file-storage';
import { createHash,randomBytes } from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import {ApiError,transaction} from './db';
import {lockWorkspaceAuthorization} from './workspaces';
import {documentAccess} from './documents';
import {convertDocxBuffer} from '../../../../../shared/docx-import';

export async function sourceAccess(db:Pool|PoolClient,userId:string,workspaceId:string,write=false) {
  if(write)await lockWorkspaceAuthorization(db,workspaceId);
  const row=(await db.query('SELECT role FROM sv_effective_memberships WHERE workspace_id=$1 AND user_id=$2',[workspaceId,userId])).rows[0];
  if(!row)throw new ApiError(404,'Workspace not found');
  if(write && row.role==='viewer')throw new ApiError(403,'Editor access required');
  return row;
}
/** Workspace membership alone never grants access to another user's original file. */
export async function fileAccess(db:Pool|PoolClient,userId:string,row:{user_id:string;workspace_id?:string|null;document_id?:string|null},write=false){
 if(await adminAccess(db,userId))return;
 if(row.user_id!==userId)throw new ApiError(404,'File not found');
 if(row.document_id)await documentAccess(db,userId,row.document_id,write);
 else if(row.workspace_id)await sourceAccess(db,userId,row.workspace_id,write);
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
  async begin(userId:string,purpose:'image'|'import'|'research',raw:unknown,temporary=false) {
   const input=z.object({documentId:z.string().optional(),workspaceId:z.string().optional()}).strict().parse(raw);
   let workspace=input.workspaceId;
   if(purpose==='image')workspace=(await documentAccess(db,userId,z.string().min(1).parse(input.documentId),true)).workspace_id;
   if(purpose==='research')await sourceAccess(db,userId,z.string().min(1).parse(workspace),true);
   await db.query("DELETE FROM sv_editor_uploads WHERE user_id=$1 AND expires_at<now() AND state='pending'",[userId]);
   const id=crypto.randomUUID(),token=randomBytes(32).toString('base64url');
   await db.query("INSERT INTO sv_editor_uploads(id,user_id,workspace_id,document_id,purpose,token_hash,import_expires_at) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now()+interval '24 hours' ELSE NULL END)",[id,userId,workspace??null,input.documentId??null,purpose,createHash('sha256').update(token).digest('hex'),purpose==='import'||temporary]);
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
   const bucket=fileBucket(),objectKey=`files/${row.id}/${crypto.randomUUID()}`;
   // Stage durable cleanup before writing R2. Failed/crashed uploads are collected later.
   await db.query('INSERT INTO sv_file_deletions(object_key) VALUES($1)',[objectKey]);
   return transaction(db,async tx=>{
    await assertFileStorageQuota(tx,userId,bytes.length,row.import_parent_id??undefined);
    if(row.document_id)await documentAccess(tx,userId,row.document_id,true);else if(row.workspace_id)await sourceAccess(tx,userId,row.workspace_id,true);
    const locked=(await tx.query("SELECT id FROM sv_editor_uploads WHERE id=$1 AND state='pending' AND expires_at>now() FOR UPDATE",[row.id])).rows[0];
    if(!locked)throw new ApiError(409,'Upload expired or already completed');
    if(!(await tx.query('SELECT object_key FROM sv_file_deletions WHERE object_key=$1 FOR UPDATE',[objectKey])).rowCount)throw new ApiError(409,'Upload staging expired');
    await bucket.put(objectKey,new Uint8Array(bytes));
    const updated=await tx.query(`UPDATE sv_editor_uploads SET object_key=$1,content_type=$2,state='uploaded',byte_size=$4,bytes=NULL WHERE id=$3 AND state='pending' RETURNING id`,[objectKey,type,row.id,bytes.length]);
    if(!updated.rowCount)throw new ApiError(409,'Upload already completed');
    await tx.query('DELETE FROM sv_file_deletions WHERE object_key=$1',[objectKey]);
    return {storageId:row.id};
   });
  },
  async image(userId:string,raw:unknown) {
   const input=z.object({documentId:z.string(),storageId:z.string(),name:z.string().max(500).optional()}).passthrough().parse(raw);
   await documentAccess(db,userId,input.documentId,true);
   const row=(await db.query(`UPDATE sv_editor_uploads SET state='done',name=$4 WHERE id=$1 AND user_id=$2 AND document_id=$3 AND purpose='image' AND state IN ('uploaded','done') RETURNING id,content_type,bytes,object_key`,[input.storageId,userId,input.documentId,input.name??'Image'])).rows[0];
   if(!row)throw new ApiError(404,'Image upload not found');
   mime(await fileBytes(row),row.content_type);
   return {fileId:row.id,url:`/api/postgres/files/${row.id}`};
  },
  async convert(userId:string,id:string,documentId?:string) {
   if(documentId)await documentAccess(db,userId,documentId,true);
   const row=(await db.query(`SELECT bytes,object_key FROM sv_editor_uploads WHERE id=$1 AND user_id=$2 AND purpose='import' AND state='uploaded'`,[id,userId])).rows[0];
   if(!row)throw new ApiError(404,'Import upload not found');
   const result=await convertDocxBuffer(await fileBytes(row));
   result.json=await editorFiles(db).importImages(userId,result.json,{parentId:id,documentId});
   await db.query('DELETE FROM sv_editor_uploads WHERE id=$1 AND user_id=$2',[id,userId]);
   return result;
  },
  async importImages(userId:string,json:string,options:{parentId?:string;documentId?:string}={}){
   if(options.documentId)await documentAccess(db,userId,options.documentId,true);
   const content=JSON.parse(json),created:string[]=[],saved=new Map<string,string>();
   async function visit(node:{type?:string;attrs?:{src?:string};content?:unknown[]}){
    const src=node.type==='image'?node.attrs?.src:undefined;
    if(src?.startsWith('data:')){
     let url=saved.get(src);
     if(!url){
      if(created.length>=100)throw new ApiError(413,'Import at most 100 images at a time');
      const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(src);
      if(!match)throw new ApiError(400,'Imported images must be PNG, JPEG or WebP');
      const bytes=Buffer.from(match[2],'base64');mime(bytes,match[1]);
      const id=crypto.randomUUID(),token=randomBytes(32).toString('base64url');created.push(id);
      await db.query(`INSERT INTO sv_editor_uploads(id,user_id,purpose,token_hash,document_id,import_parent_id,import_expires_at)
       VALUES($1,$2,'image',$3,$4,$5,now()+interval '24 hours')`,[id,userId,createHash('sha256').update(token).digest('hex'),options.documentId??null,options.parentId??null]);
      await editorFiles(db).upload(userId,token,new Request('https://internal',{method:'POST',headers:{'content-type':match[1]},body:new Uint8Array(bytes)}));
      await db.query("UPDATE sv_editor_uploads SET state='done',name='Imported image' WHERE id=$1",[id]);
      url=`/api/postgres/files/${id}`;saved.set(src,url);
     }
     node.attrs!.src=url;
    }
    for(const child of node.content??[])await visit(child as Parameters<typeof visit>[0]);
   }
   try {await visit(content);return JSON.stringify(content);}
   catch(error){if(created.length)await db.query('DELETE FROM sv_editor_uploads WHERE user_id=$1 AND id=ANY($2::text[])',[userId,created]);throw error;}
  },
  async download(userId:string,id:string) {
   const row=(await db.query(`SELECT * FROM sv_editor_uploads WHERE id=$1 AND state IN ('done','failed','processing')`,[id])).rows[0];
   if(!row)throw new ApiError(404,'File not found');
   if(row.import_expires_at&&(!row.document_id||new Date(row.import_expires_at).getTime()<=Date.now()))throw new ApiError(409,'Save the imported document before accessing its images');
   await fileAccess(db,userId,row);
   const bytes=await fileBytes(row);
   const image=row.purpose==='image';
   const contentType=image?mime(bytes,row.content_type):[docxMime,'application/pdf'].includes(row.content_type)?row.content_type:'application/octet-stream';
   return new Response(new Uint8Array(bytes),{headers:{'Content-Type':contentType,'Cache-Control':'private, no-store','Vary':'Cookie, Authorization','X-Content-Type-Options':'nosniff','Content-Disposition':`${image?'inline':'attachment'}; filename="${String(row.name??'file').replace(/[^a-zA-Z0-9_.-]/g,'_')}"`}});
  },
  async list(userId:string,workspaceId:string) {
   const admin=await adminAccess(db,userId);
   if(!admin)await sourceAccess(db,userId,workspaceId);
   return (await db.query(`SELECT f.id AS "_id",f.name,coalesce(f.byte_size,octet_length(f.bytes))::int AS size,f.state AS "processingStatus",f.error AS "errorMessage",(SELECT count(*)::int FROM sv_sources s WHERE s.file_id=f.id) AS "sourceCount" FROM sv_editor_uploads f WHERE workspace_id=$1 AND (user_id=$2 OR $3::boolean) AND purpose='research' AND state<>'pending' ORDER BY created_at DESC LIMIT 200`,[workspaceId,userId,admin])).rows;
  },
  async process(userId:string,raw:unknown) {
   const input=z.object({storageId:z.string(),workspaceId:z.string(),name:z.string().trim().min(1).max(500)}).passthrough().parse(raw);
   const existing=(await db.query('SELECT user_id,workspace_id,document_id FROM sv_editor_uploads WHERE id=$1 AND workspace_id=$2',[input.storageId,input.workspaceId])).rows[0];
   if(!existing)throw new ApiError(404,'File not found');
   await fileAccess(db,userId,existing,true);
   const processingId=crypto.randomUUID();
   const row=(await db.query(`UPDATE sv_editor_uploads SET state='processing',name=$4,error=NULL,processing_started_at=now(),processing_id=$5 WHERE id=$1 AND user_id=$2 AND workspace_id=$3 AND purpose='research' AND (state IN ('uploaded','failed') OR (state='processing' AND processing_started_at<now()-interval '10 minutes')) RETURNING *`,[input.storageId,existing.user_id,input.workspaceId,input.name,processingId])).rows[0];
   if(!row)throw new ApiError(409,'File is already processing or unavailable');
   try {
    const bytes=await fileBytes(row);let text:string;
    if(row.content_type==='application/pdf' && bytes.toString('ascii',0,5)==='%PDF-')text=(await pdf(bytes)).text;
    else if(row.content_type===docxMime)text=(await mammoth.extractRawText({buffer:bytes,arrayBuffer:new Uint8Array(bytes).buffer})).value;
    else throw new ApiError(400,'Upload a PDF or DOCX research report');
    if(!text.trim())throw new ApiError(400,'No readable text found. Upload a text-based PDF or DOCX.');
    if(text.length>1_000_000)throw new ApiError(413,'Extracted file exceeds one million characters');
    await transaction(db,async tx=>{
      await fileAccess(tx,userId,existing,true);
      const active=(await tx.query('SELECT processing_id FROM sv_editor_uploads WHERE id=$1 FOR UPDATE',[row.id])).rows[0];
      if(active?.processing_id!==processingId)throw new ApiError(409,'Another extraction has replaced this attempt');
      await tx.query('DELETE FROM sv_sources WHERE file_id=$1',[row.id]);
      const sourceId=crypto.randomUUID();
      await tx.query(`INSERT INTO sv_sources(id,workspace_id,created_by,provider,metadata,file_id) VALUES($1,$2,$3,'upload',$4,$5)`,[sourceId,row.workspace_id,row.user_id,{title:input.name,authors:[],content:text.slice(0,16000),provider:'manual'},row.id]);
      for(let offset=0;offset<text.length;offset+=8000)await tx.query('INSERT INTO sv_source_chunks(source_id,position,content) VALUES($1,$2,$3)',[sourceId,offset/8000,text.slice(offset,offset+8000)]);
      await tx.query(`UPDATE sv_editor_uploads SET state='done' WHERE id=$1`,[row.id]);
    });
    return row.id;
   }catch(error){await db.query(`UPDATE sv_editor_uploads SET state='failed',error=$2 WHERE id=$1 AND processing_id=$3`,[row.id,error instanceof Error?error.message.slice(0,500):'Extraction failed',processingId]);throw error;}
  },
  async remove(userId:string,id:string) {
   return transaction(db,async tx=>{
    const row=(await tx.query('SELECT user_id,workspace_id,document_id FROM sv_editor_uploads WHERE id=$1',[id])).rows[0];
    if(!row)throw new ApiError(404,'File not found');await fileAccess(tx,userId,row,true);
    await tx.query('DELETE FROM sv_editor_uploads WHERE id=$1',[id]);return null;
   });
  },
 };
}
