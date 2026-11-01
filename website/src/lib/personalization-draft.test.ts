// @vitest-environment jsdom
import {beforeEach, afterEach, expect, test, vi} from "vitest";
import {readPersonalizationDraft, savePersonalizationDraft, clearPersonalizationDraft} from "./personalization-draft";
beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());
const draft = {step: 2, answers: {role: "student", primaryWork: "thesis" as const, helpWith: ["outline" as const]}};
test("unfinished answers survive refresh and remain separate by account and editing mode", () => {
  expect(savePersonalizationDraft("a", false, draft)).toBe(true);
  expect(readPersonalizationDraft("a", false)).toEqual(draft);
  expect(readPersonalizationDraft("b", false)).toBeNull();
  expect(readPersonalizationDraft("a", true)).toBeNull();
  clearPersonalizationDraft("a", false);
  expect(readPersonalizationDraft("a", false)).toBeNull();
});
test("malformed saved progress cannot inject state or crash onboarding", () => {
  for (const value of ['{"step":99,"answers":{}}', '{"step":0,"answers":{"onboardingStatus":"completed"}}', '{']) {
    sessionStorage.setItem("somverba:personalization:v1:a:setup", value);
    expect(readPersonalizationDraft("a", false)).toBeNull();
  }
});
test("unavailable browser storage does not claim progress was saved", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {throw Error("Blocked");});
  expect(savePersonalizationDraft("a", false, draft)).toBe(false);
});
