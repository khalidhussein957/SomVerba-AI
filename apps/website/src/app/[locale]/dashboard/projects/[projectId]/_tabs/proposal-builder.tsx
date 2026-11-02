"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { proposalInputKey, type ProposalDraft } from "@/lib/proposal-form";
import { useState } from "react";
import { useAction } from "@/lib/postgres/project-api";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

export type Proposal = { objectives: string[]; questions: string[]; methodology: string; assumptions: string[]; nextSteps: string[] };
export function ProposalBuilder({ projectId, revision, studyType, currentDraft, context, suggestion, onContext, onSuggestion, onApply }: {
  projectId: Id<"academicProjects">; revision: number; studyType: "empirical" | "literature";
  currentDraft: ProposalDraft;
  context: string;
  suggestion: { revision: number; proposal: Proposal; studyType: "empirical" | "literature"; inputKey: string } | undefined;
  onContext: (context: string) => void;
  onSuggestion: (suggestion: { revision: number; proposal: Proposal; studyType: "empirical" | "literature"; inputKey: string }) => void;
  onApply: (proposal: Proposal) => void;
}) {
  const ui = useUiText();

  const generate = useAction(api.ai.projectActions.buildProposal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputKey = proposalInputKey(revision, studyType, context, currentDraft);
  const stale = suggestion && suggestion.inputKey !== inputKey;
  return <section className="my-4 space-y-3 rounded-lg border border-border p-4">
    <h3 className="font-semibold">{ui("Build your proposal from your title and rules")}</h3>
    <p className="text-sm text-muted-foreground">{ui("Start with suggestions, then refine the objectives, questions and methods below. You can leave the context blank if you only have a title. Context, suggestions and edits save as a draft. Confirming the research plan is a separate step.")}</p>
    <label className="block text-sm">{ui("What else do you know? (optional)")}<textarea className="mt-1 w-full rounded border border-border bg-background p-3 text-sm" rows={4} maxLength={4000} value={context} disabled={busy}
        onChange={e => onContext(e.target.value)} placeholder={ui("What problem do you want to understand? Who or what will you study? Which data or publications can you access? What time, location or resource limits apply? You can also request changes to an earlier suggestion.")} />
    </label>
    <p className="text-xs text-muted-foreground">{ui("Selected approach: ")}{studyType === "empirical" ? ui("Empirical research") : ui("Literature-based research")}{ui(". Change the study approach below if needed.")}</p>
    <Button variant="outline" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { const result = await generate({ projectId, expectedRevision: revision, studyType, context, currentDraft, previousProposal: suggestion?.proposal }); onSuggestion({ ...result, studyType, inputKey }); }
      catch (e) { setError(errorMessage(e, "Could not build a proposal. Your existing plan is unchanged; you can edit it manually or retry.")); }
      finally { setBusy(false); }
    }}>{busy ? ui("Developing proposal…") : suggestion ? ui("Generate another suggestion") : ui("Help me develop my proposal")}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {suggestion && <div className="space-y-3 text-sm">
      <h4 className="font-medium">{ui("Suggested objectives and matching questions")}</h4>
      <ol className="list-decimal space-y-2 pl-5">{suggestion.proposal.objectives.map((objective, i) => <li key={i}><p>{objective}</p><p className="text-muted-foreground">{ui("Question: ")}{suggestion.proposal.questions[i]}</p></li>)}</ol>
      <h4 className="font-medium">{ui("Proposed methodology")}</h4><p className="whitespace-pre-wrap">{suggestion.proposal.methodology}</p>
      <h4 className="font-medium">{ui("Assumptions and decisions to check")}</h4>
      {suggestion.proposal.assumptions.length ? <ul className="list-disc pl-5">{suggestion.proposal.assumptions.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p>{ui("Check feasibility and university requirements with your supervisor.")}</p>}
      <h4 className="font-medium">{ui("Next steps")}</h4><ul className="list-disc pl-5">{suggestion.proposal.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ul>
      {stale && <p role="alert">{ui("The plan, study approach, context or editable draft changed. Generate a fresh suggestion before using it.")}</p>}
      <Button disabled={busy || !!stale} onClick={() => onApply(suggestion.proposal)}>{ui("Use suggestion in editable plan fields")}</Button>
      <p className="text-xs text-muted-foreground">{ui("This replaces the objectives, questions and methodology in the form. Review every field and resolve assumptions before confirming. It does not approve chapters or certify that research has been performed.")}</p>
    </div>}
  </section>;
}
