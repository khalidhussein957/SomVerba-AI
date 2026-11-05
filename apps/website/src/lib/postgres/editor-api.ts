'use client';
import { useCallback,useRef } from 'react';
import { useInfiniteQuery,useMutation as mutation,useQuery as query,useQueryClient } from '@tanstack/react-query';
import { request,HttpError } from './client';
import { usePostgresSession } from './session';
import type { Provenance,OpenAccess } from '../../../../../shared/research-metadata';
type Operation<R>={name:string;result?:R};
const op=<R,>(name:string):Operation<R>=>({name});
export type EditorDocument={_id:string;title:string;contentJson:string;role:'admin'|'editor'|'viewer';workspaceId:string;updatedAt:number;revision:number;archived:boolean};
type DocumentSummary=Omit<EditorDocument,'contentJson'>;
type Version={_id:string;_creationTime:number;documentId:string;title:string;source:'auto'|'manual'|'restore-checkpoint';label?:string;contentJson:string};
type Workspace={_id:string;name:string;personal:boolean;role:'admin'|'editor'|'viewer';systemPrompt?:string};
type Member={_id:string;userId:string;name:string|null;email:string|null;role:'admin'|'editor'|'viewer'};
type Thread={revision:number;_id:string;threadId:string;createdAt:number;resolvedAt?:number;quote?:string;assignedTo?:string;messages:{authorId:string;body:string;createdAt:number}[]};
type Citation={sourceId:string;inText:string;footnote:string;bibliography:string;snippet?:string};
type Claim={_id:string;text:string;evidence:{sourceTitle:string;role:'supporting'|'conflicting';quote?:string}[]};
type Source={_id:string;title:string;content:string;url?:string;authors?:string[];year?:number;doi?:string;journal?:string;origin?:string;provenance?:Provenance[];openAccess?:OpenAccess};
type Grammar={original:string;suggestion:string;explanation:string;category:'grammar'|'spelling'|'clarity'|'style'|'other'};
type Import={json:string;title:string;warnings:string[]};
type Page<T>={page:T[];isDone:boolean;continueCursor:string};
export const api={
  documents:{get:op<EditorDocument|null>('documents.get'),list:op<DocumentSummary[]>('documents.list'),listForWorkspace:op<Page<DocumentSummary>>('documents.listForWorkspace'),create:op<string>('documents.create'),updateContent:op<null>('documents.updateContent'),remove:op<null>('documents.remove')},
  workspaces:{listMine:op<Workspace[]>('workspaces.listMine'),listMembers:op<Member[]>('workspaces.listMembers')},
  users:{myUsage:op<{maxInputChars:number;allowedIntents:string[];planName:string}>('users.myUsage')},
  versions:{list:op<Version[]>('versions.list'),get:op<Version|null>('versions.get'),createSnapshot:op<string>('versions.createSnapshot'),restore:op<{contentJson:string;title:string}>('versions.restore')},
  presence:{cursors:op<{userId:string;name:string;anchor:number;head:number;version:number}[]>('presence.cursors'),setCursor:op<null>('presence.setCursor')},
  claims:{listForDocument:op<Claim[]>('claims.listForDocument'),create:op<string>('claims.create'),remove:op<null>('claims.remove')},
  comments:{listForDocument:op<Thread[]>('comments.listForDocument'),createThread:op<string>('comments.createThread'),addReply:op<null>('comments.addReply'),resolveThread:op<null>('comments.resolveThread'),reopenThread:op<null>('comments.reopenThread'),deleteThread:op<null>('comments.deleteThread'),assignThread:op<null>('comments.assignThread')},
  citations:{renderAll:op<Citation[]>('citations.renderAll'),renderForDocument:op<Citation[]>('citations.renderForDocument'),suggest:op<(Citation&{snippet:string})[]>('citations.suggest'),audit:op<{missing:string[];unusedSources:{_id:string;title:string;authors?:string[];year?:number}[]}>('citations.audit')},
  researchSources:{listForWorkspace:op<Source[]>('researchSources.listForWorkspace'),listPageForWorkspace:op<Page<Source>>('researchSources.listPageForWorkspace'),saveSearchResult:op<string>('researchSources.saveSearchResult'),remove:op<null>('researchSources.remove')},
  citationImport:{importRefs:op<{inserted:number;skipped:number;duplicates:number;trimmed:number;format:'ris'|'bibtex'|'unknown'}>('citationImport.importRefs')},
  editorImages:{generateUploadUrl:op<string>('editorImages.generateUploadUrl'),saveEditorImage:op<{url:string;fileId:string}>('editorImages.saveEditorImage')},
  exportDocx:{run:op<{base64:string;fileName:string;imageCount:number;warnings:string[]}>('exportDocx.run')},
  importDocxUpload:{generateImportUploadUrl:op<string>('importDocxUpload.generateUploadUrl')},importDocx:{run:op<Import>('importDocx.run'),fromGoogleDocs:op<Import>('importDocx.fromGoogleDocs')},
  notifications:{notifyMentions:op<null>('notifications.notifyMentions')},
  files:{listForWorkspace:op<{_id:string;name:string;size:number;processingStatus:'pending'|'processing'|'done'|'failed';sourceCount?:number;errorMessage?:string}[]>('files.listForWorkspace'),generateUploadUrl:op<string>('files.generateUploadUrl'),saveUpload:op<string>('files.saveUpload'),retryProcessing:op<null>('files.retryProcessing'),remove:op<null>('files.remove')},
  ai:{grammar:{check:op<{issues:Grammar[]}>('ai.grammar.check')},feedback:{record:op<null>('ai.feedback.record')},aiCheck:{checkPassages:op<{text:string;reason:string}[]>('ai.aiCheck.checkPassages')},claimActions:{detectClaims:op<string[]>('ai.claimActions.detectClaims'),findEvidence:op<{supporting:number;conflicting:number}>('ai.claimActions.findEvidence')},research:{search:op<import('../../../../../shared/research-providers').Normalized[]>('ai.research.search')}},
};
export function callEditor<R>(operation:Operation<R>,args:Record<string,unknown>={}) {return request<R>(`editor/${operation.name}`,args);}
export function useQuery<R>(operation:Operation<R>,args:Record<string,unknown>|'skip'={}) {
  const session=usePostgresSession();
  const result=query({queryKey:['postgres',session.data?.user.id,'editor',operation.name,args],queryFn:()=>callEditor(operation,args==='skip'?{}:args),enabled:args!=='skip' && !!session.data,refetchInterval:1500});
  if(result.error && result.data===undefined)throw result.error;
  return result.data;
}
export function useMutation<R>(operation:Operation<R>) {
  const cache=useQueryClient();
  const pending=useRef(new Map<string,string>());
  const result=mutation({mutationFn:async(args:Record<string,unknown>)=>{
    const keyed=/^(comments\.|versions\.(createSnapshot|restore)|claims\.create|ai\.(grammar|aiCheck|claimActions))/.test(operation.name);
    if(!keyed || args.requestId)return callEditor(operation,args);
    const key=JSON.stringify(args);const requestId=pending.current.get(key)??crypto.randomUUID();pending.current.set(key,requestId);
    try{const value=await callEditor(operation,{...args,requestId});pending.current.delete(key);return value;}
    catch(error){if(error instanceof HttpError)pending.current.delete(key);throw error;}
  },onSuccess:()=>{void cache.invalidateQueries({queryKey:['postgres']});}});
  const {mutateAsync}=result;
  return useCallback((args:Record<string,unknown>={})=>mutateAsync(args),[mutateAsync]);
}
export const useAction=useMutation;
export function usePaginatedQuery<R>(operation:Operation<Page<R>>,args:Record<string,unknown>|'skip',options:{initialNumItems:number}) {
  const session=usePostgresSession();
  const result=useInfiniteQuery({queryKey:['postgres',session.data?.user.id,'editor',operation.name,args],initialPageParam:null as string|null,
    queryFn:({pageParam})=>callEditor(operation,{...(args==='skip'?{}:args),paginationOpts:{cursor:pageParam,numItems:options.initialNumItems}}),enabled:args!=='skip' && !!session.data,
    refetchInterval:3000,getNextPageParam:page=>page.isDone?undefined:page.continueCursor});
  if(result.error && result.data===undefined)throw result.error;
  return {results:result.data?.pages.flatMap(page=>page.page)??[],status:result.isPending?'LoadingFirstPage':result.isFetchingNextPage?'LoadingMore':result.hasNextPage?'CanLoadMore':'Exhausted',loadMore:(count?:number)=>{void count;void result.fetchNextPage();}};
}
