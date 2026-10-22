import { expect, test } from "vitest";
import { proposalInputKey, resolveProposalDraft } from "./proposal-form";
const saved = { researchObjectives: ["Saved objective"], researchQuestions: ["Saved question?"], methodology: "Saved method" };

test("saved proposal fields are editable values and untouched fields follow refreshed data", () => {
  expect(resolveProposalDraft(saved, null, undefined).draft).toEqual({ objectives: saved.researchObjectives, questions: saved.researchQuestions, methodology: saved.methodology });
  expect(resolveProposalDraft({...saved,methodology:"Updated method"},null,undefined).draft.methodology).toBe("Updated method");
});
test("deliberately cleared fields never fall back to saved proposal text", () => {
  const form = resolveProposalDraft(saved,[{objective:"",question:""}],"");
  expect(form.draft).toEqual({objectives:[""],questions:[""],methodology:""});
});
test("paired editing preserves ordering and exposes unmatched legacy fields for repair", () => {
  const form = resolveProposalDraft({...saved,researchObjectives:["First","Second"]},null,undefined);
  expect(form.pairs).toEqual([{objective:"First",question:"Saved question?"},{objective:"Second",question:""}]);
  expect(resolveProposalDraft(saved,[form.pairs[1]],undefined).draft.objectives).toEqual(["Second"]);
});
test("changed context invalidates the previous suggestion even if regeneration fails", () => {
  const draft = resolveProposalDraft(saved,null,undefined).draft;
  const oldSuggestionKey = proposalInputKey(1,"empirical","Can access records",draft);
  const currentKey = proposalInputKey(1,"empirical","Cannot access records",draft);
  expect(currentKey).not.toBe(oldSuggestionKey);
  // A failed request leaves the old suggestion's original input key intact.
  expect(proposalInputKey(1,"empirical","Cannot access records",draft)).not.toBe(oldSuggestionKey);
  expect(proposalInputKey(1,"empirical","Can access records",{...draft,methodology:"Edited"})).not.toBe(oldSuggestionKey);
  expect(proposalInputKey(2,"empirical","Can access records",draft)).not.toBe(oldSuggestionKey);
  expect(proposalInputKey(1,"literature","Can access records",draft)).not.toBe(oldSuggestionKey);
  expect(proposalInputKey(1,"empirical","Can access records",draft)).toBe(oldSuggestionKey);
});
