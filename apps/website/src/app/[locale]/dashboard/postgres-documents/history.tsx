"use client";
import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/postgres/client";
import { postgresEditorSchema } from "@/lib/postgres/editor-schema";
import type { DocumentVersion, VersionPage } from "@/server/postgres/document-history";
import type { PostgresDocument } from "@/server/postgres/documents";
import type { EditorSyncState } from "../../postgres/editor";

export function DocumentHistory({doc,userId,sync}:{doc:PostgresDocument;userId:string;sync:EditorSyncState|null}) {
  const ui = useUiText();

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
  return <section aria-label={ui("Document history")} className="space-y-3">
    <h3>{ui("Version history")}</h3>
    <p>{ui("Save a version before a major edit. Restoring also saves a checkpoint of the current title and text.")}</p>
    {sync?.pending && <p>{ui("Wait for your current edits to save before saving or restoring a version.")}</p>}
    {doc.role!=="viewer" && <form onSubmit={event=>{event.preventDefault();if(sync)save.mutate({requestId:crypto.randomUUID(),expectedVersion:sync.version,expectedRevision:doc.revision,label});}}>
      <label>{ui("Version label ")}<input maxLength={100} value={label} disabled={save.isPending} onChange={event=>setLabel(event.target.value)}/></label>
      <button disabled={disabled}>{ui("Save version")}</button>
    </form>}
    {list.data?.pages.flatMap(page=>page.items).map(version=><p key={version.id}>
      <button onClick={()=>{restore.reset();setSelected({id:version.id,requestId:crypto.randomUUID(),expectedVersion:sync?.version ?? -1,expectedRevision:doc.revision});}}>
        {ui("View version: ")}{version.label || version.source} — {new Date(version.created_at).toLocaleString()}
      </button>
    </p>)}
    {list.hasNextPage && <button disabled={list.isFetching} onClick={()=>void list.fetchNextPage()}>{ui("Load older versions")}</button>}
    {preview.data && selected && <section aria-label={ui("Selected version")}>
      <h4>{preview.data.title}</h4>
      <pre className="whitespace-pre-wrap">{postgresEditorSchema.nodeFromJSON(preview.data.content).textBetween(0,postgresEditorSchema.nodeFromJSON(preview.data.content).content.size,"\n")}</pre>
      {doc.role!=="viewer" && <button disabled={disabled || selected.expectedVersion<0} onClick={async ()=>{
        if((await confirmAction("Restore this saved title and content? A checkpoint of the current document will be kept.")))restore.mutate(selected);
      }}>{ui("Restore selected version")}</button>}
    </section>}
    {(list.error || preview.error || save.error || restore.error) && <p role="alert">{(list.error || preview.error || save.error || restore.error)?.message}</p>}
    {save.error && save.variables && <button disabled={disabled} onClick={()=>save.mutate(save.variables!)}>{ui("Retry save version")}</button>}
    {save.isSuccess && <p role="status">{ui("Version saved.")}</p>}
    {restore.isSuccess && <p role="status">{ui("Version restored. Connected editors will synchronize.")}</p>}
  </section>;
}
