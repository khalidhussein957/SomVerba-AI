"use client";

import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import { collab, getVersion, sendableSteps } from "prosemirror-collab";
import { Step } from "@tiptap/pm/transform";
import { EditorState } from "@tiptap/pm/state";
import { EditorSession } from "./editor-session";
import { DocumentRecovery } from "./document-recovery";
import { DocumentDiscussions } from "./discussions";
import { PostgresEditorToolbar } from "./editor-toolbar";
import { validateEditorTables } from '@/lib/postgres/table-validation';
import { HttpError, request } from "@/lib/postgres/client";
import type { DocumentChanges, DocumentSnapshot, Project, StepBatch } from "@/lib/postgres/contracts";
import { postgresEditorExtensions, postgresEditorSchema } from "@/lib/postgres/editor-schema";
import { freshEditor, readEditorRecovery } from "@/lib/postgres/editor-recovery";
import { correctedSteps } from "@/lib/postgres/editor-retry";
import { rebasePreservingPending } from "@/lib/postgres/editor-rebase";
import { CollabCursors, collabCursorsKey, type RemoteCursor } from "@/components/editor/extensions/collab-cursors";

type EditorDocument = Pick<Project, "id" | "role" | "archived">;
export type PendingEditorRecovery = { userId: string; documentId: string; raw: string };
const pendingEditors = new Set<() => PendingEditorRecovery | null>();
export function capturePendingEditors() {
  return Array.from(pendingEditors, capture => capture()).filter((value): value is PendingEditorRecovery => value !== null);
}
export async function canLeavePostgresEditor() {
  return !document.querySelector('[data-editor-recovery-failed="true"]') || await confirmAction("Browser recovery is unavailable. Leave and risk losing unsaved document edits?");
}
export type EditorSyncState = {version:number;pending:boolean};
export type EditorControls={editor:Editor;flush:()=>Promise<number>;refresh:()=>Promise<unknown>;pending:boolean};
type RenderEditor=(controls:EditorControls)=>ReactNode;
function EditorRenderer({render,...controls}:EditorControls&{render:RenderEditor}) {return render(controls);}
export function PostgresEditor({ project, userId, resource = "projects", onSyncState,renderEditor }: { project: EditorDocument; userId: string; resource?: "projects" | "documents"; onSyncState?: (value:EditorSyncState)=>void;renderEditor?:RenderEditor }) {
  const ui = useUiText();

  const query = useQuery({ queryKey: ["postgres", userId, project.id, "document"],
    queryFn: async () => {
      const snapshot=await request<DocumentSnapshot>(`${resource}/${project.id}/document`);
      validateEditorTables(postgresEditorSchema.nodeFromJSON(snapshot.content));
      return snapshot;
    } });
  if (query.error && !query.data) return <><p role="alert">{query.error.message}</p><DocumentRecovery userId={userId} id={project.id}/></>;
  if (!query.data) return <p>{ui("Loading shared notes…")}</p>;
  return <EditorSession key={`${userId}:${project.id}`} base={`postgres-editor:v1:${userId}:${project.id}`}>{(key, onPending) =>
    <SharedEditor key={key} recoveryKey={key} onPending={onPending} onSyncState={onSyncState} resource={resource} project={project} userId={userId} snapshot={query.data} renderEditor={renderEditor} />}</EditorSession>;
}
function SharedEditor({ project, userId, snapshot, recoveryKey, onPending, resource, onSyncState,renderEditor }: { project: EditorDocument; resource: "projects" | "documents"; userId: string; snapshot: DocumentSnapshot; recoveryKey: string; onPending: (value: boolean) => void; onSyncState?: (value:EditorSyncState)=>void;renderEditor?:RenderEditor }) {
  const ui = useUiText();

  const [initial] = useState(() => {
    try {
      const key = recoveryKey;
      const raw = localStorage.getItem(key);
      const recovered = readEditorRecovery(raw);
      return { key, recovery: recovered ?? freshEditor(snapshot), warning: raw && !recovered ? "Unreadable editor recovery was preserved. Export it before continuing." : "" };
    } catch { return { key: recoveryKey, recovery: freshEditor(snapshot), warning: "Browser recovery is unavailable. Keep this tab open until saved." }; }
  });
  const confirmed = useRef(postgresEditorSchema.nodeFromJSON(initial.recovery.content));
  const [message, setMessage] = useState(initial.warning || "Connecting shared notes…");
  const [storageWarning, setStorageWarning] = useState(initial.warning);
  const [hasPending,setHasPending] = useState(false);
  useEffect(() => {
    if (!storageWarning || !hasPending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload",warn);
    return () => window.removeEventListener("beforeunload",warn);
  },[storageWarning,hasPending]);
  const batch = useRef<StepBatch | null>(null);
  const sending = useRef(false);
  const blocked = useRef(false);
  const [rejected, setRejected] = useState(false);
  const restored = useRef(false);
  const [ready, setReady] = useState(false);
  const [denied, setDenied] = useState(false);
  const [conflict,setConflict] = useState(false);
  const editable = !conflict && !denied && project.role !== "viewer" && !project.archived && !initial.warning.startsWith("Unreadable");
  const cursor = useMutation({ mutationFn: (value: { anchor: number; head: number; version: number }) =>
    request(`${resource}/${project.id}/cursors`, { ...value, sessionId: initial.recovery.clientId }) });
  const sendCursor = cursor.mutate;
  const editor = useEditor({ immediatelyRender: false, editable: editable && ready,
    content: initial.recovery.content,
    editorProps: { attributes: { class: "sv-postgres-editor sv-editor-root prose dark:prose-invert max-w-none min-h-48 rounded border p-4", "aria-label": "Shared document" } },
    extensions: [...postgresEditorExtensions,
      Extension.create({ name: "postgresCollab", addProseMirrorPlugins: () => [collab({ version: initial.recovery.version, clientID: initial.recovery.clientId })] }),
      // configure stores this callback; only cursor events invoke it.
      // eslint-disable-next-line react-hooks/refs
      CollabCursors.configure({ onCursor: value => { if (editable && !blocked.current) sendCursor(value); } }),
    ],
    onCreate({ editor }) {
      restored.current = true;
      if (initial.recovery.steps.length) {
        const tr = editor.state.tr;
        for (const json of initial.recovery.steps) tr.step(Step.fromJSON(editor.schema, json));
        editor.view.dispatch(tr);
      }
      setReady(true);
      onSyncState?.({version:getVersion(editor.state),pending:!!sendableSteps(editor.state)});
    },
    onTransaction({ editor }) {
      const pending = sendableSteps(editor.state);
      onSyncState?.({version:getVersion(editor.state),pending:!!pending});
      setHasPending(!!pending);
      onPending(!!pending);
      try {
        if (pending) localStorage.setItem(initial.key, JSON.stringify({ clientId: initial.recovery.clientId,
          version: getVersion(editor.state), content: confirmed.current.toJSON(), steps: pending.steps.map(s => s.toJSON()) }));
        else if (restored.current && !initial.warning.startsWith("Unreadable")) localStorage.removeItem(initial.key);
      } catch { setStorageWarning("Browser storage is full or unavailable. Keep this tab open until shared notes are saved."); }
    },
  });
  const changes = useQuery({ queryKey: ["postgres", userId, project.id, "steps", initial.recovery.clientId],
    enabled: !!editor && ready, refetchInterval: 1000, refetchIntervalInBackground: true,
    queryFn: async () => {
      const from = getVersion(editor!.state);
      return { ...await request<DocumentChanges>(`${resource}/${project.id}/steps?version=${from}`), from };
    } });
  useEffect(() => {
    if (!editor) return;
    const capture = () => {
      const pending = sendableSteps(editor.state);
      return pending ? {userId,documentId:project.id,raw:JSON.stringify({
        clientId:initial.recovery.clientId,version:getVersion(editor.state),
        content:confirmed.current.toJSON(),steps:pending.steps.map(step => step.toJSON()),
      })} : null;
    };
    pendingEditors.add(capture);
    return () => { pendingEditors.delete(capture); };
  },[editor,userId,project.id,initial.recovery.clientId]);
  const cursors = useQuery({ queryKey: ["postgres", userId, project.id, "cursors"],
    queryFn: () => request<RemoteCursor[]>(`${resource}/${project.id}/cursors`), refetchInterval: 2000 });
  const submit = useMutation({ mutationFn: (value: StepBatch) => request<{ version: number }>(`${resource}/${project.id}/steps`, value) });
  const submitSteps = submit.mutateAsync;
  const refresh = changes.refetch;
  const resume=useMutation({mutationFn:async()=>{
    const access=await request<EditorDocument>(`${resource}/${project.id}`);
    if(access.role==="viewer" || access.archived) throw new Error("Editing access has not been restored.");
  },onSuccess:()=>{
    if(!editor || editor.isDestroyed)return;
    setDenied(false);
    setMessage("Access verified. Resuming shared notes…");
  }});
  useEffect(()=>{
    // A permission check must never clear a conflict or a rejected-content pause.
    if(!denied && !conflict && !rejected) blocked.current=false;
  },[denied,conflict,rejected]);
  useEffect(() => {
    if (!editor || !ready || conflict || !changes.data || changes.data.from !== getVersion(editor.state)) return;
    const data = changes.data;
    if (data.steps.length) {
      const steps = data.steps.map(json => Step.fromJSON(editor.schema, json));
      const transaction = rebasePreservingPending(editor.state,steps,data.clientIds);
      if (!transaction) {
        blocked.current = true;
        editor.setEditable(false);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Mirror the imperative editor's rejected remote transaction in its recovery UI.
        setConflict(true);
        setMessage("Synchronization paused to protect unsaved edits.");
        return;
      }
      // The recovery document uses the shared schema instance. ProseMirror
      // node types from an editor's separate schema are not interchangeable.
      for (const json of data.steps) {
        const step = Step.fromJSON(postgresEditorSchema, json);
        const next = step.apply(confirmed.current);
        if (!next.doc) { setMessage("Could not synchronize. Your browser copy is preserved."); return; }
        confirmed.current = next.doc;
      }
      batch.current = null;
      editor.view.dispatch(transaction);
    }
    // The imperative editor has just consumed the server acknowledgement.
    if (!blocked.current) setMessage(sendableSteps(editor.state) ? "Saving shared notes…" : "Shared notes saved.");
  }, [editor, ready, changes.data, conflict]);
  useEffect(() => { if (editor && cursors.data) editor.view.dispatch(editor.state.tr.setMeta(collabCursorsKey, cursors.data)); }, [editor, cursors.data]);
  useEffect(() => { if (editor) editor.setEditable(editable && ready); }, [editor, editable, ready]);
  useEffect(() => {
    if (!editor || !editable || !ready) return;
    const timer = setInterval(async () => {
      if (sending.current || blocked.current || editor.isDestroyed) return;
      const pending = sendableSteps(editor.state);
      if (!pending) return;
      batch.current ??= { version: pending.version, clientId: initial.recovery.clientId,
        requestId: crypto.randomUUID(), steps: pending.steps.slice(0, 200).map(step => step.toJSON()) };
      sending.current = true;
      try {
        await submitSteps(batch.current);
        await refresh();
      } catch (error) {
        if (error instanceof HttpError && error.status === 409) { batch.current = null; await refresh(); }
        else { setMessage(error instanceof Error ? error.message : "Offline: your edits remain in this browser.");
          if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 429) {
            blocked.current = true;
            if ([400, 413, 422].includes(error.status)) setRejected(true);
            else { setDenied(true); editor.setEditable(false); }
          } }
      } finally { sending.current = false; }
    }, 500);
    const heartbeat = setInterval(() => { if (!editor.isDestroyed && !blocked.current) sendCursor({ anchor: editor.state.selection.anchor, head: editor.state.selection.head, version: getVersion(editor.state) }); }, 15000);
    return () => { clearInterval(timer); clearInterval(heartbeat); };
  }, [editor, editable, ready, initial.recovery.clientId, submitSteps, refresh, sendCursor]);
  function retryCorrected() {
    if (!editor || sending.current || !rejected) return;
    // Only explicit server rejections permit replacing the pending batch. For
    // ambiguous network failures we retain the original idempotent request.
    const base = editor.schema.nodeFromJSON(confirmed.current.toJSON());
    const steps = correctedSteps(base, editor.state.doc, sendableSteps(editor.state)?.steps ?? []);
    const plugin = collab({ version: getVersion(editor.state), clientID: initial.recovery.clientId });
    const state = EditorState.create({ schema: editor.schema,
      doc: base,
      plugins: editor.state.plugins.map(p => p.spec.key === plugin.spec.key ? plugin : p) });
    editor.view.updateState(state);
    batch.current = null;
    const tr = state.tr;
    for (const step of steps) tr.step(step);
    editor.view.dispatch(tr);
    blocked.current = false;
    setRejected(false);
    setMessage("Saving corrected shared notes…");
  }
  function exportCurrent() {
    if (!editor) return;
    const raw = initial.warning.startsWith("Unreadable") ? localStorage.getItem(initial.key) : JSON.stringify({
      clientId: initial.recovery.clientId, version: getVersion(editor.state), content: confirmed.current.toJSON(),
      steps: sendableSteps(editor.state)?.steps.map(step => step.toJSON()) ?? [],
    });
    if (!raw) return;
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "shared-notes-recovery.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function preserveAndReload() {
    if (!editor) return;
    const raw=JSON.stringify({clientId:initial.recovery.clientId,version:getVersion(editor.state),content:confirmed.current.toJSON(),
      steps:sendableSteps(editor.state)?.steps.map(step=>step.toJSON()) ?? []});
    try {
      localStorage.setItem(initial.key,raw);
      if (localStorage.getItem(initial.key)!==raw) throw new Error("Recovery not stored");
      // A fresh editor must use a new client ID; the old copy remains available for export/review.
      sessionStorage.removeItem(`postgres-editor:v1:${userId}:${project.id}`);
    } catch {setStorageWarning("Could not preserve recovery. Export your current notes before leaving this page.");return;}
    window.location.reload();
  }
  const flush=useCallback(async()=>{
    if(!editor)throw new Error('Editor is loading');

      const deadline=Date.now()+20000;
      while(sendableSteps(editor.state)){
        if(blocked.current || editor.isDestroyed || Date.now()>deadline)throw new Error('Save pending edits before continuing. Your recovery copy is preserved.');
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      return getVersion(editor.state);

  },[editor]);
  const status=hasPending && message==='Shared notes saved.'?'Saving shared notes…':message;
  return <section data-editor-recovery-failed={!!storageWarning && hasPending}>
    <p role="status" data-testid="editor-status" className={renderEditor && !hasPending && !changes.error ? "sr-only" : "mb-3 text-sm text-muted-foreground"}>{changes.error?.message ?? status}</p>
    {denied && !conflict && !rejected && <p role="alert">{ui("Editing stopped after an access error. Your unsaved edits are preserved. ")}<button disabled={resume.isPending} onClick={()=>resume.mutate()}>{ui("Check access and resume editing")}</button></p>}
    {resume.error && <p role="alert">{resume.error.message}</p>}
    {conflict && <p role="alert">{ui("A remote change would discard unsaved edits. Your editor and recovery have been kept unchanged. Export your notes, or ")}<button onClick={preserveAndReload}>{ui("Preserve recovery and reload latest")}</button>{ui(" to continue with the server document.")}</p>}
    {rejected && <p role="alert">{ui("The server rejected these notes. Correct the content, then ")}<button onClick={retryCorrected}>{ui("Retry corrected notes")}</button>{ui(". Your browser copy is preserved.")}</p>}
    {storageWarning && <p role="alert">{storageWarning}</p>}<p>{cursors.data?.map(c => c.name).join(", ")}</p>
    {editor && renderEditor ? <EditorRenderer render={renderEditor} editor={editor} pending={hasPending} refresh={refresh} flush={flush}/> : <>
      {editor && <PostgresEditorToolbar editor={editor} editable={editable && ready}/>}
      <EditorContent editor={editor} />
      {resource==="documents" && editor && <DocumentDiscussions id={project.id} userId={userId} editor={editor} editable={editable && ready}/>}
    </>}
    <details open={hasPending || !!storageWarning || !!changes.error || denied || conflict || rejected} className="mt-4 text-xs text-muted-foreground">
      <summary className="cursor-pointer py-2">{ui("Export current notes recovery")}</summary>
      <button className="min-h-11 underline underline-offset-4" onClick={exportCurrent}>{ui("Export current notes recovery")}</button>
    </details>
    </section>;
}
