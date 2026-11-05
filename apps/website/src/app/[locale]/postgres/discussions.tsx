"use client";

import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import type { Node } from "@tiptap/pm/model";
import {useSearchParams} from "next/navigation";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HttpError, request } from "@/lib/postgres/client";
import { buildMentionToken } from "../../../../../../shared/mention-refs";
import type { CommentMessagesPage, CommentThread, DiscussionCommand, DiscussionPage, Notification } from "@/server/postgres/discussions";

export function DocumentDiscussions({id,userId,editor,editable}:{id:string;userId:string;editor:Editor;editable:boolean}) {
  const ui = useUiText();

  const params=useSearchParams();
  const [selected,setSelected]=useState(params.get("thread")??"");
  const [body,setBody]=useState("");
  const [replies,setReplies]=useState<Record<string,string>>({});
  const [pending,setPending]=useState<Record<string,DiscussionCommand>>({});
  const uncertain=useRef(new Set<string>());
  const reply=replies[selected]??"";
  const requestKey=(input:DiscussionCommand)=>input.kind==="create"?"create":input.kind==="reply"?`reply:${input.threadId}`:input.requestId;
  const anchor=useRef<{requestId:string;doc:Node;from:number;to:number}|null>(null);
  const cache=useQueryClient();
  const key=["postgres",userId,"comments",id];
  const list=useInfiniteQuery({queryKey:key,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>request<DiscussionPage<CommentThread>>(`documents/${id}/comments${pageParam?`?cursor=${pageParam}`:""}`,undefined,signal),
    getNextPageParam:page=>page.nextCursor,refetchInterval:1500});
  const messages=useInfiniteQuery({queryKey:[...key,selected],initialPageParam:null as string|null,enabled:!!selected,
    queryFn:({signal,pageParam})=>request<CommentMessagesPage>(`documents/${id}/comments/${encodeURIComponent(selected)}${pageParam?`?cursor=${pageParam}`:""}`,undefined,signal),
    getNextPageParam:page=>page.nextCursor,refetchInterval:1500});
  const people=useQuery({queryKey:["postgres",userId,"people",id],queryFn:({signal})=>request<{id:string;name:string}[]>(`documents/${id}/people`,undefined,signal),refetchInterval:5000});
  const change=useMutation({mutationFn:(input:DiscussionCommand)=>request<{id:string}>(`documents/${id}/comments`,input),
    onSuccess:(result,input)=>{
      uncertain.current.delete(input.requestId);
      setPending(previous=>{const next={...previous};delete next[requestKey(input)];return next;});
      if(input.kind==="create") {
        setBody(previous=>previous===input.body?"":previous);setSelected(result.id);
        const saved=anchor.current;
        // A retry may receive the original acknowledgement; never anchor to newer text.
        if(saved?.requestId===input.requestId) {
          if(!editor.isDestroyed && editor.isEditable && saved.from!==saved.to && editor.state.doc.eq(saved.doc))editor.chain().setTextSelection({from:saved.from,to:saved.to}).setComment(result.id).run();
          anchor.current=null;
        }
      }
      if(input.kind==="reply")setReplies(previous=>previous[input.threadId]===input.body?{...previous,[input.threadId]:""}:previous);
      if(input.kind==="delete" && selected===input.threadId)setSelected("");
      // Keep revision-dependent controls pending until both thread queries refresh.
      return cache.invalidateQueries({queryKey:key});
    },onError:(error,input)=>{
      // A transport/server failure may have committed. Keep its exact payload.
      const rejected=error instanceof HttpError && error.status>=400 && error.status<500 && error.status!==408;
      // A later rejection cannot disprove an earlier ambiguous commit.
      if(!rejected)uncertain.current.add(input.requestId);
      if(rejected && !uncertain.current.has(input.requestId))
        setPending(previous=>{const next={...previous};delete next[requestKey(input)];return next;});
    }});
  function submit(input:DiscussionCommand) {
    const key=requestKey(input);
    const saved=pending[key]??input;
    setPending(previous=>({...previous,[key]:saved}));
    change.mutate(saved);
  }
  const threads=list.data?.pages.flatMap(page=>page.items)??[];
  const thread=messages.data?.pages[0].thread ?? threads.find(row=>row.id===selected);
  const disabled=!editable || change.isPending;
  return <section aria-label={ui("Document comments")} className="space-y-3">
    <h3>{ui("Comments")}</h3>
    {editable && <form onSubmit={event=>{
      event.preventDefault();
      if(pending.create){submit(pending.create);return;}
      const {from,to}=editor.state.selection;
      const before=editor.state.doc;
      const quote=before.textBetween(from,to,"\n").slice(0,4000);
      const requestId=crypto.randomUUID();anchor.current={requestId,doc:before,from,to};
      submit({kind:"create",requestId,body,quote});
    }}>
      <label>{ui("New comment ")}<textarea required maxLength={8000} disabled={disabled || !!pending.create} value={body} onChange={event=>setBody(event.target.value)}/></label>
      <label>{ui("Mention in comment ")}<select value="" disabled={disabled || !!pending.create} onChange={event=>{
        const person=people.data?.find(p=>p.id===event.target.value);if(person)setBody(value=>`${value}${value?" ":""}${buildMentionToken(person.name,person.id)} `);
      }}><option value="">{ui("Choose a collaborator")}</option>{people.data?.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <button disabled={disabled}>{ui("Add comment")}</button>
    </form>}
    {(list.error || messages.error || change.error || people.error) && <p role="alert">{(list.error || messages.error || change.error || people.error)?.message}</p>}
    {Object.keys(pending).length>0 && !change.isPending && <p>{ui("Retry the pending comment or reply to confirm whether it was saved.")}</p>}
    {change.error && change.variables && <button disabled={disabled} onClick={()=>submit(change.variables!)}>{ui("Retry comment action")}</button>}
    {threads.map(row=><p key={row.id}><button onClick={()=>setSelected(row.id)}>{ui("Comment by ")}{row.author}: {row.quote || "Document discussion"}{row.resolved_at?ui(" (resolved)"):""}</button></p>)}
    {list.hasNextPage && <button disabled={list.isFetching} onClick={()=>void list.fetchNextPage()}>{ui("Load older comments")}</button>}
    {selected && <section aria-label={ui("Selected comment")} className="space-y-2">
      {thread?.quote && <blockquote>{thread.quote}</blockquote>}
      {messages.data?.pages.flatMap(page=>page.items).map(message=><p key={message.id}><strong>{message.author}: </strong>{message.body}</p>)}
      {messages.hasNextPage && <button disabled={messages.isFetching} onClick={()=>void messages.fetchNextPage()}>{ui("Load more replies")}</button>}
      {editable && <form onSubmit={event=>{event.preventDefault();submit({kind:"reply",threadId:selected,requestId:crypto.randomUUID(),body:reply});}}>
        <label>{ui("Reply ")}<textarea required maxLength={8000} disabled={disabled || !!pending[`reply:${selected}`]} value={reply} onChange={event=>setReplies(previous=>({...previous,[selected]:event.target.value}))}/></label><button disabled={disabled}>{ui("Send reply")}</button>
      </form>}
      {thread && editable && <>
        <button disabled={disabled} onClick={()=>change.mutate({kind:"resolve",threadId:selected,requestId:crypto.randomUUID(),expectedRevision:thread.revision,resolved:!thread.resolved_at})}>{thread.resolved_at?ui("Reopen comment"):ui("Resolve comment")}</button>
        <label>{ui("Assigned collaborator ")}<select value={thread.assignee_id??""} disabled={disabled} onChange={event=>change.mutate({kind:"assign",threadId:selected,requestId:crypto.randomUUID(),expectedRevision:thread.revision,assigneeId:event.target.value||null})}>
          <option value="">{ui("Unassigned")}</option>{people.data?.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <button disabled={disabled} onClick={async ()=>{if(await confirmAction("Delete this comment and its replies?"))change.mutate({kind:"delete",threadId:selected,requestId:crypto.randomUUID(),expectedRevision:thread.revision});}}>{ui("Delete comment")}</button>
      </>}
    </section>}
  </section>;
}

export function DocumentInbox({userId}:{userId:string}) {
  const ui = useUiText();

  const cache=useQueryClient();const key=["postgres",userId,"notifications"];
  const list=useInfiniteQuery({queryKey:key,initialPageParam:null as string|null,
    queryFn:({signal,pageParam})=>request<DiscussionPage<Notification>>(`notifications${pageParam?`?cursor=${pageParam}`:""}`,undefined,signal),
    getNextPageParam:page=>page.nextCursor,refetchInterval:3000});
  const read=useMutation({mutationFn:(id:string|null)=>request("notifications",{id}),onSuccess:()=>cache.invalidateQueries({queryKey:key})});
  return <details><summary>{ui("Document notifications")}</summary>
    {(list.error || read.error) && <p role="alert">{(list.error || read.error)?.message}</p>}
    <button disabled={read.isPending} onClick={()=>read.mutate(null)}>{ui("Mark all document notifications read")}</button>
    {list.data?.pages.flatMap(page=>page.items).map(item=><p key={item.id}>
      <a href={`/dashboard/postgres-documents?document=${encodeURIComponent(item.document_id)}&thread=${encodeURIComponent(item.thread_id)}`}>{item.kind}: {item.preview}</a>
      {!item.read_at && <button disabled={read.isPending} onClick={()=>read.mutate(item.id)}>{ui("Mark notification read")}</button>}
    </p>)}
    {list.hasNextPage && <button disabled={list.isFetching} onClick={()=>void list.fetchNextPage()}>{ui("Load older notifications")}</button>}
  </details>;
}
