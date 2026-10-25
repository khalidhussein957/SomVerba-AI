import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {replaceDocument} from "../../lib/postgres/replace-document";
import { ApiError, transaction } from "./db";
import { documentAccess } from "./documents";
import { integer } from "../../lib/postgres/contracts";
import { postgresEditorSchema } from "../../lib/postgres/editor-schema";
import { proposalValueKey } from "../../lib/proposal-storage";
import { validateEditorTables } from '../../lib/postgres/table-validation';

export type DocumentVersion = { id:string; sequence:string; title:string; source:string; label:string; created_at:string };
export type VersionPage = {items:DocumentVersion[];nextCursor:string|null};
const metadata = "id,sequence::text,title,source,label,created_at";
export async function checkpoint(tx: PoolClient, userId:string, id:string, source:"auto"|"restore-checkpoint") {
  await tx.query(`INSERT INTO sv_document_versions(id,document_id,user_id,title,content,source)
    SELECT $1,id,$2,title,content,$3 FROM sv_documents WHERE id=$4`,[crypto.randomUUID(),userId,source,id]);
}
export function documentHistory(db: Pool) {
  return {
    async list(userId:string,id:string,cursor:string|null=null):Promise<VersionPage> {
      await documentAccess(db,userId,id);
      if (cursor !== null && !/^[1-9][0-9]{0,17}$/.test(cursor)) throw new ApiError(400,"Invalid history cursor");
      const rows = (await db.query<DocumentVersion>(`SELECT ${metadata} FROM sv_document_versions
        WHERE document_id=$1 AND ($2::bigint IS NULL OR sequence<$2) ORDER BY sv_document_versions.sequence DESC LIMIT 51`,[id,cursor])).rows;
      const items=rows.slice(0,50);
      return {items,nextCursor:rows.length>50 ? items.at(-1)!.sequence : null};
    },
    async get(userId:string,id:string,versionId:string) {
      await documentAccess(db,userId,id);
      const row=(await db.query<DocumentVersion & {content:Record<string,unknown>}>(`SELECT ${metadata},content FROM sv_document_versions WHERE document_id=$1 AND id=$2`,[id,versionId])).rows[0];
      if (!row) throw new ApiError(404,"Version not found");
      validateEditorTables(postgresEditorSchema.nodeFromJSON(row.content));
      return row;
    },
    async save(userId:string,id:string,raw:unknown) {
      const input=z.object({requestId:z.uuid(),expectedVersion:integer,expectedRevision:integer,label:z.string().trim().max(100)}).strict().parse(raw);
      return transaction(db,async tx=>{
        const doc=await documentAccess(tx,userId,id,true);
        const prior=(await tx.query("SELECT id,user_id,request_payload FROM sv_document_versions WHERE document_id=$1 AND request_id=$2",[id,input.requestId])).rows[0];
        if (prior) {
          if (prior.user_id!==userId || proposalValueKey(prior.request_payload)!==proposalValueKey(input)) throw new ApiError(409,"Snapshot request already used");
          return {id:prior.id as string};
        }
        const current=(await tx.query("SELECT version FROM sv_documents WHERE id=$1",[id])).rows[0];
        if (current.version!==input.expectedVersion || doc.revision!==input.expectedRevision) throw new ApiError(409,"Document changed. Review the latest document before saving a version.");
        const versionId=crypto.randomUUID();
        await tx.query(`INSERT INTO sv_document_versions(id,document_id,user_id,title,content,source,label,request_id,request_payload)
          SELECT $1,id,$2,title,content,'manual',$3,$4,$6::jsonb FROM sv_documents WHERE id=$5`,[versionId,userId,input.label,input.requestId,id,JSON.stringify(input)]);
        return {id:versionId};
      });
    },
    async restore(userId:string,id:string,versionId:string,raw:unknown) {
      const input=z.object({requestId:z.uuid(),expectedVersion:integer,expectedRevision:integer}).strict().parse(raw);
      const payload={kind:"restore",versionId,...input};
      return transaction(db,async tx=>{
        const doc=await documentAccess(tx,userId,id,true);
        const prior=(await tx.query("SELECT user_id,payload,result_version FROM sv_document_batches WHERE document_id=$1 AND request_id=$2",[id,input.requestId])).rows[0];
        if (prior) {
          if (prior.user_id!==userId || proposalValueKey(prior.payload)!==proposalValueKey(payload)) throw new ApiError(409,"Restore request already used");
          return {version:prior.result_version as number};
        }
        const saved=(await tx.query("SELECT version,content FROM sv_documents WHERE id=$1",[id])).rows[0];
        if (saved.version!==input.expectedVersion || doc.revision!==input.expectedRevision) throw new ApiError(409,"Document changed. Select the version again after reviewing the latest document.");
        const target=(await tx.query("SELECT title,content FROM sv_document_versions WHERE document_id=$1 AND id=$2",[id,versionId])).rows[0];
        if (!target) throw new ApiError(404,"Version not found");
        const content=postgresEditorSchema.nodeFromJSON(target.content); content.check();
        try{validateEditorTables(content);}catch{throw new ApiError(400,'Invalid or oversized table');}
        const tr=replaceDocument(postgresEditorSchema.nodeFromJSON(saved.content),content);
        await checkpoint(tx,userId,id,"restore-checkpoint");
        for (let i=0;i<tr.steps.length;i++) await tx.query("INSERT INTO sv_document_steps(document_id,version,client_id,step) VALUES($1,$2,$3,$4::jsonb)",[id,saved.version+i+1,input.requestId,JSON.stringify(tr.steps[i].toJSON())]);
        const version=saved.version+tr.steps.length;
        await tx.query("UPDATE sv_documents SET content=$2::jsonb,version=$3,title=$4,revision=revision+1,updated_at=now() WHERE id=$1",[id,JSON.stringify(tr.doc.toJSON()),version,target.title]);
        await tx.query("INSERT INTO sv_document_batches(document_id,request_id,user_id,payload,result_version) VALUES($1,$2,$3,$4::jsonb,$5)",[id,input.requestId,userId,JSON.stringify(payload),version]);
        return {version};
      });
    },
  };
}
