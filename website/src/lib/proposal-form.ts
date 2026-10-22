export type ProposalPair = { objective: string; question: string };
export type ProposalDraft = { objectives: string[]; questions: string[]; methodology: string };
export function resolveProposalDraft(saved: { researchObjectives?: string[]; researchQuestions?: string[]; methodology?: string }, pairs: ProposalPair[] | null, methodology: string | undefined) {
  const rows = pairs ?? Array.from({ length: Math.max(1, saved.researchObjectives?.length ?? 0, saved.researchQuestions?.length ?? 0) }, (_, i) => ({ objective: saved.researchObjectives?.[i] ?? "", question: saved.researchQuestions?.[i] ?? "" }));
  return { pairs: rows, draft: { objectives: rows.map(p => p.objective), questions: rows.map(p => p.question), methodology: methodology ?? saved.methodology ?? "" } };
}
export function proposalInputKey(revision: number, studyType: string, context: string, draft: ProposalDraft) {
  return JSON.stringify({ revision, studyType, context, draft });
}
