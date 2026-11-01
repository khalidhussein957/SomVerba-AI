import {reserveResearchQuery} from './entitlements';
import { z } from 'zod';
import type { Pool } from 'pg';
import { transaction,ApiError } from './db';
import { sourceAccess as workspaceAccess } from './editor-files';
import { validDoi,safeWebUrl,mergeProvenance } from '../../../../../shared/research-metadata';
import { searchResearch } from '../../../../../shared/research-providers';
import { formatBibliographyEntry,formatFootnote,formatInTextCitation } from '../../../../../shared/citation-formatters';

const provider=z.enum(['crossref','openalex','arxiv','semantic-scholar']);
const webUrl=z.string().max(2048).refine(value=>!!safeWebUrl(value),'Use an HTTP or HTTPS URL without credentials');
const text=z.string().max(1000);
const authors=z.array(z.string().max(500)).max(1000);
const year=z.number().int().min(1).max(9999).optional();
const observation=z.object({provider,externalId:text,retrievedAt:z.number().int().min(0).max(8640000000000000),title:text,authors,year,doi:text.optional(),journal:text.optional(),abstract:z.string().max(16000).optional()}).strict();
export const sourceInput=z.object({title:text.trim().min(1),authors:authors.default([]),year,doi:text.optional(),url:webUrl.optional(),
  journal:text.optional(),publisher:text.optional(),volume:text.optional(),issue:text.optional(),pages:text.optional(),
  content:z.string().max(16000).default(''),provider:provider.or(z.literal('manual')),externalId:text.optional(),
  provenance:z.array(observation).max(4).optional(),openAccess:z.object({provider:provider.optional(),retrievedAt:z.number().int().min(0).max(8640000000000000).optional(),url:webUrl,license:text.optional(),version:text.optional()}).strict().optional(),
}).strict();
export type Source={id:string;metadata:z.infer<typeof sourceInput>};
export function researchService(db:Pool) {
  return {
    async list(userId:string,workspaceId:string,cursor:string|null=null) {
      await workspaceAccess(db,userId,workspaceId);
      if(cursor)z.uuid().parse(cursor);
      const rows=(await db.query<Source>('SELECT id,metadata FROM sv_sources WHERE workspace_id=$1 AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 51',[workspaceId,cursor])).rows;
      return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
    },
    async save(userId:string,workspaceId:string,raw:unknown) {
      const input=sourceInput.parse(raw);
      const doi=validDoi(input.doi);
      if(input.doi && !doi)throw new ApiError(400,'Invalid DOI');
      const externalId=input.provider==='manual'?null:input.externalId?.trim()||null;
      return transaction(db,async tx=>{
        await workspaceAccess(tx,userId,workspaceId,true);
        const matches=(await tx.query<Source & {doi:string|null}>(`SELECT id,metadata,doi FROM sv_sources WHERE workspace_id=$1 AND
          (($2::text IS NOT NULL AND doi=$2) OR ($3::text IS NOT NULL AND id IN
            (SELECT source_id FROM sv_source_identifiers WHERE workspace_id=$1 AND provider=$4 AND external_id=$3))) FOR UPDATE`,[workspaceId,doi??null,externalId,input.provider])).rows;
        if(matches.length>1 || (matches[0]?.doi && doi && matches[0].doi!==doi))throw new ApiError(409,'Source identifiers conflict; reconcile them before saving');
        if(matches[0]) {
          // Saving another observation must never overwrite the user's citation text.
          const prior=matches[0];
          const metadata={...prior.metadata,doi:prior.metadata.doi??doi,provenance:mergeProvenance(prior.metadata.provenance,input.provenance),openAccess:input.openAccess??prior.metadata.openAccess};
          await tx.query('UPDATE sv_sources SET metadata=$2,doi=coalesce(doi,$3) WHERE id=$1',[prior.id,metadata,doi??null]);
          if(externalId)await tx.query('INSERT INTO sv_source_identifiers(workspace_id,provider,external_id,source_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[workspaceId,input.provider,externalId,prior.id]);
          return {id:prior.id,metadata};
        }
        const id=crypto.randomUUID();const metadata={...input,doi};
        await tx.query('INSERT INTO sv_sources(id,workspace_id,created_by,doi,provider,external_id,metadata) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,workspaceId,userId,doi??null,input.provider,externalId,metadata]);
        if(externalId)await tx.query('INSERT INTO sv_source_identifiers(workspace_id,provider,external_id,source_id) VALUES($1,$2,$3,$4)',[workspaceId,input.provider,externalId,id]);
        return {id,metadata};
      });
    },
    async remove(userId:string,workspaceId:string,id:string) {
      return transaction(db,async tx=>{
        await workspaceAccess(tx,userId,workspaceId,true);
        const result=await tx.query('DELETE FROM sv_sources WHERE workspace_id=$1 AND id=$2',[workspaceId,id]);
        if(!result.rowCount)throw new ApiError(404,'Source not found');
        return {removed:true};
      });
    },
    async search(userId:string,workspaceId:string,raw:unknown) {
      const input=z.object({query:z.string().trim().min(1).max(300),providers:z.array(provider).min(1).max(4).optional(),yearFrom:z.number().int().min(1).max(9999).optional(),yearTo:z.number().int().min(1).max(9999).optional(),limit:z.number().int().min(1).max(50).optional()}).strict().parse(raw);
      await workspaceAccess(db,userId,workspaceId);
      const result=await db.query(`INSERT INTO sv_research_limits(user_id) VALUES($1) ON CONFLICT(user_id) DO UPDATE SET
        count=CASE WHEN sv_research_limits.window_start<now()-interval '1 minute' THEN 1 ELSE sv_research_limits.count+1 END,
        window_start=CASE WHEN sv_research_limits.window_start<now()-interval '1 minute' THEN now() ELSE sv_research_limits.window_start END
        WHERE sv_research_limits.count<20 OR sv_research_limits.window_start<now()-interval '1 minute' RETURNING count`,[userId]);
      if(!result.rowCount)throw new ApiError(429,'Research search limit reached; try again in a minute');
      await transaction(db,async tx=>{await reserveResearchQuery(tx,userId);await workspaceAccess(tx,userId,workspaceId);});
      return searchResearch(input);
    },
    async citations(userId:string,workspaceId:string,style:unknown,cursor:string|null=null) {
      const selected=z.enum(['apa','mla','ieee','chicago']).parse(style);
      const page=await this.list(userId,workspaceId,cursor);
      return {...page,items:page.items.map(source=>({id:source.id,inText:formatInTextCitation(source.metadata,selected),footnote:formatFootnote(source.metadata,selected),bibliography:formatBibliographyEntry(source.metadata,selected)}))};
    },
  };
}
