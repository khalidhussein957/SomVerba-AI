import type {PoolClient} from 'pg';
import {ApiError} from './db';

function imageIds(content:unknown,ids=new Set<string>()):Set<string>{
 if(!content||typeof content!=='object')return ids;
 const node=content as {type?:string;attrs?:{src?:unknown};content?:unknown[]};
 if(node.type==='image'&&typeof node.attrs?.src==='string'){
  const match=/^\/api\/postgres\/files\/([a-f0-9-]{36})$/.exec(node.attrs.src);if(match)ids.add(match[1]);
 }
 for(const child of node.content??[])imageIds(child,ids);return ids;
}

/** Called inside the authorized document-save transaction, including collaborative saves. */
export async function bindImportedImages(tx:PoolClient,userId:string,documentId:string,content:unknown,previous?:unknown){
 const prior=imageIds(previous),ids=[...imageIds(content)].filter(id=>!prior.has(id));if(!ids.length)return;
 const rows=(await tx.query('SELECT id,user_id,document_id,import_expires_at FROM sv_editor_uploads WHERE id=ANY($1::text[]) AND purpose=\'image\' ORDER BY id FOR UPDATE',[ids])).rows;
 for(const id of ids){
  const row=rows.find(item=>item.id===id);if(!row)throw new ApiError(409,'An imported image expired or was removed. Import the file again.');
  if(!row.import_expires_at)continue;
  if(row.user_id!==userId||(row.document_id&&row.document_id!==documentId))throw new ApiError(403,'Imported image belongs to another document or user');
  if(new Date(row.import_expires_at).getTime()<=Date.now())throw new ApiError(409,'Imported images expired. Import the file again.');
  await tx.query(`UPDATE sv_editor_uploads SET document_id=$1,
   workspace_id=(SELECT coalesce(d.workspace_id,p.workspace_id) FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id WHERE d.id=$1),
   import_expires_at=NULL,state='done' WHERE id=$2`,[documentId,id]);
 }
}
