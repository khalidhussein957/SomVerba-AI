"use client";
import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HttpError, request } from "@/lib/postgres/client";
import type { DocumentMember, MemberPage } from "@/server/postgres/documents";

export function DocumentAccess({id,userId}:{id:string;userId:string}) {
  const ui = useUiText();

  const cache=useQueryClient();
  const key=["postgres",userId,"document-members",id];
  const members=useInfiniteQuery({queryKey:key,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>request<MemberPage>(`documents/${id}/members${pageParam?`?cursor=${encodeURIComponent(pageParam)}`:""}`,undefined,signal),
    getNextPageParam:page=>page.nextCursor,refetchInterval:1500});
  const change=useMutation({mutationFn:(input:{userId:string;expectedRole:"editor"|"viewer";role:"editor"|"viewer"|null})=>request(`documents/${id}/members`,input),
    onSettled:()=>cache.invalidateQueries({queryKey:key})});
  const denied=members.error instanceof HttpError && [401,403,404].includes(members.error.status);
  function update(member:DocumentMember,role:"editor"|"viewer"|null) {
    if(member.role==="admin")return;
    change.mutate({userId:member.userId,expectedRole:member.role,role});
  }
  return <section aria-label={ui("Document access")} className="space-y-2">
    <h3>{ui("Document access")}</h3>
    <p>{ui("Administrators manage access. Removing a collaborator blocks future reads and writes; copies they already downloaded remain theirs.")}</p>
    {(members.error || change.error) && <p role="alert">{(members.error || change.error)?.message}</p>}
    {members.isPending && <p role="status">{ui("Loading collaborators…")}</p>}
    {!denied && Array.from(new Map(members.data?.pages.flatMap(page=>page.items).map(member=>[member.userId,member])).values()).map(member=>
      <section key={member.userId} aria-label={`Access for ${member.email}`}>
        <p>{member.name} ({member.email})</p>
        {member.role==="admin" ? <p>{ui("Administrator")}</p> : <>
          <label>{ui("Access role ")}<select aria-label={`Role for ${member.email}`} value={member.role} disabled={change.isPending}
            onChange={event=>update(member,event.target.value as "editor"|"viewer")}>
            <option value="editor">{ui("Editor")}</option><option value="viewer">{ui("Viewer")}</option>
          </select></label>
          <button disabled={change.isPending} onClick={async ()=>{
            if((await confirmAction(`Remove ${member.email} from this document?`)))update(member,null);
          }}>{ui("Remove collaborator")}</button>
        </>}
      </section>)}
    {!denied && members.hasNextPage && <button disabled={members.isFetching} onClick={()=>void members.fetchNextPage()}>{ui("Load more collaborators")}</button>}
  </section>;
}
