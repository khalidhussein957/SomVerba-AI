'use client';
import {confirmAction} from '@/lib/app-dialogs';

import {useUiText} from "@/i18n/use-ui-text";
import { useState } from 'react';
import { useInfiniteQuery,useMutation,useQueryClient } from '@tanstack/react-query';
import { request } from '@/lib/postgres/client';
import type { Workspace } from '@/server/postgres/workspaces';
import type { Source } from '@/server/postgres/research';
import type { Normalized } from "../../../../../../../shared/research-providers";
import { SourceMetadata } from '@/components/research/source-metadata';

export function Research({workspace,userId}:{workspace:Workspace;userId:string}) {
  const ui = useUiText();

  const cache=useQueryClient();const key=['postgres',userId,'workspaces',workspace.id,'sources'];
  const base=`workspaces/${workspace.id}/sources`;
  const [query,setQuery]=useState('');const [title,setTitle]=useState('');const [doi,setDoi]=useState('');const [style,setStyle]=useState('apa');
  const sources=useInfiniteQuery({queryKey:key,initialPageParam:null as string|null,
    queryFn:({pageParam,signal})=>request<{items:Source[];nextCursor:string|null}>(`${base}${pageParam?`?cursor=${encodeURIComponent(pageParam)}`:''}`,undefined,signal),getNextPageParam:page=>page.nextCursor??undefined,refetchInterval:5000});
  const citations=useInfiniteQuery({queryKey:[...key,'citations',style],initialPageParam:null as string|null,
    queryFn:({pageParam,signal})=>request<{items:{id:string;inText:string;footnote:string;bibliography:string}[];nextCursor:string|null}>(`${base}/citations?style=${style}${pageParam?`&cursor=${encodeURIComponent(pageParam)}`:''}`,undefined,signal),getNextPageParam:page=>page.nextCursor??undefined});
  const search=useMutation({mutationFn:()=>request<Normalized[]>(`${base}/search`,{query})});
  const save=useMutation({mutationFn:(source:Source['metadata'])=>request(base,source),onSuccess:()=>{void cache.invalidateQueries({queryKey:key});}});
  const remove=useMutation({mutationFn:(id:string)=>request(`${base}/${id}/remove`,{}),onSuccess:()=>{void cache.invalidateQueries({queryKey:key});}});
  const canWrite=workspace.role!=='viewer';
  return <section aria-label={ui("Research library")} className="space-y-4"><h2 className="text-xl font-semibold">{ui("Research and citations")}</h2>
    <form onSubmit={e=>{e.preventDefault();search.mutate();}}><label>{ui("Search academic sources ")}<input required maxLength={300} value={query} onChange={e=>setQuery(e.target.value)}/></label><button disabled={search.isPending}>{ui("Search sources")}</button></form>
    {search.isSuccess && !search.data.length && <p>{ui("No results returned. Try a different query; a provider may be unavailable.")}</p>}
    <ul>{search.data?.map((source,index)=><li className="my-3 rounded border p-3" key={`${source.provider}:${source.externalId}:${index}`}><p>{source.title}</p><p>{source.authors.join(', ')} {source.year}</p><SourceMetadata provenance={source.provenance} openAccess={source.openAccess}/>{canWrite && <button disabled={save.isPending} onClick={()=>save.mutate({title:source.title,authors:source.authors,year:source.year,doi:source.doi,url:source.url,journal:source.journal,content:source.abstract??'',provider:source.provider,externalId:source.externalId,provenance:source.provenance,openAccess:source.openAccess})}>{ui("Save source")}</button>}</li>)}</ul>
    {canWrite && <form onSubmit={e=>{e.preventDefault();save.mutate({title,doi:doi||undefined,authors:[],content:'',provider:'manual'});}}><label>{ui("Source title ")}<input required maxLength={1000} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>{ui("DOI (optional) ")}<input maxLength={1000} value={doi} onChange={e=>setDoi(e.target.value)}/></label><button disabled={save.isPending}>{ui("Add reference")}</button></form>}
    {save.isSuccess && <p role="status">{ui("Source saved.")}</p>}
    {[sources.error,citations.error,search.error,save.error,remove.error].filter(Boolean).map((error,i)=><p role="alert" key={i}>{error!.message}</p>)}
    <h3>{ui("Saved sources")}</h3><ul>{sources.data?.pages.flatMap(page=>page.items).map(source=><li className="my-3 rounded border p-3" key={source.id}><p>{source.metadata.title}</p><p>{source.metadata.doi}</p><SourceMetadata provenance={source.metadata.provenance} openAccess={source.metadata.openAccess}/>{canWrite && <button disabled={remove.isPending} onClick={async ()=>{if(await confirmAction('Delete this saved source?'))remove.mutate(source.id);}}>{ui("Delete source")}</button>}</li>)}</ul>
    {sources.hasNextPage && <button disabled={sources.isFetchingNextPage} onClick={()=>void sources.fetchNextPage()}>{ui("More sources")}</button>}
    <label>{ui("Citation style ")}<select value={style} onChange={e=>setStyle(e.target.value)}>{['apa','mla','ieee','chicago'].map(value=><option key={value}>{value}</option>)}</select></label>
    <ol>{citations.data?.pages.flatMap(page=>page.items).map(item=><li key={item.id} className="my-3"><p>{item.inText}</p><p>{item.footnote}</p><p>{item.bibliography}</p></li>)}</ol>
    {citations.hasNextPage && <button disabled={citations.isFetchingNextPage} onClick={()=>void citations.fetchNextPage()}>{ui("More citations")}</button>}
  </section>;
}
