"use client";

import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useState } from "react";
import { z } from "zod";
import { useDefenceRecovery } from "@/lib/postgres/use-defence-recovery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/postgres/client";
import type { DefenceState, Project } from "@/lib/postgres/contracts";
const revisionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const chapterDraft = z.object({ text: z.string().max(100000), revision: revisionSchema }).strict();
const evidenceDraft = z.object({ reportId: z.string().max(200), analysis: z.string().max(12000), revision: revisionSchema }).strict();

export function DefenceBook({ userId, project }: { userId: string; project: Project }) {
  const ui = useUiText();

  const cache = useQueryClient();
  const query = useQuery({ queryKey: ["postgres", userId, "defence", project.id],
    queryFn: ({ signal }) => request<DefenceState>(`projects/${project.id}/defence`, undefined, signal), refetchInterval: 1500 });
  const evidenceRecovery = useDefenceRecovery(`defence-evidence:${userId}:${project.id}`,
    (value): value is z.infer<typeof evidenceDraft> => evidenceDraft.safeParse(value).success);
  const evidenceEdit = evidenceRecovery.value;
  const [attested, setAttested] = useState<number>();
  const [fileError, setFileError] = useState("");
  const mutation = useMutation({ mutationFn: ({ path, body }: { path: string; body: unknown }) =>
    request<{ text?: string }>(`projects/${project.id}/${path}`, body),
  onSuccess: () => cache.invalidateQueries({ queryKey: ["postgres", userId] }) });
  const data = query.data;
  if (!data) return <p role="status">{query.error?.message ?? "Loading defence chapters…"}</p>;
  const { reportId, analysis } = evidenceEdit ?? data.evidence ?? { reportId: "", analysis: "" };
  const disabled = project.role === "viewer" || project.archived || mutation.isPending;
  return <section className="space-y-4"><h2 className="text-xl">{ui("Defence book")}</h2>
    {!data.confirmed_plan && <p>{ui("Complete, save and confirm the research plan above to start your chapters.")}</p>}
    {data.completed && <p role="status">{ui("Every chapter is approved. Your book is ready.")}</p>}
    {query.error && <p role="alert">{ui("Could not refresh the book. Keep unsaved chapter edits open.")}</p>}
    <ReportReader userId={userId} projectId={project.id} reports={data.reports} />
    <fieldset disabled={disabled} data-chapter-recovery-failed={evidenceRecovery.failed} className="space-y-3"><legend>{ui("Real research evidence")}</legend>
      {evidenceEdit && <p role="status">{ui("Unsaved evidence edits are kept in this tab. Record evidence before closing the tab.")}</p>}
      {evidenceRecovery.failed && <p role="alert">{ui("Evidence recovery storage is unavailable. Record or copy your analysis before leaving this page.")}</p>}
      {evidenceEdit && evidenceEdit.revision !== data.revision && <p role="alert">{ui("The book changed while you were editing evidence. Copy your edits before loading the recorded evidence.")}</p>}
      {data.evidence && <div aria-label={ui("Recorded research evidence")}><p>{ui("Recorded report: ")}{data.reports.find(r => r.id === data.evidence!.reportId)?.name ?? data.evidence.reportId}</p><p>{data.evidence.analysis}</p></div>}
      <p>{ui("Upload your own UTF-8 plain-text research or analysis report (up to 500 KB). Keep the original data and consent records. An upload does not verify the truth of its contents.")}</p>
      <label>{ui("Research report")}<input type="file" accept=".txt,text/plain" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        setFileError("");
        try {
          if (file.size > 500000) throw new Error("Research reports must be at most 500 KB");
          const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          await mutation.mutateAsync({ path: "reports", body: { name: file.name, content } });
        } catch (error) { setFileError(error instanceof Error ? error.message : "Could not read report"); }
      }} /></label>
      {fileError && <p role="alert">{fileError}</p>}
      <label>{ui("Evidence report")}<select value={reportId} onChange={e => { evidenceRecovery.update({ reportId: e.target.value, analysis, revision: evidenceEdit?.revision ?? data.revision }); setAttested(undefined); }}><option value="">{ui("Choose a report")}</option>{data.reports.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>{ui("Analysis notes")}<textarea maxLength={12000} value={analysis} onChange={e => { evidenceRecovery.update({ reportId, analysis: e.target.value, revision: evidenceEdit?.revision ?? data.revision }); setAttested(undefined); }} /></label>
      <label><input type="checkbox" checked={attested === data.revision} onChange={e => setAttested(e.target.checked ? data.revision : undefined)} />{ui(" I confirm this evidence is genuine and accurately described")}</label>
      <button disabled={!data.confirmed_plan || !reportId || !analysis.trim() || attested !== data.revision} onClick={async () => {
        const saved = evidenceEdit;
        try {
          await mutation.mutateAsync({ path: "evidence", body: { expectedRevision: saved?.revision ?? data.revision, reportId, analysis, attested: true } });
          if (saved) evidenceRecovery.clear(saved);
          setAttested(undefined);
        } catch { /* Keep evidence recovery on failed or conflicting writes. */ }
      }}>{ui("Record research evidence")}</button>
      {evidenceEdit && <button onClick={async () => { if (await confirmAction("Discard unsaved evidence edits and load recorded evidence?")) { evidenceRecovery.clear(); setAttested(undefined); } }}>{ui("Load recorded evidence")}</button>}
    </fieldset>
    {data.chapters.map(chapter => <Chapter key={chapter.position} storageKey={`defence-chapter:${userId}:${project.id}:${chapter.position}`} chapter={chapter} revision={data.revision} disabled={disabled}
      save={(body, approve) => mutation.mutateAsync({ path: approve ? "approve-chapter" : "chapter", body })} />)}
    <button disabled={disabled || !data.chapters.length || data.chapters.some(c => !c.approved_at)} onClick={async () => {
      try {
        const result = await mutation.mutateAsync({ path: "prepare-book", body: { expectedRevision: data.revision } });
        if (!result.text) return;
        const url = URL.createObjectURL(new Blob([result.text], { type: "text/plain;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = "defence-book.txt"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { /* Mutation displays the error and leaves chapter edits intact. */ }
    }}>{ui("Prepare and download approved book")}</button>
    {mutation.error && <p role="alert">{mutation.error.message}</p>}
  </section>;
}

function ReportReader({ userId, projectId, reports }: { userId: string; projectId: string; reports: DefenceState["reports"] }) {
  const ui = useUiText();

  const [selected, setSelected] = useState("");
  const report = useQuery({ queryKey: ["postgres", userId, "report", projectId, selected],
    queryFn: ({ signal }) => request<{ id: string; name: string; content: string }>(`projects/${projectId}/reports/${encodeURIComponent(selected)}`, undefined, signal),
    enabled: !!selected });
  return <section aria-label={ui("Uploaded research reports")}>
    {reports.map(r => <button key={r.id} onClick={() => setSelected(r.id)}>{ui("View report: ")}{r.name}</button>)}
    {selected && report.isPending && <p role="status">{ui("Loading report…")}</p>}
    {report.error && <p role="alert">{ui("Could not load report: ")}{report.error.message}</p>}
    {report.data && !report.error && <div><h3>{report.data.name}</h3><pre className="whitespace-pre-wrap break-words" aria-label={ui("Research report contents")}>{report.data.content}</pre>
      <button onClick={() => {
        const url = URL.createObjectURL(new Blob([report.data.content], { type: "text/plain;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = "research-report.txt"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>{ui("Download research report")}</button>
    </div>}
  </section>;
}

function Chapter({ chapter, revision, disabled, save, storageKey }: {
  storageKey: string;
  chapter: DefenceState["chapters"][number]; revision: number; disabled: boolean;
  save: (body: unknown, approve: boolean) => Promise<unknown>;
}) {
  const ui = useUiText();

  const recovery = useDefenceRecovery(storageKey,
    (value): value is z.infer<typeof chapterDraft> => chapterDraft.safeParse(value).success);
  const edit = recovery.value;
  const storageFailed = recovery.failed;
  const [reviewed, setReviewed] = useState<number>();
  const text = edit?.text ?? chapter.content;
  return <fieldset disabled={disabled} data-chapter-recovery-failed={storageFailed} className="space-y-2 border p-3"><legend>{ui("Chapter ")}{chapter.position + 1}: {chapter.title}</legend>
    <p>{chapter.approved_at ? ui("Approved") : ui("Awaiting approval")}</p>
    {edit && <p role="status">{ui("Unsaved chapter edits are kept in this tab for refresh and navigation. Save your chapter before closing the tab.")}</p>}
    {storageFailed && <p role="alert">{ui("Chapter recovery storage is unavailable. Save or copy your chapter before leaving this page.")}</p>}
    <label>{ui("Chapter ")}{chapter.position + 1}{ui(" text")}<textarea maxLength={100000} value={text}
      onChange={e => { setReviewed(undefined); recovery.update({ text: e.target.value, revision: edit?.revision ?? revision }); }} /></label>
    {edit && edit.revision !== revision && <p role="alert">{ui("The book changed while you were editing. Copy your edits before loading the latest chapter.")}</p>}
    <button disabled={!edit} onClick={async () => {
      const saved = edit!;
      try { await save({ expectedRevision: saved.revision, position: chapter.position, content: saved.text }, false); recovery.clear(saved); }
      catch { /* Preserve local text on a failed save. */ }
    }}>{ui("Save chapter ")}{chapter.position + 1}</button>
    {edit && <button onClick={async () => { if (await confirmAction("Discard these unsaved chapter edits and load the latest saved chapter?")) { recovery.clear(); setReviewed(undefined); } }}>{ui("Load latest chapter")}</button>}
    <label><input type="checkbox" disabled={!!edit} checked={reviewed === revision} onChange={e => setReviewed(e.target.checked ? revision : undefined)} />{ui(" I reviewed saved chapter ")}{chapter.position + 1}</label>
    <button disabled={!!edit || reviewed !== revision || !chapter.content.trim()} onClick={() => { void save({ expectedRevision: revision, position: chapter.position, reviewed: true }, true).catch(() => {}); }}>{ui("Approve chapter ")}{chapter.position + 1}</button>
  </fieldset>;
}
