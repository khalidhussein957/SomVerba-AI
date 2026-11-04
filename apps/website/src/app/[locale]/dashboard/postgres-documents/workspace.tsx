"use client";
import {cancelAppDialog,confirmAction} from "@/lib/app-dialogs";

import {useLocale} from 'next-intl';
import {localePath,type Locale} from '@/i18n/paths';
import {useUiText} from "@/i18n/use-ui-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {useSearchParams} from "next/navigation";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HttpError, PostgresQueryProvider, request } from "@/lib/postgres/client";
import type { DocumentPage, PostgresDocument } from "@/server/postgres/documents";
import { AuthPanel } from "../../postgres/workspace";
import { PostgresEditor, canLeavePostgresEditor, capturePendingEditors, type PendingEditorRecovery } from "../../postgres/editor";
import type { EditorSyncState } from "../../postgres/editor";
import { DocumentHistory } from "./history";
import { DocumentAccess } from "./access";
import { DocumentRecovery } from "../../postgres/document-recovery";
import { DocumentInbox } from "../../postgres/discussions";

const home = "/dashboard/postgres-documents";
type Options = { google: boolean; github: boolean };
export function DocumentsWorkspace(options: Options) {
  return <PostgresQueryProvider><Session {...options} /></PostgresQueryProvider>;
}
function Session(options: Options) {
  const ui = useUiText();
  const locale=useLocale() as Locale;

  const cache = useQueryClient();
  const [recovery,setRecovery] = useState<PendingEditorRecovery[]>([]);
  const session = useQuery({ queryKey: ["postgres-session"], queryFn: async ({ signal }) => {
    const value = await request<{ user: { id: string; name: string; emailVerified: boolean } } | null>("auth/get-session",undefined,signal);
    // Capture before React unmounts the authenticated editor, even when storage is full.
    const pending = capturePendingEditors().filter(copy => !value?.user.emailVerified || copy.userId !== value.user.id);
    if (pending.length) setRecovery(previous => [...previous,...pending]);
    return value;
  }, retry:false });
  useEffect(() => {
    if (!recovery.length) return;
    const warn = (event: BeforeUnloadEvent) => {event.preventDefault();event.returnValue = "";};
    window.addEventListener("beforeunload",warn);
    return () => window.removeEventListener("beforeunload",warn);
  },[recovery]);
  function exportRecovery(copy: PendingEditorRecovery) {
    const url = URL.createObjectURL(new Blob([copy.raw],{type:"application/json"}));
    const link = document.createElement("a"); link.href = url; link.download = `document-${copy.documentId}-recovery.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  const signOut = useMutation({ mutationFn: () => request("auth/sign-out",{}), onSuccess: async () => {
    await cache.cancelQueries(); cache.clear(); window.location.assign(home);
  } });
  return <main className="mx-auto max-w-5xl space-y-5 p-6 [&_button]:rounded [&_button]:border [&_button]:p-2 [&_input]:rounded [&_input]:border [&_input]:p-2">
    <h1 className="text-2xl font-semibold">{ui("PostgreSQL documents")}</h1>
    <p>{ui("Collaborative documents with browser recovery. Advanced document tools remain in the existing editor.")}</p>
    {/* Crossing backends must remount the server authentication provider. */}
    <nav className="flex gap-4"><a href={localePath('/dashboard/documents',locale)}>{ui("Existing documents")}</a><a href={localePath('/postgres',locale)}>{ui("Defence projects")}</a></nav>
    {session.error && <p role="alert">{session.error.message}</p>}
    {recovery.length > 0 && <section aria-label={ui("Expired session recovery")}>
      <p role="alert">{ui("Your session ended with unsaved edits. Download your recovery before leaving this page. Signing in does not automatically restore this copy.")}</p>
      {recovery.map((copy,index) => <p key={index}>
        <button onClick={() => exportRecovery(copy)}>{ui("Download expired session recovery ")}{index + 1}</button>
      </p>)}
      <button onClick={async () => {if ((await confirmAction("Remove these recovery copies from memory? Download them first to keep your edits."))) setRecovery([]);}}>{ui("Dismiss expired session recovery")}</button>
    </section>}
    {session.isPending ? <p role="status">{ui("Loading session…")}</p> : session.error && !session.data ? null :
      !session.data?.user.emailVerified ? <AuthPanel {...options} callbackURL={home} /> : <>
        <p>{ui("Signed in as ")}{session.data.user.name}</p>
        <DocumentInbox userId={session.data.user.id}/>
        <button disabled={signOut.isPending} onClick={async () => { if (await canLeavePostgresEditor()) signOut.mutate(); }}>{ui("Sign out")}</button>
        {signOut.error && <p role="alert">{signOut.error.message}</p>}
        <Documents key={session.data.user.id} userId={session.data.user.id} />
      </>}
  </main>;
}
function Documents({ userId }: { userId: string }) {
  const ui = useUiText();

  const params = useSearchParams();
  const [selected,setSelected] = useState(params.get("document") ?? "");
  const historyIndex = useRef(0);
  const navigationRequest = useRef(0);
  useEffect(() => {
    historyIndex.current = window.history.state?.documentIndex ?? 0;
    window.history.replaceState({...window.history.state,documentIndex:historyIndex.current},"");
    let restoring = false;
    const pop = async (event: PopStateEvent) => {
      if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
      const next = event.state?.documentIndex;
      if (typeof next !== "number") return;
      // Stop the router synchronously: a custom dialog resolves after dispatch.
      event.stopImmediatePropagation();
      const request = ++navigationRequest.current;
      const target = new URL(window.location.href).searchParams.get("document") ?? "";
      const allowed = await canLeavePostgresEditor();
      if (request !== navigationRequest.current) return;
      if (!allowed) {
        restoring = true;
        window.history.go(historyIndex.current - next);
        return;
      }
      cancelAppDialog();
      historyIndex.current = next;
      setSelected(target);
    };
    window.addEventListener("popstate",pop,true);
    return () => {navigationRequest.current++;window.removeEventListener("popstate",pop,true);};
  },[]);
  const [title,setTitle] = useState("");
  const cache = useQueryClient();
  const key = ["postgres",userId,"documents"];
  const list = useInfiniteQuery({ queryKey:key, initialPageParam:null as string | null,
    queryFn: ({ signal,pageParam }) => request<DocumentPage>(`documents${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,undefined,signal),
    getNextPageParam: page => page.nextCursor, refetchInterval:1500 });
  async function open(id: string) {
    const request = ++navigationRequest.current;
    if (!await canLeavePostgresEditor() || request !== navigationRequest.current) return;
    cancelAppDialog();
    window.history.pushState({documentIndex:++historyIndex.current},"",id ? `${home}?document=${encodeURIComponent(id)}` : home);
    setSelected(id);
  }
  const create = useMutation({ mutationFn: () => request<PostgresDocument>("documents",{title}), onSuccess: async doc => {
    void cache.invalidateQueries({ queryKey:key }); await open(doc.id);
  } });
  if (selected) return <><button onClick={() => open("")}>{ui("All documents")}</button><Document key={selected} id={selected} userId={userId} /></>;
  return <section className="space-y-3"><form onSubmit={e => { e.preventDefault(); create.mutate(); }}>
    <label>{ui("Document title ")}<input required maxLength={500} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <button disabled={create.isPending}>{ui("Create document")}</button>
  </form>{(list.error || create.error) && <p role="alert">{(list.error || create.error)?.message}</p>}
    {Array.from(new Map(list.data?.pages.flatMap(page => page.items).map(doc => [doc.id,doc])).values()).map(doc => <p key={doc.id}><button onClick={() => open(doc.id)}>{doc.title}</button></p>)}
    {list.hasNextPage && <button disabled={list.isFetching} onClick={() => void list.fetchNextPage()}>{ui("Load more documents")}</button>}
  </section>;
}
function Document({ userId,id }: { userId:string; id:string }) {
  const ui = useUiText();

  const [sync,setSync]=useState<EditorSyncState|null>(null);
  const onSyncState=useCallback((value:EditorSyncState)=>setSync(previous=>previous?.version===value.version && previous.pending===value.pending ? previous : value),[]);
  const cache = useQueryClient();
  const key = ["postgres",userId,"document-info",id];
  const doc = useQuery({ queryKey:key, queryFn: ({ signal }) => request<PostgresDocument>(`documents/${id}`,undefined,signal), refetchInterval:1500 });
  const [title,setTitle] = useState<{value:string;revision:number} | null>(null); const [email,setEmail] = useState(""); const [role,setRole] = useState("editor");
  const rename = useMutation({ mutationFn: () => request(`documents/${id}/rename`,{title:title?.value,expectedRevision:title?.revision}),
    onSuccess: () => { setTitle(null); void cache.invalidateQueries({queryKey:key}); } });
  const share = useMutation({ mutationFn: () => request(`documents/${id}/share`,{email,role}) });
  if (!doc.data) return <><p role={doc.error ? "alert" : "status"}>{doc.error?.message ?? "Loading document…"}</p><DocumentRecovery userId={userId} id={id}/></>;
  const denied=doc.error instanceof HttpError && [401,403,404].includes(doc.error.status);
  const visibleDoc=denied ? {...doc.data,role:"viewer" as const} : doc.data;
  return <section className="space-y-4"><h2 className="text-xl">{doc.data.title}</h2>
    {doc.error && <p role="alert">{denied ? ui("Document access ended. Export any unsaved edits before leaving.") : ui("Connection interrupted. Unsaved edits remain in browser recovery.")}</p>}
    {visibleDoc.role !== "viewer" && <form onSubmit={e => {e.preventDefault();rename.mutate();}}>
      <label>{ui("New title ")}<input required maxLength={500} disabled={rename.isPending} value={title?.value ?? ""} onChange={e => setTitle({value:e.target.value,revision:title?.revision ?? doc.data.revision})} /></label><button disabled={rename.isPending}>{ui("Rename")}</button>
      {title && <button type="button" disabled={rename.isPending} onClick={() => {setTitle(null);rename.reset();}}>{ui("Discard title edit")}</button>}
    </form>}
    {visibleDoc.role === "admin" && <form onSubmit={e => {e.preventDefault();share.mutate();}}>
      <label>{ui("Collaborator email ")}<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>{ui("Role ")}<select value={role} onChange={e => setRole(e.target.value)}><option value="editor">{ui("Editor")}</option><option value="viewer">{ui("Viewer")}</option></select></label>
      <button disabled={share.isPending}>{ui("Share document")}</button>
    </form>}
    {(rename.error || share.error) && <p role="alert">{(rename.error || share.error)?.message}</p>}
    {share.isSuccess && <p role="status">{ui("Document shared.")}</p>}
    {visibleDoc.role === "admin" && <DocumentAccess id={id} userId={userId}/>}
    <PostgresEditor project={visibleDoc} userId={userId} resource="documents" onSyncState={onSyncState} />
    <DocumentHistory doc={visibleDoc} userId={userId} sync={sync}/>
  </section>;
}
