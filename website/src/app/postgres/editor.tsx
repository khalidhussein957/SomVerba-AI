"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { EditorContent, useEditor } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import { collab, getVersion, receiveTransaction, sendableSteps } from "prosemirror-collab";
import { Step } from "@tiptap/pm/transform";
import { EditorState } from "@tiptap/pm/state";
import { EditorSession } from "./editor-session";
import { HttpError, request } from "@/lib/postgres/client";
import type { DocumentChanges, DocumentSnapshot, Project, StepBatch } from "@/lib/postgres/contracts";
import { postgresEditorExtensions, postgresEditorSchema } from "@/lib/postgres/editor-schema";
import { freshEditor, readEditorRecovery } from "@/lib/postgres/editor-recovery";
import { correctedSteps } from "@/lib/postgres/editor-retry";
import { CollabCursors, collabCursorsKey, type RemoteCursor } from "@/components/editor/extensions/collab-cursors";

export function PostgresEditor({ project, userId }: { project: Project; userId: string }) {
  const query = useQuery({ queryKey: ["postgres", userId, project.id, "document"],
    queryFn: () => request<DocumentSnapshot>(`projects/${project.id}/document`) });
  if (query.error && !query.data) return <p role="alert">{query.error.message}</p>;
  if (!query.data) return <p>Loading shared notes…</p>;
  return <EditorSession base={`postgres-editor:v1:${userId}:${project.id}`}>{(key, onPending) =>
    <SharedEditor key={key} recoveryKey={key} onPending={onPending} project={project} userId={userId} snapshot={query.data} />}</EditorSession>;
}
function SharedEditor({ project, userId, snapshot, recoveryKey, onPending }: { project: Project; userId: string; snapshot: DocumentSnapshot; recoveryKey: string; onPending: (value: boolean) => void }) {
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
  const batch = useRef<StepBatch | null>(null);
  const sending = useRef(false);
  const blocked = useRef(false);
  const [rejected, setRejected] = useState(false);
  const restored = useRef(false);
  const [ready, setReady] = useState(false);
  const [denied, setDenied] = useState(false);
  const editable = !denied && project.role !== "viewer" && !project.archived && !initial.warning.startsWith("Unreadable");
  const cursor = useMutation({ mutationFn: (value: { anchor: number; head: number; version: number }) =>
    request(`projects/${project.id}/cursors`, { ...value, sessionId: initial.recovery.clientId }) });
  const sendCursor = cursor.mutate;
  const editor = useEditor({ immediatelyRender: false, editable: editable && ready,
    content: initial.recovery.content,
    editorProps: { attributes: { class: "sv-postgres-editor min-h-48 rounded border p-4", "aria-label": "Shared document" } },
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
    },
    onTransaction({ editor }) {
      const pending = sendableSteps(editor.state);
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
      return { ...await request<DocumentChanges>(`projects/${project.id}/steps?version=${from}`), from };
    } });
  const cursors = useQuery({ queryKey: ["postgres", userId, project.id, "cursors"],
    queryFn: () => request<RemoteCursor[]>(`projects/${project.id}/cursors`), refetchInterval: 2000 });
  const submit = useMutation({ mutationFn: (value: StepBatch) => request<{ version: number }>(`projects/${project.id}/steps`, value) });
  const submitSteps = submit.mutateAsync;
  const refresh = changes.refetch;
  useEffect(() => {
    if (!editor || !ready || !changes.data || changes.data.from !== getVersion(editor.state)) return;
    const data = changes.data;
    if (data.steps.length) {
      const steps = data.steps.map(json => Step.fromJSON(editor.schema, json));
      // The recovery document uses the shared schema instance. ProseMirror
      // node types from an editor's separate schema are not interchangeable.
      for (const json of data.steps) {
        const step = Step.fromJSON(postgresEditorSchema, json);
        const next = step.apply(confirmed.current);
        if (!next.doc) { setMessage("Could not synchronize. Your browser copy is preserved."); return; }
        confirmed.current = next.doc;
      }
      batch.current = null;
      editor.view.dispatch(receiveTransaction(editor.state, steps, data.clientIds));
    }
    // The imperative editor has just consumed the server acknowledgement.
    if (!blocked.current) setMessage(sendableSteps(editor.state) ? "Saving shared notes…" : "Shared notes saved.");
  }, [editor, ready, changes.data]);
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
  return <section><p role="status" data-testid="editor-status">{changes.error?.message ?? message}</p>
    <button onClick={exportCurrent}>Export current notes recovery</button>
    {rejected && <p role="alert">The server rejected these notes. Correct the content, then <button onClick={retryCorrected}>Retry corrected notes</button>. Your browser copy is preserved.</p>}
    {storageWarning && <p role="alert">{storageWarning}</p>}<p>{cursors.data?.map(c => c.name).join(", ")}</p><EditorContent editor={editor} /></section>;
}
