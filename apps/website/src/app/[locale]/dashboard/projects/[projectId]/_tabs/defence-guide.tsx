"use client";
import {confirmAction} from "@/lib/app-dialogs";


import {useUiText} from "@/i18n/use-ui-text";
import { useState } from "react";
import { useAction, useMutation, useQuery, usePaginatedQuery } from "@/lib/postgres/project-api";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { errorMessage } from "@/lib/utils";
import {Link as Link} from "@/i18n/navigation";
import { ProposalPlanEditor } from "./proposal-plan-editor";

const field = "mt-1 w-full rounded border border-border bg-background p-3 text-sm";

export function DefenceGuide({ projectId }: { projectId: Id<"academicProjects"> }) {
  const ui = useUiText();

  const project = useQuery(api.academicProjects.get, { projectId });
  const chapters = useQuery(api.outlines.list, { projectId });
  const { results: sources, status: sourceStatus, loadMore } = usePaginatedQuery(api.researchSources.listPageForWorkspace, project ? { workspaceId: project.workspaceId } : "skip", { initialNumItems: 50 });
  const savedSource = useQuery(api.researchSources.get, project?.defence?.data ? { sourceId: project.defence.data.sourceId } : "skip");
  const recordData = useMutation(api.academicProjects.recordDefenceData);
  const prepareBook = useMutation(api.academicProjects.prepareDefenceBook);
  const [busy, setBusy] = useState(false);
  const [sourceId, setSourceId] = useState<string | undefined>(undefined);
  const [analysis, setAnalysis] = useState("");
  const [evidenceRevision, setEvidenceRevision] = useState<number | null>(null);
  if (!project?.defence || !chapters) return <p>{ui("Loading defence guide…")}</p>;
  const workflow = project.defence;
  const attested = evidenceRevision === workflow.revision;
  const selectedSourceId = sourceId ?? workflow.data?.sourceId ?? "";
  const availableSources = savedSource && !sources.some(s => s._id === savedSource._id) ? [savedSource, ...sources] : sources;
  const approved = chapters.filter(c => c.approvedAt !== undefined).length;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); toast.success("Saved."); } catch (e) { toast.error(errorMessage(e, "Could not save.")); }
    finally { setBusy(false); }
  };
  return <div className="space-y-6">
    <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
      <h2 className="font-semibold">{ui("Your ")}{workflow.chapters}{ui("-chapter defence book")}</h2>
      <p className="mt-2 text-sm">{approved}{ui(" of ")}{workflow.chapters}{ui(" chapters approved · ")}{workflow.planConfirmed ? ui("Research plan confirmed") : ui("Start by confirming your plan")}</p>
      {(evidenceRevision !== null && !attested) && <p className="mt-2 text-sm">{ui("The book changed since your last confirmation. Review the current plan and evidence before confirming again.")}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{ui("Approvals record your workspace review, not university or supervisor acceptance. Editing a chapter reopens it and later chapters. Approved chapter drafts here are separate from copies edited in the document editor.")}</p>
    </div>
    <ProposalPlanEditor project={project} chapters={chapters} />
    <section className="space-y-3 rounded-xl border border-border p-4">
      <h2 className="font-semibold">{ui("2. Prepare your evidence before results")}</h2>
      <p className="text-sm">{workflow.studyType === "empirical" ? ui("Upload an anonymized research or analysis report (PDF/DOCX), then select its saved source. Do not upload identifying participant information.") : ui("Save a source from your literature research and describe the evidence and synthesis you actually performed.")} <Link className="text-primary underline" href="/dashboard/research">{ui("Open Research")}</Link></p>
      <p className="text-xs text-muted-foreground">{ui("SomVerba records your evidence and attestation; it cannot verify that research was performed. Missing results must stay missing, never be invented.")}</p>
      {workflow.data && <p className="text-sm text-primary">{ui("Evidence recorded. Replacing it reopens results and later chapter approvals.")}</p>}
      <label className="block text-sm">{ui("Evidence source")}<select className={field} value={selectedSourceId} onChange={e => setSourceId(e.target.value)}><option value="">{ui("Select a saved source")}</option>{availableSources.filter(s => workflow.studyType === "literature" || s.fileId).map(s => <option value={s._id} key={s._id}>{s.title}</option>)}</select></label>
      <Button variant="outline" disabled={sourceStatus !== "CanLoadMore"} onClick={() => loadMore(50)}>{sourceStatus === "LoadingMore" ? ui("Loading sources…") : ui("Load more sources")}</Button>
      <label className="block text-sm">{ui("Actual analysis and findings")}<textarea className={field} rows={5} maxLength={12000} value={analysis} onChange={e => setAnalysis(e.target.value)} placeholder={ui("Describe where the evidence came from, what you analyzed, actual findings, and limitations. Do not enter hypothetical results.")} /></label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={attested} onChange={e => setEvidenceRevision(e.target.checked ? workflow.revision : null)} />{ui(" These notes describe genuine research evidence, not fabricated or example data.")}</label>
      <Button disabled={busy || !workflow.planConfirmed || !selectedSourceId || !analysis.trim() || !attested} onClick={() => void run(() => recordData({ projectId, expectedRevision: evidenceRevision!, sourceId: selectedSourceId as Id<"researchSources">, analysis, attested }))}>{ui("Save evidence and analysis")}</Button>
    </section>
    <section className="space-y-3">
      <h2 className="font-semibold">{ui("3. Draft, review, and approve each chapter")}</h2>
      {chapters.map(c => <Chapter key={c._id} section={c} revision={workflow.revision}
        locked={!workflow.planConfirmed || chapters.some(prior => prior.order < c.order && prior.approvedAt === undefined) || (c.order >= (workflow.chapters === 5 ? 3 : 4) && !workflow.data)} />)}
    </section>
    <section className="space-y-3 rounded-xl border border-border p-4">
      <h2 className="font-semibold">{ui("4. Prepare your approved chapter draft")}</h2>
      <p className="text-sm">{ui("Check every claim and reference, add your university’s preliminary pages, references and appendices, and apply its formatting. Practice explaining your problem, methods, findings, limitations, and contribution.")}</p>
      <Button disabled={busy || approved !== workflow.chapters} onClick={() => void run(async () => {
        const text = await prepareBook({ projectId });
        const [{ Packer }, { defenceBookDocument }] = await Promise.all([import("docx"), import("@/lib/export-defence-book")]);
        const url = URL.createObjectURL(await Packer.toBlob(defenceBookDocument(text)));
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = "defence-book-draft.docx"; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })}>{ui("Download approved chapters (.docx)")}</Button>
    </section>
  </div>;
}

function Chapter({ section, revision, locked }: { section: {
  _id: Id<"outlineSections">; title: string; order: number; generatedText?: string; approvedAt?: number;
}; revision: number; locked: boolean }) {
  const ui = useUiText();

  const save = useMutation(api.outlines.update);
  const approve = useMutation(api.outlines.approveChapter);
  const draft = useAction(api.ai.projectActions.draftSection);
  const [edit, setEdit] = useState<{ text: string; revision: number } | null>(null);
  const text = edit?.text ?? section.generatedText ?? "";
  const [reviewedRevision, setReviewedRevision] = useState<number | null>(null);
  const checked = reviewedRevision === revision;
  const [busy, setBusy] = useState(false);
  const dirty = text !== (section.generatedText ?? "");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); try { await fn(); } catch (e) { toast.error(errorMessage(e, "Chapter action failed.")); } finally { setBusy(false); }
  };
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer font-medium">{ui("Chapter ")}{section.order + 1}: {section.title} · {section.approvedAt !== undefined ? ui("Approved") : locked ? ui("Waiting for prerequisites") : ui("Needs review")}</summary>
    {locked && <p className="mt-3 text-sm">{ui("Confirm the plan, approve preceding chapters, and supply real evidence before results.")}</p>}
    <label className="mt-3 block text-sm">{ui("Chapter draft")}<textarea className={field} rows={12} maxLength={100000} disabled={locked || busy} value={text} onChange={e => { setEdit(previous => ({ text: e.target.value, revision: previous?.revision ?? revision })); setReviewedRevision(null); }} /></label>
    {edit && edit.revision !== revision && <p className="mt-2 text-sm">{ui("The book changed while you were editing. Your unsaved text is preserved. Copy any changes you need, then ")}<button className="underline" onClick={() => setEdit(null)}>{ui("reload the current draft")}</button>.</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      <Button disabled={locked || busy || !dirty} onClick={() => void run(async () => { await save({ sectionId: section._id, expectedRevision: edit?.revision ?? revision, patch: { generatedText: text, status: "drafted" } }); setEdit(null); })}>{ui("Save draft")}</Button>
      <Button variant="outline" disabled={locked || busy || dirty} onClick={async () => { if (!section.generatedText || (await confirmAction("Replace this chapter draft and reopen its approvals?"))) void run(() => draft({ sectionId: section._id })); }}>{ui("Draft with AI")}</Button>
    </div>
    <label className="mt-3 flex gap-2 text-sm"><input type="checkbox" disabled={locked || busy || dirty} checked={checked} onChange={e => setReviewedRevision(e.target.checked ? revision : null)} />{ui(" I reviewed the saved text, evidence, and citations for this chapter.")}</label>
    <Button className="mt-3" disabled={locked || busy || dirty || !checked || !text.trim()} onClick={() => void run(() => approve({ sectionId: section._id, expectedRevision: revision, confirmed: checked }))}>{ui("Approve chapter")}</Button>
  </details>;
}
