import { parseProposalJson } from './project-parsers';
export type ProposalDraftValue = {
  baseRevision: number; context: string; studyType: 'empirical' | 'literature';
  pairs: { objective: string; question: string }[];
  methodology: string; chapterTitles: string[];
  suggestion?: { revision: number; proposal: ReturnType<typeof parseProposalJson>;
    studyType: 'empirical' | 'literature'; inputKey: string };
};
export function validateProposalDraft(value: ProposalDraftValue) {
  if (!value || (value.studyType !== "empirical" && value.studyType !== "literature") || typeof value.context !== "string" || typeof value.methodology !== "string" || !Array.isArray(value.pairs) || !Array.isArray(value.chapterTitles) ||
    !Number.isSafeInteger(value.baseRevision) || value.baseRevision < 0 || value.context.length > 4000 ||
    value.pairs.length < 1 || value.pairs.length > 10 || value.pairs.some(p => typeof p.objective !== "string" || typeof p.question !== "string" || p.objective.length > 1000 || p.question.length > 1000) ||
    value.methodology.length > 8000 || value.chapterTitles.length > 7 || value.chapterTitles.some(t => typeof t !== "string" || t.length > 1000)) throw new Error("Proposal draft exceeds the supported limits");
  // Field bounds cap the entire payload. A second JSON-length cap rejected
  // supported drafts, especially when JSON escapes expanded their input key.
  // The key contains at most 32,000 input characters, each escaping to <=6,
  // plus a small fixed JSON envelope (under 200,000 characters in total).
  if (value.suggestion) {
    if (!Number.isSafeInteger(value.suggestion.revision) || value.suggestion.revision < 0 || typeof value.suggestion.inputKey !== "string" || value.suggestion.inputKey.length > 200000 ||
      (value.suggestion.studyType !== "empirical" && value.suggestion.studyType !== "literature")) throw new Error("Invalid saved suggestion");
    parseProposalJson(JSON.stringify(value.suggestion.proposal));
  }
}
