"use client";
import {confirmAction} from "@/lib/app-dialogs";

import {useUiText} from "@/i18n/use-ui-text";
import { useState } from "react";
import { useMutation, useQuery } from "@/lib/postgres/project-api";
import type { FunctionReturnType } from "@/lib/postgres/project-api";
import { api } from "@/lib/postgres/project-api";
import { Button } from "@/components/ui/button";
import { resolveProposalDraft } from "@/lib/proposal-form";
import { errorMessage } from "@/lib/utils";
import { ProposalBuilder } from "./proposal-builder";
import { useProposalAutosave } from "./use-proposal-autosave";

type Props = { project: NonNullable<FunctionReturnType<typeof api.academicProjects.get>>; chapters: FunctionReturnType<typeof api.outlines.list> };
const field = "mt-1 w-full rounded border border-border bg-background p-3 text-sm";
export function ProposalPlanEditor(props: Props) {
  const ui = useUiText();

  const user = useQuery(api.users.currentUser, {});
  if (!user) return <p>{ui("Loading proposal draft…")}</p>;
  return <Editor key={`${props.project._id}:${user._id}`} {...props} userId={user._id} />;
}
function Editor({project, chapters, userId}: Props & {userId:string}) {
  const ui = useUiText();

  const workflow = project.defence!;
  const initial = resolveProposalDraft(project, null, undefined);
  const { value, update, message, loadSaved, retrySave, recoveries, restoreRecovery, switching } = useProposalAutosave(project._id, userId, project.proposalDraft, {
    baseRevision: workflow.revision, context: "", studyType: workflow.studyType,
    pairs: initial.pairs, methodology: initial.draft.methodology, chapterTitles: chapters.map(c => c.title),
  });
  const confirm = useMutation(api.academicProjects.confirmDefencePlan);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const draft = { objectives:value.pairs.map(p=>p.objective), questions:value.pairs.map(p=>p.question), methodology:value.methodology };
  // Review applies to the submitted plan, not merely the workflow revision.
  // Remote draft adoption bypasses edit(), so compare the content on every render.
  const reviewKey = JSON.stringify({ revision: workflow.revision, studyType: value.studyType, ...draft, chapterTitles: value.chapterTitles });
  const planReviewed = reviewed === reviewKey;
  const edit: typeof update = patch => { update(patch); setReviewed(null); };
  return <fieldset disabled={switching}><details open={!workflow.planConfirmed} className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer font-semibold">{ui("1. Develop and confirm your research plan")}</summary>
    <p className="my-3 whitespace-pre-wrap text-sm">{project.universityGuidelines}</p>
    <p role="status" className="text-sm">{message}</p>
    <div className="my-2 flex gap-2"><Button variant="outline" onClick={retrySave}>{ui("Retry saving")}</Button><Button variant="outline" onClick={async () => { if((await confirmAction("Discard this browser's edits and load the draft saved to the project? Copy anything you need first."))) loadSaved(); }}>{ui("Load saved draft")}</Button></div>
    {recoveries.length > 0 && <details className="my-3 rounded border border-border p-3">
      <summary className="cursor-pointer text-sm">{ui("Other browser recovery copies (")}{recoveries.length})</summary>
      <p className="my-2 text-xs text-muted-foreground">{ui("Each editing session keeps its own copy. Opening one preserves this session’s recovery and checks it against the saved project version.")}</p>
      {recoveries.map((copy,i)=><div key={copy.key} className="my-2 flex items-center gap-2 text-sm"><span>{ui("Copy ")}{i+1}: {copy.recovery.value.context.slice(0,80) || "Proposal edits"}</span><Button variant="outline" onClick={async ()=>{if((await confirmAction("Open this recovery copy? Your current browser recovery is kept separately."))) restoreRecovery(copy.key);}}>{ui("Open recovery")}</Button></div>)}
    </details>}
    {value.baseRevision !== workflow.revision && <p role="alert" className="text-sm">{ui("The project changed since this draft began. Your work is preserved; check it against the current rules before confirming.")}</p>}
    <p className="text-sm text-muted-foreground">{ui("Adapt chapter titles to your university. Results belong in chapter ")}{workflow.chapters === 5 ? 4 : 5}{ui(". Draft saving never approves a plan or chapter.")}</p>
    <ProposalBuilder projectId={project._id} revision={workflow.revision} studyType={value.studyType} currentDraft={draft}
      context={value.context} suggestion={value.suggestion} onContext={context=>edit({context})} onSuggestion={suggestion=>update({suggestion})}
      onApply={proposal=>edit({pairs:proposal.objectives.map((objective,i)=>({objective,question:proposal.questions[i]})),methodology:proposal.methodology})} />
    <fieldset disabled={busy} className="grid gap-3">
      <label className="text-sm">{ui("Study approach")}<select className={field} value={value.studyType} onChange={e=>edit({studyType:e.target.value as typeof value.studyType})}><option value="empirical">{ui("Empirical: collect or analyze real data")}</option><option value="literature">{ui("Literature-based: analyze published evidence")}</option></select></label>
      {value.pairs.map((pair,i)=><fieldset key={i} className="space-y-2 rounded border border-border p-3">
        <legend className="px-1 text-sm">{ui("Objective and question ")}{i+1}</legend>
        <label className="block text-sm">{ui("Objective")}<input className={field} maxLength={1000} value={pair.objective} onChange={e=>edit({pairs:value.pairs.map((p,j)=>j===i?{...p,objective:e.target.value}:p)})} /></label>
        <label className="block text-sm">{ui("Matching research question")}<input className={field} maxLength={1000} value={pair.question} onChange={e=>edit({pairs:value.pairs.map((p,j)=>j===i?{...p,question:e.target.value}:p)})} /></label>
        <Button variant="outline" disabled={value.pairs.length===1} onClick={()=>edit({pairs:value.pairs.filter((_,j)=>j!==i)})}>{ui("Remove pair")}</Button>
      </fieldset>)}
      <Button variant="outline" disabled={value.pairs.length>=10} onClick={()=>edit({pairs:[...value.pairs,{objective:"",question:""}]})}>{ui("Add objective and question")}</Button>
      <label className="text-sm">{ui("Methodology")}<textarea className={field} rows={3} maxLength={8000} value={value.methodology} onChange={e=>edit({methodology:e.target.value})} /></label>
      {value.chapterTitles.map((title,i)=><label key={i} className="text-sm">{ui("Chapter ")}{i+1}<input className={field} maxLength={1000} value={title} onChange={e=>edit({chapterTitles:value.chapterTitles.map((t,j)=>j===i?e.target.value:t)})} /></label>)}
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={planReviewed} onChange={e=>setReviewed(e.target.checked?reviewKey:null)} />{ui(" I have checked the plan and structure against the current university rules.")}</label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={busy || !planReviewed} onClick={async()=>{
        if (busy || !planReviewed) return;
        setBusy(true); setError("");
        try { await confirm({projectId:project._id,expectedRevision:workflow.revision,studyType:value.studyType,...draft,chapterTitles:value.chapterTitles}); update({baseRevision:workflow.revision+1}); setReviewed(null); }
        catch(e) {setError(errorMessage(e,"Could not confirm the plan."));} finally {setBusy(false);}
      }}>{ui("Confirm plan ")}{workflow.planConfirmed ? ui("and reopen approvals/evidence") : ""}</Button>
    </fieldset>
  </details></fieldset>;
}
