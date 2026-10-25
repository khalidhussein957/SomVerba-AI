"use client";
import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/postgres/client";
import { postgresEditorSchema } from "@/lib/postgres/editor-schema";
import type { DocumentVersion, VersionPage } from "@/server/postgres/document-history";
import type { PostgresDocument } from "@/server/postgres/documents";
import type { EditorSyncState } from "../../postgres/editor";

export function DocumentHistory({doc,userId,sync}:{doc:PostgresDocument;userId:string;sync:EditorSyncState|null}) {
  const cache=useQueryClient();
  const key=["postgres",userId,"history",doc.id];
  const [label,setLabel]=useState("");
  const [selected,setSelected]=useState<{id:string;requestId:string;expectedVersion:number;expectedRevision:number}|null>(null);
  const list=useInfiniteQuery({queryKey:key,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>request<VersionPage>(`documents/${doc.id}/versions${pageParam?`?cursor=${encodeURIComponent(pageParam)}`:""}`,undefined,signal),
    getNextPageParam:page=>page.nextCursor,refetchInterval:5000});
  const preview=useQuery({queryKey:[...key,selected?.id],enabled:!!selected,
    queryFn:({signal})=>request<DocumentVersion & {content:Record<string,unknown>}>(`documents/${doc.id}/versions/${selected!.id}`,undefined,signal)});
  const save=useMutation({mutationFn:(input:{requestId:string;expectedVersion:number;expectedRevision:number;label:string})=>request(`documents/${doc.id}/versions`,input),
    onSuccess:()=>{setLabel("");void cache.invalidateQueries({queryKey:key});}});
  const restore=useMutation({mutationFn:(input:NonNullable<typeof selected>)=>request(`documents/${doc.id}/versions/${input.id}/restore`,{
    requestId:input.requestId,expectedVersion:input.expectedVersion,expectedRevision:input.expectedRevision}),
    onSuccess:()=>{setSelected(null);void cache.invalidateQueries({queryKey:["postgres",userId]});}});
  const disabled=!sync || sync.pending || doc.role==="viewer" || doc.archived || save.isPending || restore.isPending;
  return <section aria-label="Document history" className="space-y-3">
    <h3>Version history</h3>
    <p>Save a version before a major edit. Restoring also saves a checkpoint of the current title and text.</p>
    {sync?.pending && <p>Wait for your current edits to save before saving or restoring a version.</p>}
    {doc.role!=="viewer" && <form onSubmit={event=>{event.preventDefault();if(sync)save.mutate({requestId:crypto.randomUUID(),expectedVersion:sync.version,expectedRevision:doc.revision,label});}}>
      <label>Version label <input maxLength={100} value={label} disabled={save.isPending} onChange={event=>setLabel(event.target.value)}/></label>
      <button disabled={disabled}>Save version</button>
    </form>}
    {list.data?.pages.flatMap(page=>page.items).map(version=><p key={version.id}>
      <button onClick={()=>{restore.reset();setSelected({id:version.id,requestId:crypto.randomUUID(),expectedVersion:sync?.version ?? -1,expectedRevision:doc.revision});}}>
        View version: {version.label || version.source} — {new Date(version.created_at).toLocaleString()}
      </button>
    </p>)}
    {list.hasNextPage && <button disabled={list.isFetching} onClick={()=>void list.fetchNextPage()}>Load older versions</button>}
    {preview.data && selected && <section aria-label="Selected version">
      <h4>{preview.data.title}</h4>
      <pre className="whitespace-pre-wrap">{postgresEditorSchema.nodeFromJSON(preview.data.content).textBetween(0,postgresEditorSchema.nodeFromJSON(preview.data.content).content.size,"\n")}</pre>
      {doc.role!=="viewer" && <button disabled={disabled || selected.expectedVersion<0} onClick={()=>{
        if(window.confirm("Restore this saved title and content? A checkpoint of the current document will be kept."))restore.mutate(selected);
      }}>Restore selected version</button>}
    </section>}
    {(list.error || preview.error || save.error || restore.error) && <p role="alert">{(list.error || preview.error || save.error || restore.error)?.message}</p>}
    {save.error && save.variables && <button disabled={disabled} onClick={()=>save.mutate(save.variables!)}>Retry save version</button>}
    {save.isSuccess && <p role="status">Version saved.</p>}
    {restore.isSuccess && <p role="status">Version restored. Connected editors will synchronize.</p>}
  </section>;
}
